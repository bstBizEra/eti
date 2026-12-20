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
  type Contacts,
  type EmergencyNumbersSetting,
  type ExchangeRatesSetting,
  type GovDashboardPolicySetting,
  type ServiceTimesSetting,
  type TeletourReviewPolicySetting,
  type ReferenceListsSetting,
  type ProductsSetting,
  type InsurerPartners,
  type LiveSettingSection,
  type SettingBody,
  type SettingDiff,
  type SettingVersion,
  type SettingVersionList,
} from '../../shared/settings';
import { FieldsProps, Run, SecretChanges, Status, when } from './settings/common';
import { ContactsFields, ContactsView } from './settings/contacts';
import { EmergencyFields, EmergencyView } from './settings/emergency';
import { GovPolicyFields, GovPolicyView } from './settings/govPolicy';
import { InsurersFields, InsurersView, PortalsPanel } from './settings/insurers';
import { ProductsFields, ProductsView } from './settings/products';
import { ProvidersFields, ProvidersView, SignupNow } from './settings/providers';
import { RatesFields, RatesView } from './settings/rates';
import { ReferenceListsFields, ReferenceListsView } from './settings/referenceLists';
import { ServiceTimesFields, ServiceTimesView } from './settings/serviceTimes';
import { SystemSection } from './settings/system';
import { TeletourPolicyFields, TeletourPolicyView } from './settings/teletourPolicy';

type Tab = LiveSettingSection | 'system';

/** Sections that arrive in later steps of the Settings plan (ADR-060). */
const upcoming: string[] = [];

const sectionNames: Record<LiveSettingSection, string> = {
  contacts: 'Contacts and hotline',
  signin_providers: 'Social sign-in providers',
  insurer_partners: 'Insurer partners and portals',
  products: 'Products, rates and commission',
  emergency_numbers: 'Emergency numbers',
  gov_dashboard_policy: 'Government dashboard privacy',
  exchange_rates: 'Currency and exchange rates',
  service_times: 'Service times and schedules',
  teletour_review_policy: 'TeleTour review policy',
  reference_lists: 'Banks, countries and claim reasons',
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
          {tabButton('insurer_partners', sectionNames.insurer_partners)}
          {tabButton('products', sectionNames.products)}
          {tabButton('emergency_numbers', sectionNames.emergency_numbers)}
          {tabButton('gov_dashboard_policy', sectionNames.gov_dashboard_policy)}
          {tabButton('exchange_rates', sectionNames.exchange_rates)}
          {tabButton('service_times', sectionNames.service_times)}
          {tabButton('teletour_review_policy', sectionNames.teletour_review_policy)}
          {tabButton('reference_lists', sectionNames.reference_lists)}
          {rulesOn && (
            <a href="#rules">
              {t('Refund, claim and GOP rules')} <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          {tabButton('system', 'System (read-only)')}
          {upcoming.length > 0 && (
            <>
              <p className="settings-nav-label">{t('Next steps')}</p>
              <ul className="settings-upcoming">
                {upcoming.map((u) => (
                  <li key={u}>{t(u)}</li>
                ))}
              </ul>
            </>
          )}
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
          {tab === 'signin_providers' && <SignupNow />}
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
          {tab === 'insurer_partners' && (
            <VersionedSection
              key="insurer_partners"
              me={me}
              section="insurer_partners"
              intro="Insurers travellers and agencies can choose, the portal that answers each one, their public contacts, logo, partner agreement and refund and claim terms. Until a version is approved the five placeholder insurers A to E are used."
              empty="No insurer partners version is approved yet. The five synthetic placeholder insurers A to E are in use."
              editLabel="Edit insurer partners"
              View={({ version }) => <InsurersView value={version.body as InsurerPartners} />}
              Fields={(p) => <InsurersFields {...p} me={me} />}
            />
          )}
          {tab === 'insurer_partners' && <PortalsPanel me={me} />}
          {tab === 'products' && (
            <VersionedSection
              key="products"
              me={me}
              section="products"
              intro="Packages, price bands per traveller and benefit summaries that travellers and agencies see, and the agency commission rate. Every quote is priced from the approved version and keeps the price it was made with."
              empty="No products version is approved yet. The proposed workbook packages Gold and Platinum are in use."
              editLabel="Edit products and rates"
              View={({ version }) => <ProductsView value={version.body as ProductsSetting} />}
              Fields={ProductsFields}
            />
          )}
          {tab === 'emergency_numbers' && (
            <VersionedSection
              key="emergency_numbers"
              me={me}
              section="emergency_numbers"
              intro="Numbers the traveller app shows in the offline wallet and on the SOS screen. A number stays pending until the Ministry of Public Security confirms it; a confirmed number names the confirming letter or notice."
              empty="No emergency numbers version is approved yet. The commonly published numbers, pending Ministry confirmation, are in use."
              editLabel="Edit emergency numbers"
              View={({ version }) => (
                <EmergencyView value={version.body as EmergencyNumbersSetting} />
              )}
              Fields={EmergencyFields}
            />
          )}
          {tab === 'gov_dashboard_policy' && (
            <VersionedSection
              key="gov_dashboard_policy"
              me={me}
              section="gov_dashboard_policy"
              intro="How the government dashboard protects privacy: counts below the minimum are shown only as fewer than that number, and the trend covers the latest months. A second admin or finance member approves every change; the dashboard uses it from approval."
              empty="No version is approved yet. The dashboard hides counts under 5 and shows 6 months."
              editLabel="Edit dashboard privacy"
              View={({ version }) => (
                <GovPolicyView value={version.body as GovDashboardPolicySetting} />
              )}
              Fields={GovPolicyFields}
            />
          )}
          {tab === 'exchange_rates' && (
            <VersionedSection
              key="exchange_rates"
              me={me}
              section="exchange_rates"
              intro="LAK is the base currency: every price, premium, hospital amount, claim, refund, commission and statement is stored and decided in kip. These rates only add indicative US dollar, Thai baht and Chinese yuan (RMB) figures beside kip amounts. A second admin or finance member approves every change."
              empty="No exchange rates are approved yet. Screens show kip only."
              editLabel="Edit exchange rates"
              View={({ version }) => <RatesView value={version.body as ExchangeRatesSetting} />}
              Fields={RatesFields}
            />
          )}
          {tab === 'service_times' && (
            <VersionedSection
              key="service_times"
              me={me}
              section="service_times"
              intro="How long a quote can be paid, the insurer and support response targets, how long links and reopen windows last, when a case counts as stuck, and when the nightly government count runs. A second admin or finance member approves every change. A quote, ticket or link keeps the time it was made with."
              empty="No version is approved yet. The times the system used before Settings are in use."
              editLabel="Edit service times"
              View={({ version }) => (
                <ServiceTimesView value={version.body as ServiceTimesSetting} />
              )}
              Fields={ServiceTimesFields}
            />
          )}
          {tab === 'teletour_review_policy' && (
            <VersionedSection
              key="teletour_review_policy"
              me={me}
              section="teletour_review_policy"
              intro="The order in which Tourism and Public Security review a TeleTour submission, how long each has to answer, how long passports must stay valid after the trip, and whether group insurance must be paid before submitting. A second admin or finance member approves every change. A submission keeps the order and targets it was sent with. These are working values until the ministries decide them (ADR-004)."
              empty="No version is approved yet. Tourism reviews first, then Public Security, 72 hours each; passports valid 180 days after the trip; insurance advisory."
              editLabel="Edit TeleTour review policy"
              View={({ version }) => (
                <TeletourPolicyView value={version.body as TeletourReviewPolicySetting} />
              )}
              Fields={TeletourPolicyFields}
            />
          )}
          {tab === 'reference_lists' && (
            <VersionedSection
              key="reference_lists"
              me={me}
              section="reference_lists"
              intro="Lists people pick from instead of typing: the banks a traveller can choose for a claim payout, the nationalities listed first in every country picker, and the reasons an insurer can pick when it declines or part-approves a claim. A second admin or finance member approves every change. A saved claim keeps the bank name and reason it was saved with."
              empty="No version is approved yet. Eight common Lao banks, Laos and its neighbours first, and the standard claim reasons are in use."
              editLabel="Edit lists"
              View={({ version }) => (
                <ReferenceListsView value={version.body as ReferenceListsSetting} />
              )}
              Fields={ReferenceListsFields}
            />
          )}
          {tab === 'system' && <SystemSection me={me} />}
        </div>
      </div>
    </div>
  );
}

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
