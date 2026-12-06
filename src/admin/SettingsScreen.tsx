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
  needsSecondApprover,
  secretValueSchema,
  settingApproverRoles,
  settingAuthorRoles,
  settingBodySchemas,
  signinProviderConsoles,
  signinProviderIds,
  signinProviderNames,
  type Contacts,
  type LiveSettingSection,
  type SettingBody,
  type SettingDiff,
  type SettingStatus,
  type SettingVersion,
  type SettingVersionList,
  type SettingsSystem,
  type SigninProviderId,
  type SigninProviders,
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

type Tab = LiveSettingSection | 'system';
/** Sections that arrive in later steps of the Settings plan (ADR-060). */
const upcoming = ['Insurer partners and portals', 'Products, rates and commission'];

const sectionNames: Record<LiveSettingSection, string> = {
  contacts: 'Contacts and hotline',
  signin_providers: 'Social sign-in providers',
};

export function SettingsScreen({ me, rulesOn }: { me: Me; rulesOn: boolean }) {
  const [tab, setTab] = useState<Tab>('contacts');
  const tabButton = (id: Tab, label: string) => (
    <button type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
      {t(label)}
    </button>
  );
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
          {tabButton('contacts', sectionNames.contacts)}
          {tabButton('signin_providers', sectionNames.signin_providers)}
          {rulesOn && (
            <a href="#rules">
              {t('Refund, claim and GOP rules')} <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          {tabButton('system', 'System (read-only)')}
          <p className="settings-nav-label">{t('Next steps')}</p>
          <ul className="settings-upcoming">
            {upcoming.map((u) => (
              <li key={u}>{t(u)}</li>
            ))}
          </ul>
        </nav>
        <div className="settings-body">
          {tab === 'contacts' && (
            <VersionedSection
              key="contacts"
              me={me}
              section="contacts"
              intro="Printed on the ePolicy and shown to travellers. Public information only: never a personal phone number."
              empty="Nothing is published yet. The ePolicy prints no hotline until a version is published."
              editLabel="Edit contacts"
              View={({ version }) => <ContactsView value={version.body as Contacts} />}
              Fields={ContactsFields}
            />
          )}
          {tab === 'signin_providers' && (
            <VersionedSection
              key="signin_providers"
              me={me}
              section="signin_providers"
              intro="OAuth client registrations for traveller sign-in. Secrets are stored encrypted and can never be shown again. The release flag for each provider still decides whether travellers see it."
              empty="No provider settings are approved yet. Travellers can only use providers whose client ID and secret are approved and synced to the sign-in broker."
              editLabel="Edit sign-in providers"
              View={({ version }) => <ProvidersView version={version} />}
              Fields={ProvidersFields}
            />
          )}
          {tab === 'system' && <SystemSection me={me} />}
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

type Run = (method: string, path: string, body: unknown, done: string) => Promise<void>;
type SecretChanges = Record<string, string | null>;
type FieldsProps = {
  version: SettingVersion;
  body: SettingBody;
  setBody: (b: SettingBody) => void;
  issues: Map<string, string>;
  secrets: SecretChanges;
  setSecrets: (s: SecretChanges) => void;
};

/**
 * One versioned section: the active version, the actor's own draft (editor), versions that
 * wait for a decision, and the history. Self-publish sections (contacts) show Publish; the
 * rest show Submit, and a second admin or finance member approves or rejects.
 */
function VersionedSection({
  me,
  section,
  intro,
  empty,
  editLabel,
  View,
  Fields,
}: {
  me: Me;
  section: LiveSettingSection;
  intro: string;
  empty: string;
  editLabel: string;
  View: (p: { version: SettingVersion }) => ReactNode;
  Fields: (p: FieldsProps) => ReactNode;
}) {
  const [list, setList] = useState<SettingVersion[] | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [notice, setNotice] = useState(''),
    [working, setWorking] = useState(false),
    [revision, setRevision] = useState(0);
  const author = (settingAuthorRoles as readonly string[]).includes(me.role);
  const approver = (settingApproverRoles as readonly string[]).includes(me.role);
  useEffect(() => {
    const abort = new AbortController();
    api<SettingVersionList>(
      `/admin/settings/versions?section=${section}`,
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
  }, [me.userId, me.tenantId, revision, section]);
  const active = list?.find((v) => v.status === 'approved');
  const myDraft = list?.find((v) => v.status === 'draft' && v.createdById === me.userId);
  const waiting = list?.filter((v) => v.status === 'submitted') ?? [];
  const headingId = `settings-${section}-heading`;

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
      <section className="panel" aria-labelledby={headingId}>
        <h2 id={headingId}>{t(sectionNames[section])}</h2>
        <p className="fineprint">{t(intro)}</p>
        {needsSecondApprover(section) && (
          <p className="fineprint">
            {t('Each change needs a second admin or finance member to approve it.')}
          </p>
        )}
        {!list && !error && <p role="status">{t('Loading…')}</p>}
        {list &&
          (active ? (
            <>
              <p>
                {t('Version')} {active.version} · {t('published')} {when(active.decidedAt)} ·{' '}
                {active.decidedByName}
              </p>
              <View version={active} />
            </>
          ) : (
            <p>{t(empty)}</p>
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
                { section, ...(active ? { fromVersionId: active.id } : {}) },
                needsSecondApprover(section)
                  ? t('Draft created. Change the values, save, then submit for approval.')
                  : t('Draft created. Change the values, save, then publish.'),
              )
            }
          >
            <PencilLine size={18} /> {t(editLabel)}
          </button>
        )}
      </section>
      {myDraft && (
        <DraftEditor
          key={myDraft.id + ':' + myDraft.revision}
          version={myDraft}
          working={working}
          run={run}
          Fields={Fields}
        />
      )}
      {waiting.map((v) => (
        <DecisionPanel
          key={v.id + ':' + v.status}
          me={me}
          version={v}
          active={active}
          approver={approver}
          working={working}
          run={run}
          View={View}
        />
      ))}
      {list && list.length > 0 && <History versions={list} />}
    </>
  );
}

function DraftEditor({
  version: v,
  working,
  run,
  Fields,
}: {
  version: SettingVersion;
  working: boolean;
  run: Run;
  Fields: (p: FieldsProps) => ReactNode;
}) {
  const [body, setBody] = useState<SettingBody>(v.body),
    [note, setNote] = useState(v.note ?? ''),
    [secrets, setSecrets] = useState<SecretChanges>({});
  const id = useId();
  const check = settingBodySchemas[v.section].safeParse(body);
  const issues = new Map(
    check.success ? [] : check.error.issues.map((i) => [i.path.join('.'), i.message] as const),
  );
  const badSecret = Object.values(secrets).some(
    (value) => value !== null && !secretValueSchema.safeParse(value).success,
  );
  const dirty =
    JSON.stringify(body) !== JSON.stringify(v.body) ||
    note !== (v.note ?? '') ||
    Object.keys(secrets).length > 0;
  const selfPublish = !needsSecondApprover(v.section);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(
      'PUT',
      `/admin/settings/versions/${v.id}`,
      {
        body,
        note: note.trim() || null,
        expectedRevision: v.revision,
        ...(Object.keys(secrets).length ? { secrets } : {}),
      },
      t('Draft saved.'),
    );
  };
  return (
    <section className="panel" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>
        {t('Draft')} · {t('version')} {v.version}
      </h2>
      <form className="settings-editor" onSubmit={save} aria-label={t('Edit draft')}>
        <Fields
          version={v}
          body={body}
          setBody={setBody}
          issues={issues}
          secrets={secrets}
          setSecrets={setSecrets}
        />
        <label className="field">
          <span>{t('Change note (optional)')}</span>
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="admin-actions">
          <button
            className="button primary"
            disabled={working || !dirty || !check.success || badSecret}
          >
            {t('Save draft')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={working || dirty || !check.success}
            onClick={() =>
              void run(
                'POST',
                `/admin/settings/versions/${v.id}/${selfPublish ? 'publish' : 'submit'}`,
                {},
                selfPublish
                  ? t('Published. The ePolicy and traveller screens use these contacts now.')
                  : t('Submitted. A different admin or finance member decides.'),
              )
            }
          >
            {selfPublish ? t('Publish') : t('Submit for approval')}
          </button>
        </div>
        {dirty && (
          <p className="fineprint">
            {selfPublish
              ? t('Save your changes before publishing.')
              : t('Save your changes before submitting.')}
          </p>
        )}
      </form>
    </section>
  );
}

function DecisionPanel({
  me,
  version: v,
  active,
  approver,
  working,
  run,
  View,
}: {
  me: Me;
  version: SettingVersion;
  active: SettingVersion | undefined;
  approver: boolean;
  working: boolean;
  run: Run;
  View: (p: { version: SettingVersion }) => ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [diff, setDiff] = useState<SettingDiff | null>(null);
  const reasonId = useId();
  const own = v.createdById === me.userId || v.submittedById === me.userId;
  const mayDecide = approver && (!own || !needsSecondApprover(v.section));
  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    api<SettingDiff>(
      `/admin/settings/diff?from=${active.id}&to=${v.id}`,
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setDiff)
      .catch(() => undefined);
    return () => abort.abort();
  }, [active?.id, v.id, me.userId]);
  return (
    <section className="panel" aria-labelledby={`${reasonId}-heading`}>
      <h2 id={`${reasonId}-heading`}>
        {t('Awaiting decision')} · {t('version')} {v.version}
      </h2>
      <p>
        {t('Submitted')} {when(v.submittedAt)} · {v.submittedByName}
        {v.note && <span className="muted"> · {v.note}</span>}
      </p>
      {diff && (
        <ul className="settings-diff">
          {diff.changes.length === 0 && <li>{t('No change from the active version.')}</li>}
          {diff.changes.map((c) => (
            <li key={c.path}>
              <code>{c.path}</code>: {String(c.before ?? '–')} → {String(c.after ?? '–')}
            </li>
          ))}
        </ul>
      )}
      <View version={v} />
      {mayDecide ? (
        <div className="settings-editor">
          <label className="field">
            <span>{t('Reason (needed to reject, at least 10 characters)')}</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="admin-actions">
            <button
              type="button"
              className="button primary"
              disabled={working}
              onClick={() =>
                void run(
                  'POST',
                  `/admin/settings/versions/${v.id}/decision`,
                  { approve: true, ...(reason.trim() ? { reason: reason.trim() } : {}) },
                  t('Approved. This version is now active.'),
                )
              }
            >
              {t('Approve version')} {v.version}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={working || reason.trim().length < 10}
              onClick={() =>
                void run(
                  'POST',
                  `/admin/settings/versions/${v.id}/decision`,
                  { approve: false, reason: reason.trim() },
                  t('Rejected.'),
                )
              }
            >
              {t('Reject')}
            </button>
          </div>
        </div>
      ) : (
        <p className="fineprint">
          {own
            ? t(
                'You wrote or submitted this version. A different admin or finance member must decide.',
              )
            : t('An admin or finance member decides this version.')}
        </p>
      )}
    </section>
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

function ContactsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as Contacts;
  const id = useId();
  const set = (key: keyof Contacts, value: string) => setBody({ ...body, [key]: value });
  const setPair = (key: 'hotlineHours' | 'officeAddress', lang: 'en' | 'lo', value: string) =>
    setBody({ ...body, [key]: { ...body[key], [lang]: value } });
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
    <>
      {text('supportHotline', 'tel', 'Printed on the ePolicy, for example +856 21 000 000.')}
      {pair('hotlineHours')}
      {text('supportEmail', 'email')}
      {text('messagingNumber', 'tel')}
      {text('website', 'url', 'Start with https://')}
      {pair('officeAddress', true)}
      {text('complaintsEmail', 'email')}
    </>
  );
}

const secretOf = (version: SettingVersion, p: SigninProviderId) =>
  version.secrets.find((s) => s.name === `${p}.client_secret`);

function ProvidersView({ version }: { version: SettingVersion }) {
  const body = version.body as SigninProviders;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Sign-in providers')}>
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">{t('Provider')}</th>
            <th scope="col">{t('Client ID')}</th>
            <th scope="col">{t('Client secret')}</th>
          </tr>
        </thead>
        <tbody>
          {signinProviderIds.map((p) => {
            const secret = secretOf(version, p);
            return (
              <tr key={p}>
                <th scope="row">{signinProviderNames[p]}</th>
                <td className="settings-mono">
                  {body.providers[p].clientId ?? <span className="muted">{t('Not set')}</span>}
                  {p === 'microsoft' && (
                    <div className="muted">
                      {t('Audience')}: {body.providers.microsoft.audience}
                    </div>
                  )}
                </td>
                <td>
                  {secret ? (
                    <span className="badge success">
                      <span />
                      {t('Set')} {when(secret.setAt)} · {secret.setByName}
                    </span>
                  ) : (
                    <span className="muted">{t('Not set')}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProvidersFields({
  version,
  body: raw,
  setBody,
  issues,
  secrets,
  setSecrets,
}: FieldsProps) {
  const body = raw as SigninProviders;
  const id = useId();
  const setProvider = (p: SigninProviderId, patch: Record<string, string>) =>
    setBody({
      providers: { ...body.providers, [p]: { ...body.providers[p], ...patch } },
    } as SigninProviders);
  return (
    <>
      {signinProviderIds.map((p) => {
        const name = `${p}.client_secret`;
        const stored = secretOf(version, p);
        const typed = secrets[name];
        const issue = issues.get(`providers.${p}.clientId`);
        const secretIssue =
          typeof typed === 'string' && !secretValueSchema.safeParse(typed).success
            ? 'A secret has 8 to 512 characters and no spaces.'
            : null;
        return (
          <fieldset className="settings-provider" key={p}>
            <legend>{signinProviderNames[p]}</legend>
            <p className="fineprint">{t(signinProviderConsoles[p])}</p>
            <label className="field">
              <span>
                {signinProviderNames[p]} · {t('Client ID')}
              </span>
              <input
                className="settings-mono"
                autoComplete="off"
                spellCheck={false}
                value={body.providers[p].clientId ?? ''}
                aria-invalid={!!issue || undefined}
                aria-describedby={issue ? `${id}-${p}-id` : undefined}
                onChange={(e) => setProvider(p, { clientId: e.target.value })}
              />
              {issue && (
                <small id={`${id}-${p}-id`} className="field-error">
                  {t(issue)}
                </small>
              )}
            </label>
            {p === 'microsoft' && (
              <label className="field">
                <span>{t('Who can sign in with Microsoft')}</span>
                <select
                  value={body.providers.microsoft.audience}
                  onChange={(e) => setProvider('microsoft', { audience: e.target.value })}
                >
                  <option value="consumers">{t('Personal accounts (Hotmail, Outlook.com)')}</option>
                  <option value="common">{t('Personal and work or school accounts')}</option>
                  <option value="organizations">{t('Work or school accounts only')}</option>
                </select>
              </label>
            )}
            <label className="field">
              <span>
                {signinProviderNames[p]} · {t('Client secret')}
              </span>
              <input
                type="password"
                className="settings-mono"
                autoComplete="new-password"
                spellCheck={false}
                value={typeof typed === 'string' ? typed : ''}
                placeholder={
                  typed === null
                    ? t('Will be removed when you save')
                    : stored
                      ? t('Set · leave empty to keep it')
                      : t('Not set')
                }
                aria-invalid={!!secretIssue || undefined}
                aria-describedby={secretIssue ? `${id}-${p}-secret` : undefined}
                onChange={(e) => {
                  const next = { ...secrets };
                  if (e.target.value === '') delete next[name];
                  else next[name] = e.target.value;
                  setSecrets(next);
                }}
              />
              {secretIssue && (
                <small id={`${id}-${p}-secret`} className="field-error">
                  {t(secretIssue)}
                </small>
              )}
            </label>
            {stored && typed === undefined && (
              <button
                type="button"
                className="button secondary"
                onClick={() => setSecrets({ ...secrets, [name]: null })}
              >
                {t('Remove the stored secret')}
              </button>
            )}
          </fieldset>
        );
      })}
    </>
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
