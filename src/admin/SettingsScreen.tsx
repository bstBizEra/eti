// Admin Settings (ADR-060). A separate lazy chunk inside the admin console, shown only when
// `admin.settings` is on. Every business value that changes without a code release has a
// versioned, audited section here. The API, RLS and the database trigger enforce author-only
// edits and, for sensitive sections, a second approver.
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink, PencilLine, Plus } from 'lucide-react';
import { api, ApiError, dateTime, money, type Me } from '../lib';
import { ErrorBox, PageHeading } from '../components';
import type { AdminPendingAccessList } from '../../shared/admin';
import { t } from '../i18n';
import { ticketCategories } from '../../shared/support';
import { categoryLabel } from '../support/labels';
import {
  insuranceGateNames,
  insuranceGates,
  stageOrderNames,
  stageOrders,
} from '../../shared/teletour';
import {
  bandGaps,
  emergencyIds,
  productLimit,
  productStatuses,
  agreementStatuses,
  insurerLimit,
  insurerStatuses,
  logoMaxBytes,
  needsSecondApprover,
  newInsurerPartner,
  secretValueSchema,
  settingApproverRoles,
  settingAuthorRoles,
  settingBodySchemas,
  signinProviderConsoles,
  signinProviderIds,
  signinProviderNames,
  type Contacts,
  type EmergencyNumbersSetting,
  type ExchangeRatesSetting,
  type RateCadence,
  bolRatePage,
  exchangeRatesStale,
  rateCadenceNames,
  rateCadences,
  type GovDashboardPolicySetting,
  type ServiceTimesSetting,
  serviceTimeLimits,
  type TeletourReviewPolicySetting,
  type ReferenceListItem,
  type ReferenceListsSetting,
  type ProductSetting,
  type ProductsSetting,
  type InsurerPartner,
  type InsurerPartners,
  type InsurerPortal,
  type InsurerPortalList,
  type SettingAsset,
  type LiveSettingSection,
  type SettingBody,
  type SettingDiff,
  type SettingStatus,
  type SettingVersion,
  type SettingVersionList,
  type SettingsSystem,
  type SigninProviderId,
  type SigninProviders,
  defaultServiceTimes,
} from '../../shared/settings';
import { defaultDialCode, dialCodes } from '../../shared/phone';
import { maxTripDays } from '../../shared/tripDates';
import { countryName } from '../countries';
import { AmountEcho } from '../ui/Money';
import {
  amountText,
  parseAmount,
  displayCurrencies,
  displayCurrencyNames,
  formatForeign,
  formatLak,
  fromLak,
  type DisplayCurrency,
} from '../../shared/money';

// One date-and-time format, in Lao on a Lao page (L1, 12 Dec test).
const when = (iso: string | null) => (iso ? dateTime(iso) : '–');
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

const fieldLabels: Record<string, string> = {
  supportHotline: 'Support hotline',
  hotlineHours: 'Hotline hours',
  supportEmail: 'Support email',
  messagingNumber: 'Messaging number (WhatsApp, LINE)',
  website: 'Website',
  officeAddress: 'Office address',
  complaintsEmail: 'Complaints email',
  dataProtectionOwner: 'Data protection owner (role)',
  dataProtectionEmail: 'Data protection email',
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
    ['dataProtectionOwner', value.dataProtectionOwner],
    ['dataProtectionEmail', value.dataProtectionEmail],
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
      {text('dataProtectionOwner', 'text', 'A role such as Data protection officer, not a person.')}
      {text('dataProtectionEmail', 'email')}
    </>
  );
}

const secretOf = (version: SettingVersion, p: SigninProviderId) =>
  version.secrets.find((s) => s.name === `${p}.client_secret`);

/**
 * Whether new travellers can register right now (the `traveller.signin` default the sign-in
 * page reads), so the state shows even before any providers version is approved (retest R2).
 */
function SignupNow() {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<{ otp: boolean }>('/auth/methods', null, 'GET', undefined, abort.signal)
      .then((methods) => setOpen(methods.otp === true))
      .catch(() => {});
    return () => abort.abort();
  }, []);
  if (open === null) return null;
  return (
    <p>
      {t('Traveller sign-up now')}: <strong>{open ? t('Open') : t('Closed')}</strong>
    </p>
  );
}

function ProvidersView({ version }: { version: SettingVersion }) {
  const body = version.body as SigninProviders;
  return (
    <>
      <p>
        {t('Traveller sign-up')}:{' '}
        <strong>{body.travellerSignup === true ? t('Open') : t('Closed')}</strong>
      </p>
      <p>
        {t('Code sent first by')}:{' '}
        <strong>{body.otpDefaultChannel === 'sms' ? t('Phone (SMS)') : t('Email')}</strong> ·{' '}
        {t('Phone country code')}: <strong>{body.phoneCountryCode ?? defaultDialCode}</strong>
      </p>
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
    </>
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
      ...body,
      providers: { ...body.providers, [p]: { ...body.providers[p], ...patch } },
    } as SigninProviders);
  return (
    <>
      <fieldset className="settings-provider">
        <legend>{t('Traveller sign-up')}</legend>
        <label className="check-label">
          <input
            type="checkbox"
            checked={body.travellerSignup === true}
            onChange={(e) =>
              setBody({ ...body, travellerSignup: e.target.checked } as SigninProviders)
            }
          />
          {t('New travellers can create an account with an email code')}
        </label>
        <p className="fineprint">
          {t(
            'Takes effect when a second administrator approves this version. Codes are sent by the email service configured for this environment.',
          )}
        </p>
      </fieldset>
      <fieldset className="settings-provider">
        <legend>{t('One-time-code sign-in')}</legend>
        <label className="field">
          <span>{t('Code sent first by')}</span>
          <select
            value={body.otpDefaultChannel ?? 'email'}
            onChange={(e) =>
              setBody({
                ...body,
                otpDefaultChannel: e.target.value as 'email' | 'sms',
              } as SigninProviders)
            }
          >
            <option value="email">{t('Email')}</option>
            <option value="sms">{t('Phone (SMS)')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('Phone country code')}</span>
          <select
            value={body.phoneCountryCode ?? defaultDialCode}
            aria-invalid={issues.has('phoneCountryCode') || undefined}
            onChange={(e) =>
              setBody({ ...body, phoneCountryCode: e.target.value } as SigninProviders)
            }
          >
            {dialCodes.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} {t(d.country)}
              </option>
            ))}
          </select>
          {issues.get('phoneCountryCode') && (
            <small className="field-error">{t(issues.get('phoneCountryCode')!)}</small>
          )}
        </label>
        <p className="fineprint">
          {t(
            'The sign-in screen selects this channel first and puts this code before a phone number, so a number typed as 020 5555 1234 is sent to +856 20 5555 1234. Travellers can still change both.',
          )}
        </p>
      </fieldset>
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

const statusLabels: Record<InsurerPartner['status'], string> = {
  onboarding: 'Onboarding',
  active: 'Active',
  suspended: 'Suspended',
};
const agreementLabels: Record<InsurerPartner['agreement']['status'], string> = {
  none: 'No agreement',
  negotiating: 'Negotiating',
  signed: 'Signed',
  expired: 'Expired',
};
const assetUrl = (sha: string) => `/api/v1/settings/assets/${sha}`;

function InsurersView({ value }: { value: InsurerPartners }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Insurer partners')}>
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">{t('Insurer')}</th>
            <th scope="col">{t('Status')}</th>
            <th scope="col">{t('Contacts')}</th>
            <th scope="col">{t('Agreement')}</th>
          </tr>
        </thead>
        <tbody>
          {value.insurers.map((p) => (
            <tr key={p.id}>
              <th scope="row">
                <span className="settings-insurer">
                  {p.logo ? (
                    <img src={assetUrl(p.logo)} alt="" width={32} height={32} />
                  ) : (
                    <span className="settings-mark" aria-hidden="true">
                      {p.mark}
                    </span>
                  )}
                  <span>
                    {p.name.en}
                    {p.name.lo && (
                      <span className="muted" lang="lo">
                        {' '}
                        · {p.name.lo}
                      </span>
                    )}
                    <div className="muted settings-mono">{p.id}</div>
                  </span>
                </span>
              </th>
              <td>
                {t(statusLabels[p.status])}
                {p.synthetic && <div className="muted">{t('Synthetic placeholder')}</div>}
                {!p.tenantId && <div className="muted">{t('No portal yet')}</div>}
              </td>
              <td>
                {[p.hotline, p.claimsEmail, p.website].filter(Boolean).join(' · ') || (
                  <span className="muted">{t('Not set')}</span>
                )}
              </td>
              <td>
                {t(agreementLabels[p.agreement.status])}
                {p.agreement.reference && <div className="muted">{p.agreement.reference}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InsurersFields({ body: raw, setBody, issues, me }: FieldsProps & { me: Me }) {
  const body = raw as InsurerPartners;
  const id = useId();
  const [portals, setPortals] = useState<InsurerPortal[]>([]),
    [error, setError] = useState<ApiError | null>(null),
    [newName, setNewName] = useState(''),
    [busy, setBusy] = useState('');
  useEffect(() => {
    api<InsurerPortalList>('/admin/settings/portals', me)
      .then((r) => setPortals(r.items))
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError(0, String(e))));
  }, [me.userId, me.tenantId]);
  const update = (i: number, patch: Partial<InsurerPartner>) =>
    setBody({
      insurers: body.insurers.map((p, n) => (n === i ? { ...p, ...patch } : p)),
    } as InsurerPartners);
  const issue = (i: number, path: string) => issues.get(`insurers.${i}.${path}`);
  const err = (i: number, path: string) => {
    const message = issue(i, path);
    return message ? (
      <small id={`${id}-${i}-${path}`} className="field-error">
        {t(message)}
      </small>
    ) : null;
  };
  const aria = (i: number, path: string) => ({
    'aria-invalid': !!issue(i, path) || undefined,
    'aria-describedby': issue(i, path) ? `${id}-${i}-${path}` : undefined,
  });
  async function createPortal(i: number, name: string) {
    setBusy(`portal-${i}`);
    setError(null);
    try {
      const created = await api<InsurerPortal>('/admin/settings/portals', me, 'POST', { name });
      setPortals((list) => [...list, created]);
      update(i, { tenantId: created.id });
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setBusy('');
    }
  }
  async function uploadLogo(i: number, file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > logoMaxBytes) {
      setError(new ApiError(422, t('Use an image of at most 150 KB.')));
      return;
    }
    setBusy(`logo-${i}`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      const asset = await api<SettingAsset>('/admin/settings/assets', me, 'POST', {
        dataBase64: btoa(binary),
      });
      update(i, { logo: asset.sha256 });
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setBusy('');
    }
  }
  const addInsurer = () => {
    const name = newName.trim();
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'insurer';
    const base = /^[a-z]/.test(slug) ? slug : `i-${slug}`.slice(0, 40);
    let unique = base,
      n = 2;
    while (body.insurers.some((p) => p.id === unique)) unique = `${base.slice(0, 36)}-${n++}`;
    const mark =
      name
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 2)
        .toUpperCase() || 'I';
    setBody({ insurers: [...body.insurers, newInsurerPartner(unique, name, mark)] });
    setNewName('');
  };
  const text = (
    i: number,
    path: string,
    label: string,
    value: string | null,
    set: (v: string) => void,
    type = 'text',
  ) => (
    <label className="field">
      <span>{t(label)}</span>
      <input
        type={type}
        value={value ?? ''}
        {...aria(i, path)}
        onChange={(e) => set(e.target.value)}
      />
      {err(i, path)}
    </label>
  );
  const pair = (
    i: number,
    key: 'address' | 'refundTerms' | 'claimTerms',
    label: string,
    max: number,
  ) => {
    const p = body.insurers[i];
    return (
      <fieldset className="settings-pair">
        <legend>{t(label)}</legend>
        {(['en', 'lo'] as const).map((lang) => (
          <label className="field" key={lang}>
            <span>{lang === 'en' ? t('English') : t('Lao')}</span>
            <textarea
              rows={2}
              lang={lang}
              maxLength={max}
              value={p[key][lang] ?? ''}
              {...aria(i, `${key}.${lang}`)}
              onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
            />
            {err(i, `${key}.${lang}`)}
          </label>
        ))}
      </fieldset>
    );
  };
  return (
    <>
      <ErrorBox error={error} clear={() => setError(null)} />
      {body.insurers.map((p, i) => {
        const portal = portals.find((x) => x.id === p.tenantId);
        return (
          <fieldset className="settings-provider" key={p.id}>
            <legend>
              {p.name.en || p.id} <span className="muted settings-mono">· {p.id}</span>
            </legend>
            {p.synthetic && (
              <p className="fineprint">
                {t('Synthetic placeholder: no real insurer, agreement or cover.')}
              </p>
            )}
            {text(i, 'name.en', 'Name (English)', p.name.en, (v) =>
              update(i, { name: { ...p.name, en: v } }),
            )}
            {text(i, 'name.lo', 'Name (Lao)', p.name.lo, (v) =>
              update(i, { name: { ...p.name, lo: v } }),
            )}
            {text(i, 'mark', 'Short mark (1 to 3 letters)', p.mark, (v) => update(i, { mark: v }))}
            <label className="field">
              <span>{t('Status')}</span>
              <select
                value={p.status}
                {...aria(i, 'status')}
                onChange={(e) => update(i, { status: e.target.value as InsurerPartner['status'] })}
              >
                {insurerStatuses.map((s) => (
                  <option key={s} value={s}>
                    {t(statusLabels[s])}
                  </option>
                ))}
              </select>
            </label>
            <div className="settings-portal">
              <label className="field">
                <span>{t('Portal (insurer workspace)')}</span>
                <select
                  value={p.tenantId ?? ''}
                  {...aria(i, 'tenantId')}
                  onChange={(e) => update(i, { tenantId: e.target.value || null })}
                >
                  <option value="">{t('No portal yet')}</option>
                  {portals.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                  {p.tenantId && !portal && <option value={p.tenantId}>{p.tenantId}</option>}
                </select>
                {err(i, 'tenantId')}
              </label>
              {portal && (
                <p className="fineprint">
                  {portal.members} {t('insurer members')}.{' '}
                  {t('Give people access under Insurer portals below.')}
                </p>
              )}
              {!p.tenantId && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={!!busy || p.name.en.trim().length < 2}
                  onClick={() => void createPortal(i, p.name.en.trim())}
                >
                  <Plus size={16} /> {t('Create portal for')} {p.name.en}
                </button>
              )}
            </div>
            <div className="settings-logo">
              {p.logo ? (
                <img src={assetUrl(p.logo)} alt={`${p.name.en} ${t('logo')}`} height={48} />
              ) : (
                <span className="settings-mark" aria-hidden="true">
                  {p.mark}
                </span>
              )}
              <label className="field">
                <span>{t('Logo (PNG, JPEG or WebP, at most 150 KB)')}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!!busy}
                  onChange={(e) => void uploadLogo(i, e.target.files?.[0])}
                />
              </label>
              {p.logo && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => update(i, { logo: null })}
                >
                  {t('Remove logo')}
                </button>
              )}
            </div>
            {text(
              i,
              'hotline',
              'Insurer hotline',
              p.hotline,
              (v) => update(i, { hotline: v }),
              'tel',
            )}
            {text(
              i,
              'claimsEmail',
              'Claims email',
              p.claimsEmail,
              (v) => update(i, { claimsEmail: v }),
              'email',
            )}
            {text(i, 'website', 'Website', p.website, (v) => update(i, { website: v }), 'url')}
            {pair(i, 'address', 'Address', 300)}
            {text(
              i,
              'dataProtectionEmail',
              'Data protection email',
              p.dataProtectionEmail,
              (v) => update(i, { dataProtectionEmail: v }),
              'email',
            )}
            <fieldset className="settings-pair">
              <legend>{t('Partner contact (console only)')}</legend>
              {text(i, 'contactPerson.name', 'Contact name', p.contactPerson.name, (v) =>
                update(i, { contactPerson: { ...p.contactPerson, name: v } }),
              )}
              {text(
                i,
                'contactPerson.email',
                'Contact email',
                p.contactPerson.email,
                (v) => update(i, { contactPerson: { ...p.contactPerson, email: v } }),
                'email',
              )}
              {text(
                i,
                'contactPerson.phone',
                'Contact phone',
                p.contactPerson.phone,
                (v) => update(i, { contactPerson: { ...p.contactPerson, phone: v } }),
                'tel',
              )}
            </fieldset>
            <fieldset className="settings-pair">
              <legend>{t('Partner agreement')}</legend>
              <label className="field">
                <span>{t('Agreement status')}</span>
                <select
                  value={p.agreement.status}
                  onChange={(e) =>
                    update(i, {
                      agreement: {
                        ...p.agreement,
                        status: e.target.value as InsurerPartner['agreement']['status'],
                      },
                    })
                  }
                >
                  {agreementStatuses.map((s) => (
                    <option key={s} value={s}>
                      {t(agreementLabels[s])}
                    </option>
                  ))}
                </select>
              </label>
              {text(i, 'agreement.reference', 'Agreement reference', p.agreement.reference, (v) =>
                update(i, { agreement: { ...p.agreement, reference: v } }),
              )}
              {text(
                i,
                'agreement.signedOn',
                'Signed on',
                p.agreement.signedOn,
                (v) => update(i, { agreement: { ...p.agreement, signedOn: v } }),
                'date',
              )}
            </fieldset>
            {pair(i, 'refundTerms', 'Refund terms (summary)', 500)}
            {pair(i, 'claimTerms', 'Claim terms (summary)', 500)}
            {text(
              i,
              'termsUrl',
              'Full terms (https link)',
              p.termsUrl,
              (v) => update(i, { termsUrl: v }),
              'url',
            )}
          </fieldset>
        );
      })}
      {issues.get('insurers') && <p className="field-error">{t(issues.get('insurers')!)}</p>}
      {body.insurers.length < insurerLimit && (
        <div className="settings-add">
          <label className="field">
            <span>{t('New insurer name')}</span>
            <input value={newName} maxLength={120} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={newName.trim().length < 2}
            onClick={addInsurer}
          >
            <Plus size={16} /> {t('Add insurer')}
          </button>
        </div>
      )}
      <p className="fineprint">
        {t(
          'An insurer already on quotes cannot be removed: set it to Suspended. Only Active insurers with a portal can be chosen by travellers and agencies.',
        )}
      </p>
    </>
  );
}

/**
 * Insurer portals (insurer organisations) and who works in them. An admin gives a person who
 * signed in through the broker and has no workspace yet the insurer role in one portal.
 */
function PortalsPanel({ me }: { me: Me }) {
  const [portals, setPortals] = useState<InsurerPortal[] | null>(null),
    [pending, setPending] = useState<AdminPendingAccessList | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [notice, setNotice] = useState(''),
    [person, setPerson] = useState(''),
    [portal, setPortal] = useState(''),
    [revision, setRevision] = useState(0);
  const admin = me.role === 'admin';
  useEffect(() => {
    const fail = (e: unknown) => setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    api<InsurerPortalList>('/admin/settings/portals', me)
      .then((r) => setPortals(r.items))
      .catch(fail);
    if (admin)
      api<AdminPendingAccessList>('/admin/pending-access', me).then(setPending).catch(fail);
  }, [me.userId, me.tenantId, revision, admin]);
  async function grant(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice('');
    try {
      await api(`/admin/settings/portals/${portal}/members`, me, 'POST', { userId: person });
      setNotice(t('Access given. The person sees the insurer workspace at their next sign-in.'));
      setPerson('');
      setRevision((n) => n + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    }
  }
  return (
    <section className="panel admin-table-panel" aria-labelledby="settings-portals-heading">
      <h2 id="settings-portals-heading">{t('Insurer portals')}</h2>
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      {!portals && !error && <p role="status">{t('Loading…')}</p>}
      {portals && (
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label={t('Insurer portals table')}
        >
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Portal')}</th>
                <th scope="col">{t('Insurer members')}</th>
              </tr>
            </thead>
            <tbody>
              {portals.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.members}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {admin && pending && portals && (
        <form className="settings-add" onSubmit={grant} aria-label={t('Give portal access')}>
          <label className="field">
            <span>{t('Person waiting for access')}</span>
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t('Choose')}</option>
              {pending.items.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Portal')}</span>
            <select value={portal} onChange={(e) => setPortal(e.target.value)}>
              <option value="">{t('Choose')}</option>
              {portals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button className="button secondary" disabled={!person || !portal}>
            {t('Give insurer access')}
          </button>
          {!pending.items.length && (
            <p className="fineprint">
              {t('Nobody is waiting. People appear here after their first sign-in.')}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

const productStatusLabels: Record<ProductSetting['status'], string> = {
  active: 'Active',
  withdrawn: 'Withdrawn',
};
const percent = (bps: number) => `${(bps / 100).toLocaleString('en-GB')}%`;

function ProductsView({ value }: { value: ProductsSetting }) {
  return (
    <>
      <p>
        {t('Agency commission')}: <strong>{percent(value.commissionRateBps)}</strong>
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Products and rates')}>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Package')}</th>
              <th scope="col">{t('Status')}</th>
              <th scope="col">{t('Price per person')}</th>
              <th scope="col">{t('Terms version')}</th>
            </tr>
          </thead>
          <tbody>
            {value.products.map((p) => (
              <tr key={p.id}>
                <th scope="row">
                  {p.name.en}
                  {p.name.lo && (
                    <span className="muted" lang="lo">
                      {' '}
                      · {p.name.lo}
                    </span>
                  )}
                  <div className="muted settings-mono">{p.id}</div>
                </th>
                <td>
                  {t(productStatusLabels[p.status])}
                  {p.suggested && <div>{t('Suggested by default')}</div>}
                  {p.synthetic && <div className="muted">{t('Synthetic placeholder')}</div>}
                </td>
                <td>
                  {[...p.bands]
                    .sort((a, b) => a.minDays - b.minDays)
                    .map((b) => (
                      <div key={b.minDays}>
                        {b.minDays === b.maxDays ? b.minDays : `${b.minDays}–${b.maxDays}`}{' '}
                        {t('days')}: {money(b.amountMinor, p.currency)}
                      </div>
                    ))}
                </td>
                <td className="settings-mono">{p.termsVersion}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ProductsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ProductsSetting;
  const id = useId();
  const [newName, setNewName] = useState('');
  const update = (i: number, patch: Partial<ProductSetting>) =>
    setBody({
      ...body,
      products: body.products.map((p, n) => (n === i ? { ...p, ...patch } : p)),
    } as ProductsSetting);
  const issueAt = (path: string) => issues.get(path);
  const err = (path: string) => {
    const message = issueAt(path);
    return message ? (
      <small id={`${id}-${path}`} className="field-error">
        {t(message)}
      </small>
    ) : null;
  };
  const aria = (path: string) => ({
    'aria-invalid': !!issueAt(path) || undefined,
    'aria-describedby': issueAt(path) ? `${id}-${path}` : undefined,
  });
  const pair = (i: number, key: 'name' | 'description' | 'exclusions', label: string) => {
    const p = body.products[i];
    return (
      <fieldset className="settings-pair">
        <legend>{t(label)}</legend>
        {(['en', 'lo'] as const).map((lang) => (
          <label className="field" key={lang}>
            <span>{lang === 'en' ? t('English') : t('Lao')}</span>
            {key === 'name' ? (
              <input
                lang={lang}
                value={p[key][lang] ?? ''}
                {...aria(`products.${i}.${key}.${lang}`)}
                onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
              />
            ) : (
              <textarea
                rows={2}
                lang={lang}
                value={p[key][lang] ?? ''}
                {...aria(`products.${i}.${key}.${lang}`)}
                onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
              />
            )}
            {err(`products.${i}.${key}.${lang}`)}
          </label>
        ))}
      </fieldset>
    );
  };
  const addProduct = () => {
    const name = newName.trim();
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 36) || 'package';
    let unique = /^[a-z]/.test(base) ? base : `p-${base}`,
      n = 2;
    while (body.products.some((p) => p.id === unique)) unique = `${base}-${n++}`;
    setBody({
      ...body,
      products: [
        ...body.products,
        {
          id: unique,
          name: { en: name, lo: null },
          description: { en: name, lo: null },
          currency: 'LAK',
          bands: [{ minDays: 1, maxDays: 7, amountMinor: 100000 }],
          features: [],
          exclusions: { en: 'Proposed terms; insurer approval required.', lo: null },
          termsVersion: `draft-${new Date().toISOString().slice(0, 10)}`,
          status: 'withdrawn',
          synthetic: false,
          suggested: false,
        },
      ],
    });
    setNewName('');
  };
  return (
    <>
      <label className="field">
        <span>{t('Agency commission (%)')}</span>
        <input
          type="number"
          min={0}
          max={30}
          step={0.01}
          value={body.commissionRateBps / 100}
          {...aria('commissionRateBps')}
          onChange={(e) =>
            setBody({ ...body, commissionRateBps: Math.round(Number(e.target.value) * 100) })
          }
        />
        {err('commissionRateBps')}
      </label>
      {body.products.map((p, i) => (
        <fieldset className="settings-provider" key={i}>
          <legend>
            {p.name.en || p.id} <span className="muted settings-mono">· {p.id}</span>
          </legend>
          {p.synthetic && (
            <p className="fineprint">{t('Proposed workbook package: not an insurer offer.')}</p>
          )}
          {pair(i, 'name', 'Package name')}
          {pair(i, 'description', 'Description')}
          <label className="field">
            <span>{t('Status')}</span>
            <select
              value={p.status}
              onChange={(e) => update(i, { status: e.target.value as ProductSetting['status'] })}
            >
              {productStatuses.map((s) => (
                <option key={s} value={s}>
                  {t(productStatusLabels[s])}
                </option>
              ))}
            </select>
          </label>
          <label className="check-label">
            <input
              type="radio"
              name={`${id}-suggested`}
              checked={!!p.suggested}
              disabled={p.status !== 'active'}
              {...aria(`products.${i}.suggested`)}
              onChange={() =>
                setBody({
                  ...body,
                  products: body.products.map((q, k) => ({ ...q, suggested: k === i })),
                })
              }
            />
            <span>{t('Suggest and select this package by default')}</span>
            {err(`products.${i}.suggested`)}
          </label>
          <label className="field">
            <span>{t('Terms version')}</span>
            <input
              className="settings-mono"
              value={p.termsVersion}
              {...aria(`products.${i}.termsVersion`)}
              onChange={(e) => update(i, { termsVersion: e.target.value })}
            />
            {err(`products.${i}.termsVersion`)}
          </label>
          <fieldset className="settings-pair">
            <legend>{t('Price bands per traveller (LAK)')}</legend>
            {p.bands.map((b, n) => {
              const setBand = (patch: Partial<typeof b>) =>
                update(i, { bands: p.bands.map((x, k) => (k === n ? { ...x, ...patch } : x)) });
              return (
                <div className="settings-band" key={n}>
                  <label className="field">
                    <span>{t('From day')}</span>
                    <input
                      type="number"
                      min={1}
                      max={maxTripDays}
                      value={b.minDays}
                      onChange={(e) => setBand({ minDays: Number(e.target.value) })}
                    />
                  </label>
                  <label className="field">
                    <span>{t('To day')}</span>
                    <input
                      type="number"
                      min={1}
                      max={maxTripDays}
                      value={b.maxDays}
                      onChange={(e) => setBand({ maxDays: Number(e.target.value) })}
                    />
                  </label>
                  <KipField
                    label={t('Price per person')}
                    minor={b.amountMinor}
                    currency={p.currency}
                    onChange={(amountMinor) => setBand({ amountMinor })}
                  />
                  {p.bands.length > 1 && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => update(i, { bands: p.bands.filter((_, k) => k !== n) })}
                    >
                      {t('Remove band')}
                    </button>
                  )}
                </div>
              );
            })}
            {err(`products.${i}.bands`)}
            {bandGaps(p.bands).length > 0 && (
              <p className="notice" role="status">
                {t('No price for trips of')}{' '}
                {bandGaps(p.bands)
                  .map((g) => (g.from === g.to ? `${g.from}` : `${g.from}–${g.to}`))
                  .join(', ')}{' '}
                {t('days: travellers see this package as not offered for those lengths.')}
              </p>
            )}
            {p.bands.length < 12 && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  const last = p.bands.reduce((m, b) => Math.max(m, b.maxDays), 0);
                  update(i, {
                    bands: [
                      ...p.bands,
                      { minDays: last + 1, maxDays: last + 7, amountMinor: 100000 },
                    ],
                  });
                }}
              >
                <Plus size={16} /> {t('Add price band')}
              </button>
            )}
          </fieldset>
          <fieldset className="settings-pair">
            <legend>{t('Benefits (label: value)')}</legend>
            {p.features.map((f, n) => (
              <div className="settings-band" key={n}>
                {(['en', 'lo'] as const).map((lang) => (
                  <label className="field" key={lang}>
                    <span>
                      {t('Benefit')} {n + 1} · {lang === 'en' ? t('English') : t('Lao')}
                    </span>
                    <input
                      lang={lang}
                      value={f[lang] ?? ''}
                      {...aria(`products.${i}.features.${n}.${lang}`)}
                      onChange={(e) =>
                        update(i, {
                          features: p.features.map((x, k) =>
                            k === n ? { ...x, [lang]: e.target.value } : x,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => update(i, { features: p.features.filter((_, k) => k !== n) })}
                >
                  {t('Remove benefit')}
                </button>
              </div>
            ))}
            {p.features.length < 15 && (
              <button
                type="button"
                className="button secondary"
                onClick={() => update(i, { features: [...p.features, { en: '', lo: null }] })}
              >
                <Plus size={16} /> {t('Add benefit')}
              </button>
            )}
          </fieldset>
          {pair(i, 'exclusions', 'Terms and exclusions')}
        </fieldset>
      ))}
      {issues.get('products') && <p className="field-error">{t(issues.get('products')!)}</p>}
      {body.products.length < productLimit && (
        <div className="settings-add">
          <label className="field">
            <span>{t('New package name')}</span>
            <input value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={newName.trim().length < 2}
            onClick={addProduct}
          >
            <Plus size={16} /> {t('Add package')}
          </button>
        </div>
      )}
      <p className="fineprint">
        {t(
          'A new package starts Withdrawn: set it to Active when its price and terms are agreed. A package already on quotes cannot be removed: withdraw it.',
        )}
      </p>
    </>
  );
}

const emergencyNames: Record<(typeof emergencyIds)[number], string> = {
  police: 'Police',
  fire: 'Fire',
  ambulance: 'Ambulance',
  tourist_police: 'Tourist police',
};

const govSourceLabels: Record<GovDashboardPolicySetting['dataSource'], string> = {
  synthetic_seed: 'Synthetic sample data',
  activity_rollup: 'From eTravel records (rollup job)',
};

/** One sample kip amount to show what a rate means: LAK 1,000,000. */
const rateSample = 100_000_000;

function RatesView({ value }: { value: ExchangeRatesSetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Base currency')}</dt>
        <dd>{t('Lao kip (LAK), stored for every amount')}</dd>
      </div>
      {displayCurrencies.map((c) => {
        const rate = value.rates[c];
        const sample = fromLak(rateSample, c, value.rates);
        return (
          <div key={c}>
            <dt>{t(displayCurrencyNames[c])}</dt>
            <dd>
              {rate === null
                ? t('Not shown')
                : `1 ${c} = ${formatLak(Math.round(rate * 100))}${
                    sample === null
                      ? ''
                      : ` · ${formatLak(rateSample)} ≈ ${formatForeign(sample, c)}`
                  }`}
            </dd>
          </div>
        );
      })}
      <div>
        <dt>{t('Source')}</dt>
        <dd>{value.source ?? '—'}</dd>
      </div>
      <div>
        <dt>{t('Applies from')}</dt>
        <dd>
          {value.effectiveOn ?? '—'}
          {exchangeRatesStale(value) && (
            <strong className="field-error" data-testid="rates-stale">
              {' '}
              · {t('Out of date: older than the update schedule allows')}
            </strong>
          )}
        </dd>
      </div>
      <div>
        <dt>{t('Update schedule')}</dt>
        <dd>{t(rateCadenceNames[value.cadence ?? 'daily'])}</dd>
      </div>
    </dl>
  );
}

function RatesFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ExchangeRatesSetting;
  const id = useId();
  const [text, setText] = useState<Record<DisplayCurrency, string>>(() => ({
    USD: body.rates.USD === null ? '' : String(body.rates.USD),
    THB: body.rates.THB === null ? '' : String(body.rates.THB),
    CNY: body.rates.CNY === null ? '' : String(body.rates.CNY),
  }));
  const setRate = (c: DisplayCurrency, v: string) => {
    setText({ ...text, [c]: v });
    const clean = v.trim().replace(/,/g, '');
    const n = clean === '' ? null : Number(clean);
    setBody({ ...body, rates: { ...body.rates, [c]: n === null || Number.isNaN(n) ? -1 : n } });
  };
  const error = (key: string) =>
    issues.get(key) && (
      <small id={`${id}-${key}`} className="field-error">
        {t(issues.get(key)!)}
      </small>
    );
  return (
    <>
      <p className="muted">
        {t('Kip for one unit of each currency. Leave a rate empty to hide that currency.')}
      </p>
      {displayCurrencies.map((c) => {
        const key = `rates.${c}`;
        return (
          <label className="field" key={c}>
            <span>
              {t(displayCurrencyNames[c])} · {t('kip for 1')} {c}
            </span>
            <input
              inputMode="decimal"
              autoComplete="off"
              value={text[c]}
              placeholder={c === 'USD' ? '21500' : c === 'THB' ? '640' : '3000'}
              aria-invalid={issues.has(key) || undefined}
              aria-describedby={issues.has(key) ? `${id}-${key}` : undefined}
              onChange={(e) => setRate(c, e.target.value)}
            />
            {error(key)}
          </label>
        );
      })}
      <label className="field">
        <span>{t('Source of the rates')}</span>
        <input
          value={body.source ?? ''}
          maxLength={120}
          placeholder={t('For example Bank of the Lao PDR reference rate')}
          aria-invalid={issues.has('source') || undefined}
          aria-describedby={issues.has('source') ? `${id}-source` : undefined}
          onChange={(e) => setBody({ ...body, source: e.target.value || null })}
        />
        {error('source')}
      </label>
      <label className="field">
        <span>{t('Applies from')}</span>
        <input
          type="date"
          value={body.effectiveOn ?? ''}
          aria-invalid={issues.has('effectiveOn') || undefined}
          aria-describedby={issues.has('effectiveOn') ? `${id}-effectiveOn` : undefined}
          onChange={(e) => setBody({ ...body, effectiveOn: e.target.value || null })}
        />
        {error('effectiveOn')}
      </label>
      <label className="field">
        <span>{t('Update schedule')}</span>
        <select
          value={body.cadence ?? 'daily'}
          onChange={(e) => setBody({ ...body, cadence: e.target.value as RateCadence })}
        >
          {rateCadences.map((c) => (
            <option key={c} value={c}>
              {t(rateCadenceNames[c])}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        {t(
          'Bank of the Lao PDR publishes buy and sell rates each banking day. Enter the mid point of buy and sell.',
        )}{' '}
        <a href={bolRatePage} target="_blank" rel="noreferrer">
          {t('Open the BOL exchange rate page')}
        </a>
      </p>
    </>
  );
}

type ServiceTimeKey = Exclude<keyof ServiceTimesSetting, 'supportTargets'>;
const serviceTimeFields: { key: ServiceTimeKey; label: string; unit: string }[] = [
  { key: 'quoteValidMinutes', label: 'Quote and payment can be paid for', unit: 'minutes' },
  { key: 'insurerReviewMinutes', label: 'Insurer response target', unit: 'minutes' },
  { key: 'claimLinkHours', label: 'Hospital claim link valid for', unit: 'hours' },
  { key: 'stuckAfterHours', label: 'Case is flagged as stuck after', unit: 'hours' },
  { key: 'supportReopenDays', label: 'Resolved ticket can be reopened for', unit: 'days' },
  {
    key: 'govRollupHour',
    label: 'Nightly government count starts at (Vientiane hour)',
    unit: 'hour',
  },
  // M7 (ADR-101): one default for individual and group trips, on the web and in the app.
  {
    key: 'defaultTripDays',
    label: 'A new trip covers, until the end date is changed',
    unit: 'days',
  },
];

function ServiceTimesView({ value }: { value: ServiceTimesSetting }) {
  return (
    <>
      <dl className="admin-facts settings-facts">
        {serviceTimeFields.map((f) => (
          <div key={f.key}>
            <dt>{t(f.label)}</dt>
            <dd>
              {f.key === 'govRollupHour'
                ? `${String(value.govRollupHour).padStart(2, '0')}:00`
                : `${value[f.key] ?? defaultServiceTimes[f.key]} ${t(f.unit)}`}
            </dd>
          </div>
        ))}
      </dl>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Support targets')}>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Support topic')}</th>
              <th scope="col">{t('First response (hours)')}</th>
              <th scope="col">{t('Resolution (hours)')}</th>
            </tr>
          </thead>
          <tbody>
            {ticketCategories.map((c) => (
              <tr key={c}>
                <th scope="row">{categoryLabel(c)}</th>
                <td>{value.supportTargets[c].firstResponseHours}</td>
                <td>{value.supportTargets[c].resolutionHours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ServiceTimesFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ServiceTimesSetting;
  const id = useId();
  const number = (
    path: string,
    label: string,
    value: number,
    [min, max]: readonly [number, number],
    onChange: (n: number) => void,
  ) => {
    const key = `${id}-${path.replace(/\./g, '-')}`;
    return (
      <label className="field" key={path}>
        <span>{label}</span>
        <input
          type="number"
          min={min}
          max={max}
          step={1}
          value={value}
          aria-invalid={issues.has(path) || undefined}
          aria-describedby={issues.has(path) ? key : `${key}-hint`}
          onChange={(e) => onChange(Math.round(Number(e.target.value)))}
        />
        <small id={`${key}-hint`} className="muted">
          {t('From {min} to {max}').replace('{min}', String(min)).replace('{max}', String(max))}
        </small>
        {issues.get(path) && (
          <small id={key} className="field-error">
            {t(issues.get(path)!)}
          </small>
        )}
      </label>
    );
  };
  return (
    <>
      {serviceTimeFields.map((f) =>
        number(
          f.key,
          `${t(f.label)} (${t(f.unit)})`,
          body[f.key] ?? defaultServiceTimes[f.key],
          serviceTimeLimits[f.key],
          (n) => setBody({ ...body, [f.key]: n }),
        ),
      )}
      <h3>{t('Support targets')}</h3>
      {ticketCategories.map((c) => (
        <fieldset className="settings-pair" key={c}>
          <legend>{categoryLabel(c)}</legend>
          {number(
            `supportTargets.${c}.firstResponseHours`,
            t('First response (hours)'),
            body.supportTargets[c].firstResponseHours,
            serviceTimeLimits.firstResponseHours,
            (n) =>
              setBody({
                ...body,
                supportTargets: {
                  ...body.supportTargets,
                  [c]: { ...body.supportTargets[c], firstResponseHours: n },
                },
              }),
          )}
          {number(
            `supportTargets.${c}.resolutionHours`,
            t('Resolution (hours)'),
            body.supportTargets[c].resolutionHours,
            serviceTimeLimits.resolutionHours,
            (n) =>
              setBody({
                ...body,
                supportTargets: {
                  ...body.supportTargets,
                  [c]: { ...body.supportTargets[c], resolutionHours: n },
                },
              }),
          )}
        </fieldset>
      ))}
    </>
  );
}

function TeletourPolicyView({ value }: { value: TeletourReviewPolicySetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Review order')}</dt>
        <dd>{t(stageOrderNames[value.stageOrder])}</dd>
      </div>
      <div>
        <dt>{t('Tourism response target (hours)')}</dt>
        <dd>{value.tourismSlaHours}</dd>
      </div>
      <div>
        <dt>{t('Public Security response target (hours)')}</dt>
        <dd>{value.securitySlaHours}</dd>
      </div>
      <div>
        <dt>{t('Passport valid after the trip ends (days)')}</dt>
        <dd>{value.passportMarginDays}</dd>
      </div>
      <div>
        <dt>{t('Group insurance')}</dt>
        <dd>{t(insuranceGateNames[value.insuranceGate])}</dd>
      </div>
      <div>
        <dt>{t('Daily plan: meals required')}</dt>
        <dd>{value.requireMeals ? t('Yes') : t('No')}</dd>
      </div>
      <div>
        <dt>{t('Daily plan: shopping required')}</dt>
        <dd>{value.requireShopping ? t('Yes') : t('No')}</dd>
      </div>
    </dl>
  );
}

function TeletourPolicyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as TeletourReviewPolicySetting;
  const id = useId();
  const number = (
    key: 'tourismSlaHours' | 'securitySlaHours' | 'passportMarginDays',
    label: string,
    min: number,
    max: number,
  ) => (
    <label className="field">
      <span>{t(label)}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={body[key]}
        aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.has(key) ? `${id}-${key}` : `${id}-${key}-hint`}
        onChange={(e) => setBody({ ...body, [key]: Math.round(Number(e.target.value)) })}
      />
      <small id={`${id}-${key}-hint`} className="muted">
        {t('From {min} to {max}').replace('{min}', String(min)).replace('{max}', String(max))}
      </small>
      {issues.get(key) && (
        <small id={`${id}-${key}`} className="field-error">
          {t(issues.get(key)!)}
        </small>
      )}
    </label>
  );
  return (
    <>
      <label className="field">
        <span>{t('Review order')}</span>
        <select
          value={body.stageOrder}
          onChange={(e) =>
            setBody({
              ...body,
              stageOrder: e.target.value as TeletourReviewPolicySetting['stageOrder'],
            })
          }
        >
          {stageOrders.map((o) => (
            <option key={o} value={o}>
              {t(stageOrderNames[o])}
            </option>
          ))}
        </select>
      </label>
      {number('tourismSlaHours', 'Tourism response target (hours)', 1, 2160)}
      {number('securitySlaHours', 'Public Security response target (hours)', 1, 2160)}
      {number('passportMarginDays', 'Passport valid after the trip ends (days)', 0, 366)}
      <label className="field">
        <span>{t('Group insurance')}</span>
        <select
          value={body.insuranceGate}
          aria-describedby={`${id}-gate-hint`}
          onChange={(e) =>
            setBody({
              ...body,
              insuranceGate: e.target.value as TeletourReviewPolicySetting['insuranceGate'],
            })
          }
        >
          {insuranceGates.map((g) => (
            <option key={g} value={g}>
              {t(insuranceGateNames[g])}
            </option>
          ))}
        </select>
        <small id={`${id}-gate-hint`} className="muted">
          {t('A submission already sent keeps the rule it was sent under.')}
        </small>
      </label>
      <fieldset className="field">
        <legend>{t('Daily travel plan')}</legend>
        <small className="muted">
          {t('Route and accommodation are always required. Choose what else every day needs.')}
        </small>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={body.requireMeals}
            onChange={(e) => setBody({ ...body, requireMeals: e.target.checked })}
          />
          {t('Meals required every day')}
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={body.requireShopping}
            onChange={(e) => setBody({ ...body, requireShopping: e.target.checked })}
          />
          {t('Shopping required every day')}
        </label>
      </fieldset>
    </>
  );
}

function GovPolicyView({ value }: { value: GovDashboardPolicySetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Smallest count shown')}</dt>
        <dd>
          {value.minCell} · {t('Counts under {n} are hidden').replace('{n}', String(value.minCell))}
        </dd>
      </div>
      <div>
        <dt>{t('Months in the trend')}</dt>
        <dd>{value.monthsShown}</dd>
      </div>
      <div>
        <dt>{t('Counts shown')}</dt>
        <dd>{t(govSourceLabels[value.dataSource ?? 'synthetic_seed'])}</dd>
      </div>
    </dl>
  );
}

function GovPolicyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as GovDashboardPolicySetting;
  const id = useId();
  const field = (key: 'minCell' | 'monthsShown', label: string, min: number, max: number) => (
    <label className="field">
      <span>{t(label)}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={body[key]}
        aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.has(key) ? `${id}-${key}` : `${id}-${key}-hint`}
        onChange={(e) => setBody({ ...body, [key]: Math.round(Number(e.target.value)) })}
      />
      <small id={`${id}-${key}-hint`} className="muted">
        {t('From {min} to {max}').replace('{min}', String(min)).replace('{max}', String(max))}
      </small>
      {issues.get(key) && (
        <small id={`${id}-${key}`} className="field-error">
          {t(issues.get(key)!)}
        </small>
      )}
    </label>
  );
  return (
    <>
      {field('minCell', 'Smallest count shown', 3, 50)}
      {field('monthsShown', 'Months in the trend', 3, 24)}
      <label className="field">
        <span>{t('Counts shown')}</span>
        <select
          value={body.dataSource ?? 'synthetic_seed'}
          aria-describedby={`${id}-source-hint`}
          onChange={(e) =>
            setBody({
              ...body,
              dataSource: e.target.value as GovDashboardPolicySetting['dataSource'],
            })
          }
        >
          {(Object.keys(govSourceLabels) as GovDashboardPolicySetting['dataSource'][]).map((k) => (
            <option key={k} value={k}>
              {t(govSourceLabels[k])}
            </option>
          ))}
        </select>
        <small id={`${id}-source-hint`} className="muted">
          {t('eTravel records are counted by the rollup job (npm run gov:rollup).')}
        </small>
      </label>
    </>
  );
}

function EmergencyView({ value }: { value: EmergencyNumbersSetting }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Emergency numbers')}>
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">{t('Service')}</th>
            <th scope="col">{t('Number')}</th>
            <th scope="col">{t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {value.numbers.map((n) => (
            <tr key={n.id}>
              <th scope="row">
                {n.label.en}{' '}
                <span className="muted" lang="lo">
                  · {n.label.lo}
                </span>
              </th>
              <td className="settings-mono">{n.number}</td>
              <td>
                {n.status === 'confirmed' ? t('Confirmed') : t('Pending Ministry confirmation')}
                <div className="muted">{n.source}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmergencyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as EmergencyNumbersSetting;
  const id = useId();
  type Entry = EmergencyNumbersSetting['numbers'][number];
  const update = (i: number, patch: Partial<Entry>) =>
    setBody({ numbers: body.numbers.map((n, k) => (k === i ? { ...n, ...patch } : n)) });
  const missing = emergencyIds.filter((x) => !body.numbers.some((n) => n.id === x));
  const err = (path: string) =>
    issues.get(path) ? (
      <small id={`${id}-${path}`} className="field-error">
        {t(issues.get(path)!)}
      </small>
    ) : null;
  const aria = (path: string) => ({
    'aria-invalid': issues.has(path) || undefined,
    'aria-describedby': issues.has(path) ? `${id}-${path}` : undefined,
  });
  return (
    <>
      {body.numbers.map((n, i) => (
        <fieldset className="settings-provider" key={n.id}>
          <legend>{t(emergencyNames[n.id])}</legend>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Number to dial')}
            </span>
            <input
              inputMode="numeric"
              className="settings-mono"
              value={n.number}
              {...aria(`numbers.${i}.number`)}
              onChange={(e) => update(i, { number: e.target.value })}
            />
            {err(`numbers.${i}.number`)}
          </label>
          <label className="field">
            <span>{t('Label (English)')}</span>
            <input
              value={n.label.en}
              onChange={(e) => update(i, { label: { ...n.label, en: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>{t('Label (Lao)')}</span>
            <input
              lang="lo"
              value={n.label.lo}
              onChange={(e) => update(i, { label: { ...n.label, lo: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Confirmation')}
            </span>
            <select
              value={n.status}
              onChange={(e) => update(i, { status: e.target.value as Entry['status'] })}
            >
              <option value="unconfirmed">{t('Pending Ministry confirmation')}</option>
              <option value="confirmed">{t('Confirmed by the Ministry')}</option>
            </select>
          </label>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Source')}
            </span>
            <input
              value={n.source}
              {...aria(`numbers.${i}.source`)}
              onChange={(e) => update(i, { source: e.target.value })}
            />
            {err(`numbers.${i}.source`)}
          </label>
          {n.id === 'tourist_police' && (
            <button
              type="button"
              className="button secondary"
              onClick={() => setBody({ numbers: body.numbers.filter((x) => x.id !== n.id) })}
            >
              {t('Remove tourist police')}
            </button>
          )}
        </fieldset>
      ))}
      {missing.includes('tourist_police') && (
        <button
          type="button"
          className="button secondary"
          onClick={() =>
            setBody({
              numbers: [
                ...body.numbers,
                {
                  id: 'tourist_police',
                  number: '',
                  label: { en: 'Tourist police', lo: 'ຕຳຫຼວດທ່ອງທ່ຽວ' },
                  status: 'unconfirmed',
                  source: 'Pending MoPS confirmation',
                },
              ],
            })
          }
        >
          <Plus size={16} /> {t('Add tourist police')}
        </button>
      )}
    </>
  );
}

const referenceListNames = {
  payoutBanks: 'Payout banks',
  declineReasons: 'Reasons to decline a claim',
  partialReasons: 'Reasons to approve a claim in part',
} as const;
type ReferenceListKey = keyof typeof referenceListNames;

function ReferenceListsView({ value }: { value: ReferenceListsSetting }) {
  return (
    <>
      <h3>{t('Nationalities listed first')}</h3>
      <p>{value.topNationalities.map((c) => `${countryName(c)} (${c})`).join(', ')}</p>
      {(Object.keys(referenceListNames) as ReferenceListKey[]).map((key) => (
        <div key={key}>
          <h3>{t(referenceListNames[key])}</h3>
          {value[key].length ? (
            <ul className="settings-list">
              {value[key].map((item) => (
                <li key={item.id}>
                  {item.name.en}{' '}
                  {item.name.lo && (
                    <span className="muted" lang="lo">
                      · {item.name.lo}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t('None: the insurer writes the reason.')}</p>
          )}
        </div>
      ))}
    </>
  );
}

function ReferenceListsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ReferenceListsSetting;
  const id = useId();
  const [codes, setCodes] = useState(body.topNationalities.join(', '));
  const err = (path: string) =>
    issues.get(path) ? (
      <small id={`${id}-${path}`} className="field-error">
        {t(issues.get(path)!)}
      </small>
    ) : null;
  const aria = (path: string) => ({
    'aria-invalid': issues.has(path) || undefined,
    'aria-describedby': issues.has(path) ? `${id}-${path}` : undefined,
  });
  const setList = (key: ReferenceListKey, items: ReferenceListItem[]) =>
    setBody({ ...body, [key]: items });
  return (
    <>
      <label className="field">
        <span>{t('Nationalities listed first (two-letter codes, in order)')}</span>
        <input
          className="settings-mono"
          value={codes}
          {...aria('topNationalities')}
          onChange={(e) => {
            setCodes(e.target.value);
            setBody({
              ...body,
              topNationalities: e.target.value
                .toUpperCase()
                .split(/[\s,]+/)
                .filter(Boolean),
            });
          }}
        />
        <small className="muted">
          {body.topNationalities.map((c) => countryName(c)).join(', ')}
        </small>
        {err('topNationalities')}
        {err(
          body.topNationalities
            .map((_, i) => `topNationalities.${i}`)
            .find((path) => issues.has(path)) ?? 'topNationalities.none',
        )}
      </label>
      {(Object.keys(referenceListNames) as ReferenceListKey[]).map((key) => (
        <fieldset className="settings-provider" key={key}>
          <legend>{t(referenceListNames[key])}</legend>
          {err(key)}
          {body[key].map((item, i) => {
            const update = (patch: Partial<ReferenceListItem>) =>
              setList(
                key,
                body[key].map((x, k) => (k === i ? { ...x, ...patch } : x)),
              );
            const label = `${t(referenceListNames[key])} ${i + 1}`;
            return (
              <div className="settings-list-row" key={i}>
                <label className="field">
                  <span>
                    {label} · {t('Code')}
                  </span>
                  <input
                    className="settings-mono"
                    value={item.id}
                    {...aria(`${key}.${i}.id`)}
                    onChange={(e) => update({ id: e.target.value })}
                  />
                  {err(`${key}.${i}.id`)}
                </label>
                <label className="field">
                  <span>
                    {label} · {t('English')}
                  </span>
                  <input
                    value={item.name.en}
                    {...aria(`${key}.${i}.name.en`)}
                    onChange={(e) => update({ name: { ...item.name, en: e.target.value } })}
                  />
                  {err(`${key}.${i}.name.en`)}
                </label>
                <label className="field">
                  <span>
                    {label} · {t('Lao')}
                  </span>
                  <input
                    lang="lo"
                    value={item.name.lo ?? ''}
                    onChange={(e) => update({ name: { ...item.name, lo: e.target.value } })}
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setList(
                      key,
                      body[key].filter((_, k) => k !== i),
                    )
                  }
                >
                  {t('Remove')} <span className="visually-hidden">{label}</span>
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              setList(key, [
                ...body[key],
                { id: `item-${body[key].length + 1}`, name: { en: '', lo: '' } },
              ])
            }
          >
            <Plus size={16} /> {t('Add')}
          </button>
        </fieldset>
      ))}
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

/**
 * A price typed in whole kip ("69,500"), stored in minor units (H4). The figure under the
 * field shows the stored price, so a slip of a zero is visible before approval.
 */
function KipField({
  label,
  minor,
  currency,
  onChange,
}: {
  label: string;
  minor: number;
  currency: string;
  onChange: (minor: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => amountText(minor, currency));
  // Follow a value changed elsewhere (reset, new band) unless the field holds unparsed text.
  useEffect(() => {
    const parsed = parseAmount(text, currency);
    if (parsed !== null && parsed !== minor) setText(amountText(minor, currency));
  }, [minor]);
  return (
    <label className="field">
      <span>
        {label} ({currency})
      </span>
      <input
        inputMode={currency === 'LAK' ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={text}
        aria-describedby={id}
        aria-invalid={parseAmount(text, currency) === null || undefined}
        onChange={(e) => {
          setText(e.target.value);
          // An unreadable price is sent as 0, which the server refuses with a field message.
          onChange(parseAmount(e.target.value, currency) ?? 0);
        }}
      />
      <AmountEcho text={text} currency={currency} id={id} />
    </label>
  );
}
