// Admin console v1 for eTravel staff (ADR-033). Loaded lazily, only for admin, staff and
// finance when `admin.console` is on. Desktop-first; tables scroll inside their own box on
// narrow screens. Every list is synthetic demonstration data; nothing here is live cover.
import { lazy, Suspense, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  Landmark,
  Globe2,
  RotateCcw,
  History,
  Hospital,
  LifeBuoy,
  LogOut,
  PackageSearch,
  Scale,
  Settings2,
  ShieldCheck,
  Siren,
  UsersRound,
} from 'lucide-react';
import { api, ApiError, dateTime, type Actor, type Me } from '../lib';
import { isEnabled } from '../flags';
import { sosDeskFlag } from '../../shared/sos';
import { Badge, Brand, ErrorBox, PageHeading } from '../components';
import { KpiTile } from '../ui/kit';
import { AuditTrail } from '../ui/AuditTrail';
import { t } from '../i18n';
import { products } from '../../shared/products';
import {
  assignableRoles,
  revealMinutes,
  type AdminCase,
  type AdminException,
  type AdminExceptionKind,
  type AdminExceptionQueue,
  type AdminMember,
  type AdminGrantResult,
  type AdminPendingAccessList,
  type AdminUsers,
  type AssignableRole,
} from '../../shared/admin';
import './admin.css';

// SOS desk (ADR-043): its own chunk, loaded only when an admin or staff member opens it.
const SosDesk = lazy(() => import('./SosDesk').then((m) => ({ default: m.SosDesk })));
// Rules as configuration (ADR-039): its own lazy chunk, so zod and the editors load only
// when the Rules screen opens. The flag key matches `rulesFlag` in shared/rules.ts.
const RulesScreen = lazy(() => import('./RulesScreen').then((m) => ({ default: m.RulesScreen })));
const rulesOn = (me: Me) => me.flags['rules.config'] === true;
// Admin Settings (ADR-060): its own lazy chunk while `admin.settings` is on. The flag key
// matches `settingsFlag` in shared/settings.ts.
const SettingsScreen = lazy(() =>
  import('./SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
);
const settingsOn = (me: Me) => isEnabled(me, 'admin.settings');
// Refund money track (ADR-040): its own lazy chunk while `refund.cancel` is on.
const RefundMoney = lazy(() =>
  import('../refund/RefundMoney').then((m) => ({ default: m.RefundMoney })),
);
const refundsOn = (me: Me) => isEnabled(me, 'refund.cancel');
// Finance screens (ADR-044): their own lazy chunk while `finance.console` is on, for finance
// and admin only. The flag key matches `financeFlag` in shared/finance.ts.
const FinanceScreens = lazy(() =>
  import('../finance/FinanceScreens').then((m) => ({ default: m.FinanceScreens })),
);
const financeOn = (me: Me) =>
  (me.role === 'finance' || me.role === 'admin') && isEnabled(me, 'finance.console');
// Support desk (ADR-045): its own lazy chunk while `support.desk` is on, admin and staff only.
// Hospital directory (Wave 1, 13 Dec plan): its own lazy chunk, admin and staff only, the
// directory editors that server/facilities.ts and RLS allow.
const MoneyOverview = lazy(() =>
  import('../finance/MoneyOverview').then((m) => ({ default: m.MoneyOverview })),
);
const HospitalDirectory = lazy(() =>
  import('./HospitalDirectory').then((m) => ({ default: m.HospitalDirectory })),
);
const SupportDesk = lazy(() =>
  import('../support/SupportDesk').then((m) => ({ default: m.SupportDesk })),
);

// One date-and-time format, in Lao on a Lao page (L1, 12 Dec test).
const when = (iso: string) => dateTime(iso);

const kindLabel = (kind: AdminExceptionKind) =>
  t(
    {
      payment_failed: 'Payment attempt failed',
      payment_expired: 'Payment QR expired',
      partner_unavailable: 'Insurer did not answer (simulated)',
      stuck: 'No progress for 48 hours',
    }[kind],
  );
const roleLabel = (role: string) =>
  t({ admin: 'Admin', staff: 'Staff', finance: 'Finance' }[role] ?? role);

type Props = {
  me: Me;
  route: string;
  lao: boolean;
  onToggleLanguage: () => void;
  busy: boolean;
  error: ApiError | null;
  clearError: () => void;
  actors: Actor[];
  onSwitchAccount: (id: string) => void;
  onSignOut: () => void;
};

export function AdminConsole(props: Props) {
  const { me, route, lao } = props;
  const isAdmin = me.role === 'admin',
    readsAudit = me.role === 'admin' || me.role === 'staff',
    desk = readsAudit && isEnabled(me, sosDeskFlag),
    support = readsAudit && isEnabled(me, 'support.desk');
  const nav = [
    { id: 'overview', name: t('Exception queue'), icon: AlertTriangle },
    ...(desk ? [{ id: 'sos', name: t('SOS desk'), icon: Siren }] : []),
    ...(support ? [{ id: 'support', name: t('Support desk'), icon: LifeBuoy }] : []),
    ...(isAdmin ? [{ id: 'users', name: t('Users and roles'), icon: UsersRound }] : []),
    ...(readsAudit ? [{ id: 'audit', name: t('Console audit'), icon: History }] : []),
    { id: 'products', name: t('Product versions'), icon: PackageSearch },
    ...(readsAudit ? [{ id: 'hospitals', name: t('Hospital directory'), icon: Hospital }] : []),
    ...(rulesOn(me) ? [{ id: 'rules', name: t('Rules'), icon: Scale }] : []),
    ...(refundsOn(me) ? [{ id: 'refunds', name: t('Refunds'), icon: RotateCcw }] : []),
    ...(financeOn(me) ? [{ id: 'finance', name: t('Finance'), icon: Landmark }] : []),
    ...(settingsOn(me) ? [{ id: 'settings', name: t('Settings'), icon: Settings2 }] : []),
  ];
  let screen: ReactNode;
  if (route.startsWith('case/')) screen = <CaseView me={me} id={route.slice(5)} />;
  else if (desk && (route === 'sos' || route.startsWith('sos/')))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <SosDesk me={me} route={route} />
      </Suspense>
    );
  else if (support && (route === 'support' || route.startsWith('support/')))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <SupportDesk me={me} route={route} />
      </Suspense>
    );
  else if (route === 'users' && isAdmin) screen = <Users me={me} />;
  else if (route === 'audit' && readsAudit)
    screen = (
      <section className="panel">
        <AuditTrail
          caseId="console"
          endpoint="/admin/audit"
          filters={false}
          me={me}
          title={t('Role changes and data reveals')}
        />
      </section>
    );
  else if (route === 'products') screen = <Products />;
  else if (route === 'hospitals' && readsAudit)
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <HospitalDirectory me={me} />
      </Suspense>
    );
  else if (route === 'rules' && rulesOn(me))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <RulesScreen me={me} />
      </Suspense>
    );
  else if (route === 'settings' && settingsOn(me))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <SettingsScreen me={me} rulesOn={rulesOn(me)} />
      </Suspense>
    );
  else if (route === 'refunds' && refundsOn(me))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <RefundMoney me={me} />
      </Suspense>
    );
  else if (financeOn(me) && (route === 'finance' || route.startsWith('finance/')))
    screen = (
      <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <FinanceScreens me={me} route={route} />
      </Suspense>
    );
  // Audit G7: the landing page shows the money as well as the exception counts. Finance gets
  // the full overview (period and insurer lines); admin a compact one linking to it.
  else
    screen = (
      <>
        <Exceptions me={me} />
        {(isAdmin || me.role === 'finance') && financeOn(me) && (
          <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
            <MoneyOverview me={me} compact={me.role !== 'finance'} />
          </Suspense>
        )}
      </>
    );
  return (
    <div className="shell admin-console" lang={lao ? 'lo' : 'en'} data-portal="admin">
      <a className="skip-link" href="#main-content">
        {t('Skip to content')}
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">{t('ETRAVEL OPERATIONS')}</div>
        <nav aria-label={t('Console navigation')}>
          {nav.map((n) => {
            const active =
              route === n.id ||
              (n.id === 'sos' && route.startsWith('sos/')) ||
              (n.id === 'finance' && route.startsWith('finance/')) ||
              (n.id === 'support' && route.startsWith('support/')) ||
              (n.id === 'overview' &&
                (route.startsWith('case/') ||
                  (!route.startsWith('sos/') &&
                    !route.startsWith('support/') &&
                    !(financeOn(me) && route.startsWith('finance/')) &&
                    !nav.some((x) => x.id === route))));
            return (
              <a
                key={n.id}
                href={'#' + n.id}
                className={active ? 'active' : ''}
                aria-current={active ? 'page' : undefined}
              >
                <n.icon size={20} />
                <span>{n.name}</span>
              </a>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile">
            <span className="avatar">{me.name[0]}</span>
            <div>
              <strong>{me.name.split(' · ')[0]}</strong>
              <small>
                {me.memberships.find((m) => m.id === me.tenantId)?.name} · {roleLabel(me.role)}
              </small>
            </div>
          </div>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div>
            <strong>{t('Admin console')}</strong>
          </div>
          <div className="top-actions">
            <button
              className="icon-button"
              aria-label={t('Sign out')}
              disabled={props.busy}
              onClick={props.onSignOut}
            >
              <LogOut size={18} />
            </button>
            <button
              className="language-button"
              aria-label={`Switch language: ${lao ? 'English' : 'ພາສາລາວ'}`}
              aria-pressed={lao}
              title="Lao wording is a draft pending review by a Lao speaker"
              onClick={props.onToggleLanguage}
            >
              <Globe2 size={16} />
              <span lang={lao ? 'en' : 'lo'}>{lao ? 'English' : 'ພາສາລາວ'}</span>
            </button>
            {props.actors.length > 0 && (
              <select
                className="account-switch"
                aria-label={t('Switch demonstration account')}
                value={me.userId}
                disabled={props.busy}
                onChange={(e) => props.onSwitchAccount(e.target.value)}
              >
                {props.actors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </header>
        <div className="demo-strip">
          <span className="demo-dot" />
          <strong>{t('Demonstration workspace')}</strong>
          <span>
            {t('Synthetic data only · No real coverage, official approvals, or payments')}
          </span>
        </div>
        <main id="main-content" tabIndex={-1}>
          <ErrorBox error={props.error} clear={props.clearError} />
          {screen}
        </main>
      </div>
    </div>
  );
}

/** Loads `path` for the signed-in actor; reload() fetches again. */
function useApi<T>(me: Me, path: string) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError(null);
    api<T>(path, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [path, me.userId, me.tenantId, revision]);
  return { data, setData, error, setError, reload: () => setRevision((n) => n + 1) };
}

function Exceptions({ me }: { me: Me }) {
  const { data, error, setError } = useApi<AdminExceptionQueue>(me, '/admin/exceptions');
  const count = (kinds: AdminExceptionKind[]) =>
    String(data?.items.filter((i) => kinds.includes(i.kind)).length ?? '–');
  const now = new Date().toISOString();
  return (
    <>
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Exception queue')}
        subtitle={t(
          'Cases that need a look, derived from synthetic payment, insurer and case data. Nothing here is a live alert.',
        )}
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      <div className="admin-kpis">
        <KpiTile
          label={t('Payment problems')}
          value={count(['payment_failed', 'payment_expired'])}
          sourceTime={now}
        />
        <KpiTile
          label={t('Insurer did not answer')}
          value={count(['partner_unavailable'])}
          sourceTime={now}
        />
        <KpiTile label={t('No progress')} value={count(['stuck'])} sourceTime={now} />
      </div>
      <section className="panel admin-table-panel" aria-labelledby="exceptions-heading">
        <h2 id="exceptions-heading">{t('Open exceptions')}</h2>
        {!data && !error && <p role="status">{t('Loading…')}</p>}
        {data && data.items.length === 0 && <p>{t('No exceptions right now.')}</p>}
        {data && data.items.length > 0 && (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Exceptions table')}
          >
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Exception')}</th>
                  <th scope="col">{t('Case')}</th>
                  <th scope="col">{t('Workspace')}</th>
                  <th scope="col">{t('Since')}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item: AdminException) => (
                  <tr key={`${item.kind}:${item.caseId}:${item.since}`}>
                    <td>
                      <Badge value={item.detail} /> {kindLabel(item.kind)}
                    </td>
                    <td>
                      <a href={`#case/${item.caseId}`}>{item.reference}</a>{' '}
                      <span className="muted">
                        · {item.caseKind === 'group' ? t('Group tour') : t('Individual')}
                      </span>
                    </td>
                    <td>{item.tenantName}</td>
                    <td>
                      <time dateTime={item.since}>{when(item.since)}</time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function CaseView({ me, id }: { me: Me; id: string }) {
  const { data, setData, error, setError, reload } = useApi<AdminCase>(me, `/admin/cases/${id}`);
  const [reason, setReason] = useState(''),
    [working, setWorking] = useState(false);
  const reasonId = useId(),
    hintId = useId();
  // The server re-masks at expiry; reload then so the screen never shows stale data.
  useEffect(() => {
    if (!data?.revealedUntil) return;
    const wait = Math.max(0, Date.parse(data.revealedUntil) - Date.now()) + 500;
    const timer = window.setTimeout(reload, Math.min(wait, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [data?.revealedUntil]);
  async function post(path: string, body: unknown) {
    setWorking(true);
    try {
      setData(await api<AdminCase>(path, me, 'POST', body));
      setReason('');
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setWorking(false);
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void post(`/admin/cases/${id}/reveals`, { reason });
  };
  return (
    <>
      <p>
        <a href="#overview">← {t('Back to exception queue')}</a>
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <PageHeading
            eyebrow={data.tenantName}
            title={data.reference}
            subtitle={t(
              'Synthetic demonstration case. Statuses are not payment, approval or cover.',
            )}
          />
          <section className="panel">
            <h2>{t('Case summary')}</h2>
            <dl className="admin-facts">
              <div>
                <dt>{t('Type')}</dt>
                <dd>{data.kind === 'group' ? t('Group tour') : t('Individual')}</dd>
              </div>
              <div>
                <dt>{t('Case status')}</dt>
                <dd>
                  <Badge value={data.status} />
                </dd>
              </div>
              <div>
                <dt>{t('Trip')}</dt>
                <dd>
                  {data.destination || t('Destination not set')} · {data.startDate} – {data.endDate}
                </dd>
              </div>
              <div>
                <dt>{t('Payment')}</dt>
                <dd>{data.paymentStatus ? <Badge value={data.paymentStatus} /> : t('None')}</dd>
              </div>
              <div>
                <dt>{t('Latest payment attempt')}</dt>
                <dd>{data.attemptStatus ? <Badge value={data.attemptStatus} /> : t('None')}</dd>
              </div>
              <div>
                <dt>{t('Insurer response')}</dt>
                <dd>{data.bindStatus ? <Badge value={data.bindStatus} /> : t('None')}</dd>
              </div>
              <div>
                <dt>{t('Last change')}</dt>
                <dd>
                  <time dateTime={data.updatedAt}>{when(data.updatedAt)}</time>
                </dd>
              </div>
            </dl>
          </section>
          <section className="panel" aria-labelledby="travellers-heading">
            <div className="section-title">
              <h2 id="travellers-heading">{t('Travellers')}</h2>
              {data.revealedUntil ? (
                <span className="badge pending">
                  <span />
                  {t('Shown until')}{' '}
                  {new Date(data.revealedUntil).toLocaleTimeString('en-GB', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Asia/Vientiane',
                  })}
                </span>
              ) : (
                <span className="badge neutral">
                  <span />
                  {t('Masked')}
                </span>
              )}
            </div>
            <div
              className="table-scroll"
              tabIndex={0}
              role="region"
              aria-label={t('Traveller table')}
            >
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">{t('Name')}</th>
                    <th scope="col">{t('Nationality')}</th>
                    <th scope="col">{t('Date of birth')}</th>
                    <th scope="col">{t('Document number')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.travellers.map((traveller, index) => (
                    <tr key={index}>
                      <td>{traveller.name}</td>
                      <td>{traveller.nationality}</td>
                      <td>{traveller.birthDate}</td>
                      <td>{traveller.documentNumber}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.revealedUntil ? (
              <button
                type="button"
                className="button secondary"
                disabled={working}
                onClick={() => void post(`/admin/cases/${id}/reveals/end`, {})}
              >
                {t('Hide again now')}
              </button>
            ) : data.canReveal ? (
              <form className="admin-reveal" onSubmit={submit}>
                <label className="field" htmlFor={reasonId}>
                  <span>{t('Reason for revealing personal data')}</span>
                  <textarea
                    id={reasonId}
                    aria-describedby={hintId}
                    value={reason}
                    required
                    minLength={10}
                    maxLength={500}
                    rows={2}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <p id={hintId} className="fineprint">
                  {t(
                    'Names, birth dates and document numbers show for {minutes} minutes to you only. The reason is recorded in the audit trail.',
                  ).replace('{minutes}', String(revealMinutes))}
                </p>
                <button className="button primary" disabled={working || reason.trim().length < 10}>
                  <ShieldCheck size={18} /> {t('Reveal with reason')}
                </button>
              </form>
            ) : (
              <p className="fineprint">{t('Your role sees masked personal data only.')}</p>
            )}
          </section>
          {(me.role === 'admin' || me.role === 'staff') && (
            <section className="panel">
              <AuditTrail caseId={id} endpoint={`/admin/cases/${id}/audit`} me={me} />
            </section>
          )}
        </>
      )}
    </>
  );
}

/** What a REMOVE request leaves the admin with (ADR-091). */
function removalLabel(to: 'staff' | 'finance' | 'revoked' | null) {
  return to === 'revoked'
    ? t('Remove admin and revoke access')
    : to === 'finance'
      ? t('Remove admin, keep as finance')
      : t('Remove admin, keep as staff');
}

function Users({ me }: { me: Me }) {
  const { data, error, setError, reload } = useApi<AdminUsers>(me, '/admin/users');
  const [name, setName] = useState(''),
    [role, setRole] = useState<AssignableRole>('staff'),
    [working, setWorking] = useState(false),
    [requesting, setRequesting] = useState<AdminMember | null>(null),
    [requestReason, setRequestReason] = useState(''),
    [removeTo, setRemoveTo] = useState<'staff' | 'finance' | 'revoked'>('staff'),
    [notice, setNotice] = useState('');
  async function run(method: string, path: string, body: unknown, done: string) {
    setWorking(true);
    setNotice('');
    try {
      await api(path, me, method, body);
      setNotice(done);
      reload();
      return true;
    } catch (e) {
      setError(e as ApiError);
      return false;
    } finally {
      setWorking(false);
    }
  }
  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (await run('POST', '/admin/users', { name, role }, t('Invitation recorded.'))) setName('');
  };
  const askForAdmin = async (event: FormEvent) => {
    event.preventDefault();
    if (!requesting) return;
    const removal = requesting.role === 'admin';
    if (
      await run(
        'POST',
        `/admin/users/${requesting.userId}/admin-requests`,
        removal ? { reason: requestReason, removeTo } : { reason: requestReason },
        removal
          ? t('Removal request sent for a second admin to decide.')
          : t('Admin request sent for a second admin to decide.'),
      )
    ) {
      setRequesting(null);
      setRequestReason('');
    }
  };
  const pending = data?.requests.filter((r) => r.status === 'PENDING') ?? [];
  return (
    <>
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Users and roles')}
        subtitle={t(
          'Members of this operations workspace. Making someone an admin, or removing an admin, needs a second admin to approve.',
        )}
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      {pending.length > 0 && (
        <section className="panel" aria-labelledby="requests-heading">
          <h2 id="requests-heading">{t('Admin requests awaiting a second admin')}</h2>
          <ul className="admin-requests">
            {pending.map((r) => {
              const own = r.requestedBy === me.userId;
              const removal = r.action === 'REMOVE';
              const mine = removal && r.targetUserId === me.userId;
              return (
                <li key={r.id}>
                  <p>
                    <strong>{r.targetName}</strong> ·{' '}
                    {removal ? removalLabel(r.removeTo) : t('Make admin')} · {t('requested by')}{' '}
                    {r.requestedByName} · <time dateTime={r.createdAt}>{when(r.createdAt)}</time>
                  </p>
                  <p className="muted">{r.reason}</p>
                  {own ? (
                    <p className="fineprint">
                      {t('You asked for this. Another admin must decide.')}
                    </p>
                  ) : (
                    <div className="admin-actions">
                      <button
                        className="button primary"
                        disabled={working}
                        onClick={() =>
                          void run(
                            'POST',
                            `/admin/admin-requests/${r.id}/decision`,
                            { approve: true },
                            removal ? t('Admin removal approved.') : t('Admin role approved.'),
                          )
                        }
                      >
                        {mine
                          ? t('Agree to step down')
                          : removal
                            ? `${t('Approve removal for')} ${r.targetName}`
                            : `${t('Approve admin role for')} ${r.targetName}`}
                      </button>
                      <button
                        className="button secondary"
                        disabled={working}
                        onClick={() =>
                          void run(
                            'POST',
                            `/admin/admin-requests/${r.id}/decision`,
                            { approve: false },
                            t('Admin request rejected.'),
                          )
                        }
                      >
                        {t('Reject')}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <PendingAccess me={me} onGranted={reload} />
      <section className="panel admin-table-panel" aria-labelledby="members-heading">
        <h2 id="members-heading">{t('Members')}</h2>
        {!data && !error && <p role="status">{t('Loading…')}</p>}
        {data && (
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Members table')}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Name')}</th>
                  <th scope="col">{t('Role')}</th>
                  <th scope="col">{t('Jurisdiction')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {data.members.map((m) => {
                  const self = m.userId === me.userId;
                  return (
                    <tr key={m.userId}>
                      <td>{m.name}</td>
                      <td>
                        {m.active && !self && m.role !== 'admin' ? (
                          <select
                            aria-label={`${t('Role for')} ${m.name}`}
                            value={m.role}
                            disabled={working}
                            onChange={(e) =>
                              void run(
                                'PUT',
                                `/admin/users/${m.userId}/role`,
                                { role: e.target.value },
                                t('Role changed.'),
                              )
                            }
                          >
                            {assignableRoles.map((r) => (
                              <option key={r} value={r}>
                                {roleLabel(r)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          roleLabel(m.role)
                        )}
                      </td>
                      <td>
                        {m.jurisdictions.length
                          ? m.jurisdictions.map((j) => j.label).join(', ')
                          : t('All of eTravel (no area)')}
                      </td>
                      <td>
                        {!m.active
                          ? t('Revoked')
                          : m.invited
                            ? t('Invited · sign-in not linked')
                            : t('Active')}
                      </td>
                      <td>
                        {self ? (
                          <span className="muted">{t('You')}</span>
                        ) : (
                          m.active && (
                            <div className="admin-actions">
                              {m.role !== 'admin' && (
                                <button
                                  className="button secondary"
                                  disabled={working}
                                  onClick={() => setRequesting(m)}
                                  aria-label={`${t('Request admin role for')} ${m.name}`}
                                >
                                  {t('Request admin')}
                                </button>
                              )}
                              {m.role === 'admin' ? (
                                <button
                                  className="button secondary"
                                  disabled={working}
                                  onClick={() => setRequesting(m)}
                                  aria-label={`${t('Request removal of admin role for')} ${m.name}`}
                                >
                                  {t('Request removal')}
                                </button>
                              ) : (
                                <button
                                  className="button secondary"
                                  disabled={working}
                                  onClick={() =>
                                    void run(
                                      'POST',
                                      `/admin/users/${m.userId}/revoke`,
                                      {},
                                      t('Access revoked.'),
                                    )
                                  }
                                  aria-label={`${t('Revoke access for')} ${m.name}`}
                                >
                                  {t('Revoke')}
                                </button>
                              )}
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {requesting && (
        <section className="panel" aria-labelledby="request-heading">
          <h2 id="request-heading">
            {requesting.role === 'admin'
              ? t('Request removal of admin role for')
              : t('Request admin role for')}{' '}
            {requesting.name}
          </h2>
          <form className="admin-form" onSubmit={(e) => void askForAdmin(e)}>
            {requesting.role === 'admin' && (
              <label className="field">
                <span>{t('Afterwards')}</span>
                <select
                  value={removeTo}
                  onChange={(e) => setRemoveTo(e.target.value as typeof removeTo)}
                >
                  {(['staff', 'finance', 'revoked'] as const).map((v) => (
                    <option key={v} value={v}>
                      {removalLabel(v)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span>{t('Reason')}</span>
              <textarea
                value={requestReason}
                required
                minLength={10}
                maxLength={500}
                rows={2}
                onChange={(e) => setRequestReason(e.target.value)}
              />
            </label>
            <div className="admin-actions">
              <button
                className="button primary"
                disabled={working || requestReason.trim().length < 10}
              >
                {t('Send for approval')}
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => setRequesting(null)}
              >
                {t('Cancel')}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel" aria-labelledby="invite-heading">
        <h2 id="invite-heading">{t('Invite a member')}</h2>
        <p className="fineprint">
          {t(
            'Demonstration only: no message is sent and the account cannot sign in until an identity is linked.',
          )}
        </p>
        <form className="admin-form" onSubmit={(e) => void invite(e)}>
          <label className="field">
            <span>{t('Name')}</span>
            <input
              value={name}
              required
              minLength={2}
              maxLength={160}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('Role')}</span>
            <select value={role} onChange={(e) => setRole(e.target.value as AssignableRole)}>
              {assignableRoles.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
          </label>
          <button className="button primary" disabled={working || name.trim().length < 2}>
            {t('Invite')}
          </button>
        </form>
      </section>
    </>
  );
}

/**
 * People who signed in through the sign-in broker but have no workspace yet (ADR-051). An
 * admin grants staff or finance here; admin itself still goes through a second admin.
 */
function PendingAccess({ me, onGranted }: { me: Me; onGranted: () => void }) {
  const { data, error, setError, reload } = useApi<AdminPendingAccessList>(
    me,
    '/admin/pending-access',
  );
  const [roles, setRoles] = useState<Record<string, AssignableRole>>({}),
    [working, setWorking] = useState(false),
    [notice, setNotice] = useState('');
  async function grant(userId: string, name: string) {
    setWorking(true);
    setNotice('');
    try {
      const result = await api<AdminGrantResult>(
        `/admin/pending-access/${userId}/grant`,
        me,
        'POST',
        { role: roles[userId] ?? 'staff' },
      );
      setNotice(
        (result.status === 'ALREADY_GRANTED'
          ? t('{name} already had this access.')
          : t('Access granted to {name}.')
        ).replace('{name}', name),
      );
      reload();
      onGranted();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setWorking(false);
    }
  }
  return (
    <section className="panel admin-table-panel" aria-labelledby="pending-access-heading">
      <h2 id="pending-access-heading">{t('Pending access')}</h2>
      <p className="fineprint">
        {t(
          'People who signed in through the sign-in service but have no workspace yet. Grant staff or finance; admin needs a second admin.',
        )}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && !data.signInConfigured && (
        <p className="muted">{t('Sign-in service is not configured here.')}</p>
      )}
      {data && data.signInConfigured && data.items.length === 0 && (
        <p className="muted">{t('Nobody is waiting for access.')}</p>
      )}
      {data && data.items.length > 0 && (
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label={t('Pending access table')}
        >
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Name')}</th>
                <th scope="col">{t('First sign-in')}</th>
                <th scope="col">{t('Last sign-in')}</th>
                <th scope="col">{t('Role')}</th>
                <th scope="col">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.userId}>
                  <td>{p.name}</td>
                  <td>
                    {p.firstSignInAt ? (
                      <time dateTime={p.firstSignInAt}>{when(p.firstSignInAt)}</time>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    {p.lastSignInAt ? (
                      <time dateTime={p.lastSignInAt}>{when(p.lastSignInAt)}</time>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <select
                      aria-label={`${t('Role for')} ${p.name}`}
                      value={roles[p.userId] ?? 'staff'}
                      disabled={working}
                      onChange={(e) =>
                        setRoles((r) => ({ ...r, [p.userId]: e.target.value as AssignableRole }))
                      }
                    >
                      {assignableRoles.map((r) => (
                        <option key={r} value={r}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button primary"
                      disabled={working}
                      onClick={() => void grant(p.userId, p.name)}
                      aria-label={`${t('Grant access to')} ${p.name}`}
                    >
                      {t('Grant')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Products() {
  return (
    <>
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Product versions')}
        subtitle={t(
          'Package and rate versions in this build. Proposed and unapproved: not insurer terms.',
        )}
      />
      <section className="panel admin-table-panel" aria-labelledby="products-heading">
        <h2 id="products-heading">{t('Packages')}</h2>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Packages table')}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Package')}</th>
                <th scope="col">{t('Terms version')}</th>
                <th scope="col">{t('Rate bands')}</th>
                <th scope="col">{t('Status')}</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td>
                    {t(p.name)} <span className="muted">({p.id})</span>
                  </td>
                  <td>{p.termsVersion}</td>
                  <td>
                    {p.bands.length} · {p.bands[0].minDays}–{p.bands[p.bands.length - 1].maxDays}{' '}
                    {t('days')}
                  </td>
                  <td>{t('Proposed · demonstration')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
