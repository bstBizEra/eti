// Admin Settings (ADR-060). A separate lazy chunk inside the admin console, shown only when
// `admin.settings` is on. Every business value that changes without a code release has a
// versioned, audited section here. The API, RLS and the database trigger enforce author-only
// edits and, for sensitive sections, a second approver.
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink, PencilLine } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox, PageHeading } from '../components';
import { t } from '../i18n';
import {
  contactsSchema,
  settingAuthorRoles,
  type Contacts,
  type SettingStatus,
  type SettingVersion,
  type SettingVersionList,
  type SettingsSystem,
} from '../../shared/settings';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '–';
const statusName = (status: SettingStatus) =>
  t(
    {
      draft: 'Draft',
      submitted: 'Awaiting decision',
      approved: 'Published · active',
      rejected: 'Rejected',
      retired: 'Replaced',
    }[status],
  );
const statusTone: Record<SettingStatus, string> = {
  draft: 'neutral',
  submitted: 'pending',
  approved: 'success',
  rejected: 'danger',
  retired: 'neutral',
};
function Status({ status }: { status: SettingStatus }) {
  return (
    <span className={`badge ${statusTone[status]}`}>
      <span />
      {statusName(status)}
    </span>
  );
}

type Tab = 'contacts' | 'system';
/** Sections that arrive in later steps of the Settings plan (ADR-060). */
const upcoming = [
  'Sign-in providers (Google, Microsoft, Facebook, LINE, WeChat)',
  'Insurer partners and portals',
  'Products, rates and commission',
];

export function SettingsScreen({ me, rulesOn }: { me: Me; rulesOn: boolean }) {
  const [tab, setTab] = useState<Tab>('contacts');
  return (
    <div className="settings-screen">
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Settings')}
        subtitle={t(
          'Business values that change without a new release. Every change is versioned and recorded in the console audit.',
        )}
      />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('Settings sections')}>
          <button
            type="button"
            aria-current={tab === 'contacts' ? 'page' : undefined}
            onClick={() => setTab('contacts')}
          >
            {t('Contacts and hotline')}
          </button>
          {rulesOn && (
            <a href="#rules">
              {t('Refund, claim and GOP rules')} <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            aria-current={tab === 'system' ? 'page' : undefined}
            onClick={() => setTab('system')}
          >
            {t('System (read-only)')}
          </button>
          <p className="settings-nav-label">{t('Next steps')}</p>
          <ul className="settings-upcoming">
            {upcoming.map((u) => (
              <li key={u}>{t(u)}</li>
            ))}
          </ul>
        </nav>
        <div className="settings-body">
          {tab === 'contacts' ? <ContactsSection me={me} /> : <SystemSection me={me} />}
        </div>
      </div>
    </div>
  );
}

const fieldLabels: Record<string, string> = {
  supportHotline: 'Support hotline',
  hotlineHours: 'Hotline hours',
  supportEmail: 'Support email',
  messagingNumber: 'Messaging number (WhatsApp, LINE)',
  website: 'Website',
  officeAddress: 'Office address',
  complaintsEmail: 'Complaints email',
};

function ContactsSection({ me }: { me: Me }) {
  const [list, setList] = useState<SettingVersion[] | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [notice, setNotice] = useState(''),
    [working, setWorking] = useState(false),
    [revision, setRevision] = useState(0);
  const author = (settingAuthorRoles as readonly string[]).includes(me.role);
  useEffect(() => {
    const abort = new AbortController();
    api<SettingVersionList>(
      '/admin/settings/versions?section=contacts',
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then((r) => setList(r.items))
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [me.userId, me.tenantId, revision]);
  const active = list?.find((v) => v.status === 'approved');
  const myDraft = list?.find((v) => v.status === 'draft' && v.createdById === me.userId);

  async function run(method: string, path: string, body: unknown, done: string) {
    setWorking(true);
    setNotice('');
    setError(null);
    try {
      await api<SettingVersion>(path, me, method, body);
      setNotice(done);
      setRevision((n) => n + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      <section className="panel" aria-labelledby="settings-contacts-heading">
        <h2 id="settings-contacts-heading">{t('Contacts and hotline')}</h2>
        <p className="fineprint">
          {t(
            'Printed on the ePolicy and shown to travellers. Public information only: never a personal phone number.',
          )}
        </p>
        {!list && !error && <p role="status">{t('Loading…')}</p>}
        {list &&
          (active ? (
            <>
              <p>
                {t('Version')} {active.version} · {t('published')} {when(active.decidedAt)} ·{' '}
                {active.decidedByName}
              </p>
              <ContactsView value={active.body} />
            </>
          ) : (
            <p>
              {t(
                'Nothing is published yet. The ePolicy prints no hotline until a version is published.',
              )}
            </p>
          ))}
        {list && author && !myDraft && (
          <button
            type="button"
            className="button secondary"
            disabled={working}
            onClick={() =>
              void run(
                'POST',
                '/admin/settings/versions',
                { section: 'contacts', ...(active ? { fromVersionId: active.id } : {}) },
                t('Draft created. Change the values, save, then publish.'),
              )
            }
          >
            <PencilLine size={18} /> {t('Edit contacts')}
          </button>
        )}
      </section>
      {myDraft && (
        <ContactsEditor
          key={myDraft.id + ':' + myDraft.revision}
          version={myDraft}
          working={working}
          run={run}
        />
      )}
      {list && list.length > 0 && <History versions={list} />}
    </>
  );
}

function ContactsView({ value }: { value: Contacts }) {
  const rows: [string, ReactNode][] = [
    ['supportHotline', value.supportHotline],
    [
      'hotlineHours',
      [value.hotlineHours.en, value.hotlineHours.lo].filter(Boolean).join(' / ') || null,
    ],
    ['supportEmail', value.supportEmail],
    ['messagingNumber', value.messagingNumber],
    ['website', value.website],
    [
      'officeAddress',
      [value.officeAddress.en, value.officeAddress.lo].filter(Boolean).join(' / ') || null,
    ],
    ['complaintsEmail', value.complaintsEmail],
  ];
  return (
    <dl className="admin-facts settings-facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{t(fieldLabels[k])}</dt>
          <dd>{v ?? <span className="muted">{t('Not set')}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

type Run = (method: string, path: string, body: unknown, done: string) => Promise<void>;

function ContactsEditor({
  version: v,
  working,
  run,
}: {
  version: SettingVersion;
  working: boolean;
  run: Run;
}) {
  const [body, setBody] = useState<Contacts>(v.body),
    [note, setNote] = useState(v.note ?? '');
  const id = useId();
  const check = contactsSchema.safeParse(body);
  const issues = new Map(
    check.success ? [] : check.error.issues.map((i) => [i.path.join('.'), i.message] as const),
  );
  const dirty = JSON.stringify(body) !== JSON.stringify(v.body) || note !== (v.note ?? '');
  const set = (key: keyof Contacts, value: string) => setBody({ ...body, [key]: value });
  const setPair = (key: 'hotlineHours' | 'officeAddress', lang: 'en' | 'lo', value: string) =>
    setBody({ ...body, [key]: { ...body[key], [lang]: value } });
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(
      'PUT',
      `/admin/settings/versions/${v.id}`,
      { body, note: note.trim() || null, expectedRevision: v.revision },
      t('Draft saved.'),
    );
  };
  const text = (key: keyof Contacts, type = 'text', hint?: string) => (
    <label className="field">
      <span>{t(fieldLabels[key])}</span>
      <input
        type={type}
        value={(body[key] as string | null) ?? ''}
        aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.has(key) ? `${id}-${key}` : undefined}
        onChange={(e) => set(key, e.target.value)}
      />
      {hint && <small className="muted">{t(hint)}</small>}
      {issues.has(key) && (
        <small id={`${id}-${key}`} className="field-error">
          {t(issues.get(key)!)}
        </small>
      )}
    </label>
  );
  const pair = (key: 'hotlineHours' | 'officeAddress', multiline = false) => (
    <fieldset className="settings-pair">
      <legend>{t(fieldLabels[key])}</legend>
      {(['en', 'lo'] as const).map((lang) => (
        <label className="field" key={lang}>
          <span>{lang === 'en' ? t('English') : t('Lao')}</span>
          {multiline ? (
            <textarea
              rows={2}
              lang={lang}
              value={body[key][lang] ?? ''}
              onChange={(e) => setPair(key, lang, e.target.value)}
            />
          ) : (
            <input
              lang={lang}
              value={body[key][lang] ?? ''}
              onChange={(e) => setPair(key, lang, e.target.value)}
            />
          )}
        </label>
      ))}
    </fieldset>
  );
  return (
    <section className="panel" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>
        {t('Draft')} · {t('version')} {v.version}
      </h2>
      <form className="settings-editor" onSubmit={save} aria-label={t('Edit contacts draft')}>
        {text('supportHotline', 'tel', 'Printed on the ePolicy, for example +856 21 000 000.')}
        {pair('hotlineHours')}
        {text('supportEmail', 'email')}
        {text('messagingNumber', 'tel')}
        {text('website', 'url', 'Start with https://')}
        {pair('officeAddress', true)}
        {text('complaintsEmail', 'email')}
        <label className="field">
          <span>{t('Change note (optional)')}</span>
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="admin-actions">
          <button className="button primary" disabled={working || !dirty || !check.success}>
            {t('Save draft')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={working || dirty || !check.success}
            onClick={() =>
              void run(
                'POST',
                `/admin/settings/versions/${v.id}/publish`,
                {},
                t('Published. The ePolicy and traveller screens use these contacts now.'),
              )
            }
          >
            {t('Publish')}
          </button>
        </div>
        {dirty && <p className="fineprint">{t('Save your changes before publishing.')}</p>}
      </form>
    </section>
  );
}

function History({ versions }: { versions: SettingVersion[] }) {
  return (
    <section className="panel admin-table-panel" aria-labelledby="settings-history-heading">
      <h2 id="settings-history-heading">{t('Version history')}</h2>
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label={t('Settings versions table')}
      >
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Version')}</th>
              <th scope="col">{t('Status')}</th>
              <th scope="col">{t('Author')}</th>
              <th scope="col">{t('Decided by')}</th>
              <th scope="col">{t('Last change')}</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id}>
                <td>
                  {v.version}
                  {v.note && <div className="muted">{v.note}</div>}
                </td>
                <td>
                  <Status status={v.status} />
                </td>
                <td>{v.createdByName}</td>
                <td>{v.decidedByName ?? '–'}</td>
                <td>{when(v.retiredAt ?? v.decidedAt ?? v.submittedAt ?? v.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SystemSection({ me }: { me: Me }) {
  const [data, setData] = useState<SettingsSystem | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<SettingsSystem>('/admin/settings/system', me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [me.userId, me.tenantId]);
  return (
    <>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <section className="panel" aria-labelledby="settings-limits-heading">
            <h2 id="settings-limits-heading">{t('Fixed safety limits')}</h2>
            <p className="fineprint">{t(data.changedBy)}</p>
            <dl className="admin-facts settings-facts">
              {data.limits.map((l) => (
                <div key={l.id}>
                  <dt>{t(l.label)}</dt>
                  <dd>
                    {l.value} <span className="muted">· {l.source}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel admin-table-panel" aria-labelledby="settings-flags-heading">
            <h2 id="settings-flags-heading">{t('Feature flags')}</h2>
            <div
              className="table-scroll"
              tabIndex={0}
              role="region"
              aria-label={t('Feature flags table')}
            >
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">{t('Flag')}</th>
                    <th scope="col">{t('Default')}</th>
                    <th scope="col">{t('On for you')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.flags.map((f) => (
                    <tr key={f.key}>
                      <td>
                        <code>{f.key}</code>
                        <div className="muted">{f.description}</div>
                      </td>
                      <td>{f.defaultEnabled ? t('On') : t('Off')}</td>
                      <td>{f.enabledForYou ? t('On') : t('Off')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
