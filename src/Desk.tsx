import { lazy, Suspense, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  ShieldCheck,
  LayoutDashboard,
  BriefcaseBusiness,
  ListChecks,
  Plus,
  UsersRound,
  ChevronRight,
  LogOut,
  Globe2,
  Headphones,
  LockKeyhole,
  RotateCcw,
  ClipboardPlus,
  Siren,
  Hospital,
  Settings,
  LifeBuoy,
} from 'lucide-react';
import type { CaseDetail, CaseSummary, InsurerTask } from '../shared/contracts';
import { api, ApiError, type ActionProps, type Actor, type ReviewPage, type CasePage } from './lib';
import { Brand, ErrorBox, PageHeading, LanguageContext } from './components';
import { Overview, ApplicationList } from './Overview';
import { t } from './i18n';
import { portalForRole, workspaceReady } from './portals';
import { isEnabled } from './flags';
import { InboxBell } from './InboxBell';
import { claimsUnavailable, supportOn } from './services';

// The travel desk, agency, officer and insurer workspaces share one shell. It is its own
// bundle, loaded after sign-in, so the first page of the app does not carry it.
const NewApplication = lazy(() =>
  import('./applications/NewApplication').then((m) => ({ default: m.NewApplication })),
);
const ApplicationDetail = lazy(() =>
  import('./applications/ApplicationDetail').then((m) => ({ default: m.ApplicationDetail })),
);
const TourDetail = lazy(() =>
  import('./applications/TourDetail').then((m) => ({ default: m.TourDetail })),
);
const ReviewWorkspace = lazy(() =>
  import('./Reviews').then((m) => ({ default: m.ReviewWorkspace })),
);
const GroupCheckout = lazy(() =>
  import('./groupCheckout/GroupCheckout').then((m) => ({ default: m.GroupCheckout })),
);
const EPolicy = lazy(() => import('./groupCheckout/EPolicy').then((m) => ({ default: m.EPolicy })));
const ProfileEditor = lazy(() => import('./Profile').then((m) => ({ default: m.ProfileEditor })));
const Verification = lazy(() =>
  import('./Verification').then((m) => ({ default: m.Verification })),
);
const InsurerWorkspace = lazy(() =>
  import('./Insurer').then((m) => ({ default: m.InsurerWorkspace })),
);
const InsurerGopQueue = lazy(() =>
  import('./insurer/GopQueue').then((m) => ({ default: m.InsurerGopQueue })),
);
const InsurerDesk = lazy(() => import('./Insurer').then((m) => ({ default: m.InsurerDesk })));
const AgencyHome = lazy(() => import('./Agency').then((m) => ({ default: m.AgencyHome })));
const AgencyCase = lazy(() => import('./Agency').then((m) => ({ default: m.AgencyCase })));
const SupportTickets = lazy(() =>
  import('./support/Tickets').then((m) => ({ default: m.SupportTickets })),
);

export type InsurerQueue = { key: string; tasks: InsurerTask[]; failed?: boolean };

export function Desk({
  me,
  busy,
  act,
  route,
  lao,
  setLao,
  revision,
  cases,
  detail,
  actors,
  error,
  setError,
  login,
  logout,
  switchWorkspace,
  insurerQueue,
  reviewStatus,
  setReviewStatus,
  reviewReference,
  setReviewReference,
  reviewHistory,
  setReviewHistory,
  reviewPage,
  setReviewPage,
}: ActionProps & {
  route: string;
  lao: boolean;
  setLao: (lao: boolean) => void;
  revision: number;
  cases: CaseSummary[];
  detail: CaseDetail | null;
  actors: Actor[];
  error: ApiError | null;
  setError: (error: ApiError | null) => void;
  login: (id: string) => Promise<void>;
  logout: () => Promise<void>;
  switchWorkspace: (tenantId: string) => void;
  insurerQueue: InsurerQueue | null;
  reviewStatus: ReviewPage['status'];
  setReviewStatus: (status: ReviewPage['status']) => void;
  reviewReference: string;
  setReviewReference: (reference: string) => void;
  reviewHistory: (string | null)[];
  setReviewHistory: Dispatch<SetStateAction<(string | null)[]>>;
  reviewPage: (ReviewPage & { key: string }) | null;
  setReviewPage: (page: null) => void;
}) {
  const [casePageState, setCasePage] = useState<(CasePage & { key: string }) | null>(null),
    [tourPageState, setTourPage] = useState<(CasePage & { key: string }) | null>(null),
    [tourSearchInput, setTourSearchInput] = useState(''),
    [tourSearch, setTourSearch] = useState(''),
    [tourOffset, setTourOffset] = useState(0),
    [searchInput, setSearchInput] = useState(''),
    [search, setSearch] = useState(''),
    [kindFilter, setKindFilter] = useState('all'),
    [stateFilter, setStateFilter] = useState('all'),
    [offset, setOffset] = useState(0);
  const workspaceKey = `${me.userId}:${me.tenantId}:${me.role}`;
  const casePage = casePageState?.key === workspaceKey ? casePageState : null;
  const tourPage = tourPageState?.key === workspaceKey ? tourPageState : null;
  useEffect(() => {
    if (!me || !workspaceReady(me.role) || me.role === 'insurer' || route !== 'applications')
      return;
    const abort = new AbortController();
    const query = new URLSearchParams({
      q: search,
      kind: kindFilter,
      state: stateFilter,
      offset: String(offset),
    });
    setCasePage(null);
    api<CasePage>('/cases/page?' + query, me, 'GET', undefined, abort.signal)
      .then((result) => setCasePage({ ...result, key: workspaceKey }))
      .catch((error) => {
        if (!abort.signal.aborted) setError(error as ApiError);
      });
    return () => abort.abort();
  }, [me, route, revision, search, kindFilter, stateFilter, offset]);
  useEffect(() => {
    if (!me || (me.role !== 'preparer' && me.role !== 'submitter') || route !== 'tele-tour') return;
    const abort = new AbortController();
    const query = new URLSearchParams({
      q: tourSearch,
      kind: 'group',
      state: 'all',
      offset: String(tourOffset),
    });
    setTourPage(null);
    api<CasePage>('/cases/page?' + query, me, 'GET', undefined, abort.signal)
      .then((result) => setTourPage({ ...result, key: workspaceKey }))
      .catch((error) => {
        if (!abort.signal.aborted) setError(error as ApiError);
      });
    return () => abort.abort();
  }, [me, route, revision, tourSearch, tourOffset]);
  const reviewer = me.role === 'tourism' || me.role === 'security';
  const insurer = me.role === 'insurer';
  const groupOperator = me.role === 'preparer' || me.role === 'submitter';
  const agencyWorkspace = groupOperator && isEnabled(me, 'agency.workspace');
  const groupCheckout = groupOperator && isEnabled(me, 'group.checkout');
  const servicePages: Record<string, { title: string; message: string }> = {
    refund: {
      title: 'Refund',
      message:
        'Refund requests are not available here yet. Payment return and insurance cancellation require separate verified decisions.',
    },
    claim: {
      title: 'Claim',
      message: claimsUnavailable,
    },
    sos: {
      title: 'SOS',
      message:
        'This page is not connected to emergency services. For an immediate emergency, contact local emergency services directly.',
    },
    hospitals: {
      title: 'Hospital Directory',
      message:
        'No verified insurer hospital network is connected. Confirm a facility and its coverage directly with your insurer.',
    },
  };
  const servicePage = Object.hasOwn(servicePages, route) ? servicePages[route] : null;
  const nav = insurer
    ? [{ id: 'overview', name: t('Insurer queue'), icon: BriefcaseBusiness }]
    : reviewer
      ? // One review desk: an Overview tab showed the same queue (test finding N6).
        [{ id: 'overview', name: t('Review queue'), icon: ListChecks }]
      : [
          {
            id: 'overview',
            name: agencyWorkspace ? t('Agency home') : t('Overview'),
            icon: LayoutDashboard,
          },
          {
            id: 'applications',
            name: t('Insurance application'),
            icon: BriefcaseBusiness,
          },
          ...(groupCheckout
            ? [{ id: 'group-insurance', name: t('Group tour insurance'), icon: ShieldCheck }]
            : []),
          ...(groupOperator
            ? [{ id: 'tele-tour', name: t('TeleTour contract'), icon: UsersRound }]
            : []),
          { id: 'refund', name: t('Refund'), icon: RotateCcw },
          { id: 'claim', name: t('Claim'), icon: ClipboardPlus },
          ...(groupOperator && supportOn(me)
            ? [{ id: 'support', name: t('Support tickets'), icon: LifeBuoy }]
            : []),
          { id: 'sos', name: 'SOS', icon: Siren },
          { id: 'hospitals', name: t('Hospital Directory'), icon: Hospital },
          { id: 'settings', name: t('Settings'), icon: Settings },
        ];
  return (
    <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
      <div className="shell" lang={lao ? 'lo' : 'en'} data-portal={portalForRole(me.role).id}>
        <a className="skip-link" href="#main-content">
          {t('Skip to content')}
        </a>
        <aside className="sidebar">
          <Brand />
          <div className="workspace-label">{t('YOUR WORKSPACE')}</div>
          <nav aria-label={t('Workspace navigation')}>
            {nav.map((n) => {
              const active =
                route === n.id ||
                (n.id === 'overview' && agencyWorkspace && route.startsWith('agency/')) ||
                (n.id === 'settings' && route === 'profile') ||
                (n.id === 'support' && route.startsWith('support/')) ||
                (n.id === 'group-insurance' &&
                  (route.startsWith('group-insurance/') || route.startsWith('epolicy/'))) ||
                (n.id === 'applications' && (route === 'new' || route.startsWith('case/'))) ||
                (n.id === 'tele-tour' && (route === 'new/tour' || route.startsWith('tour/')));
              return (
                <a
                  key={n.id}
                  href={'#' + n.id}
                  className={active ? 'active' : ''}
                  aria-current={active ? 'page' : undefined}
                  onFocus={(event) =>
                    event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                  }
                >
                  <n.icon size={20} />
                  <span lang={lao ? 'lo' : 'en'}>{n.name}</span>
                  {n.id === 'applications' && (
                    <span className="nav-count">{casePage?.total ?? cases.length}</span>
                  )}
                </a>
              );
            })}
          </nav>
          <div className="sidebar-bottom">
            <div className="support-card">
              <Headphones size={24} />
              <strong>{t('A little guidance?')}</strong>
              <p>
                {t(
                  'For emergencies, contact local emergency services. Claims need verified insurer details.',
                )}
              </p>
            </div>
            <div className="profile">
              <span className="avatar">{me.name[0]}</span>
              <div>
                <strong>{me.name.split(' · ')[0]}</strong>
                <small>{me.memberships.find((m) => m.id === me.tenantId)?.name}</small>
              </div>
            </div>
          </div>
        </aside>
        <div className="main-wrap">
          <header className="topbar">
            <div>
              <span className="breadcrumb">{t('Workspace')}</span>
              <ChevronRight size={14} />
              <strong>
                {insurer ? t('Insurer portal') : reviewer ? t('Officer portal') : t('Travel desk')}
              </strong>
            </div>
            <div className="top-actions">
              {me && <InboxBell me={me} refreshKey={revision} />}
              <button
                className="icon-button"
                aria-label={t('Sign out')}
                disabled={busy}
                onClick={() => void logout()}
              >
                <LogOut size={18} />
              </button>
              <button
                className="language-button"
                aria-label={`Switch language: ${lao ? 'English' : 'ພາສາລາວ'}`}
                aria-pressed={lao}
                title="Lao wording is a draft pending review by a Lao speaker"
                onClick={() => setLao(!lao)}
              >
                <Globe2 size={16} />
                <span lang={lao ? 'en' : 'lo'}>{lao ? 'English' : 'ພາສາລາວ'}</span>
              </button>
              {me.memberships.length > 1 && (
                <select
                  className="account-switch"
                  aria-label={t('Workspace')}
                  value={me.tenantId}
                  disabled={busy}
                  onChange={(e) => switchWorkspace(e.target.value)}
                >
                  {me.memberships.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.role}
                    </option>
                  ))}
                </select>
              )}
              {actors.length > 0 && (
                <select
                  className="account-switch"
                  aria-label={t('Switch demonstration account')}
                  value={me.userId}
                  disabled={busy}
                  onChange={(e) => void login(e.target.value)}
                >
                  {actors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </header>
          {me.mode === 'demonstration' && (
            <div className="demo-strip">
              <span className="demo-dot" />
              <strong>{t('Demonstration workspace')}</strong>
              <span>
                {t('Synthetic data only · No real coverage, official approvals, or payments')}
              </span>
            </div>
          )}
          <main id="main-content" tabIndex={-1}>
            <ErrorBox error={error} clear={() => setError(null)} />
            <Suspense
              fallback={
                <div className="panel loading" role="status">
                  {t('Loading…')}
                </div>
              }
            >
              {insurer &&
              (isEnabled(me, 'insurer.workspace') ||
                isEnabled(me, 'claims') ||
                isEnabled(me, 'refund.cancel') ||
                isEnabled(me, 'gop') ||
                supportOn(me)) ? (
                <InsurerDesk me={me} />
              ) : insurer ? (
                insurerQueue?.key === `${me.userId}:${me.tenantId}:${me.role}` ? (
                  insurerQueue.failed ? (
                    <div className="panel" role="status">
                      {t('Insurer queue could not be loaded.')}
                    </div>
                  ) : (
                    <>
                      <InsurerWorkspace tasks={insurerQueue.tasks} />
                      {isEnabled(me, 'gop') && <InsurerGopQueue me={me} />}
                    </>
                  )
                ) : (
                  <div className="panel loading" role="status">
                    {t('Loading insurer queue…')}
                  </div>
                )
              ) : route.startsWith('verify/') ? (
                <Verification token={route.slice(7)} me={me} />
              ) : groupOperator &&
                supportOn(me) &&
                (route === 'support' || route.startsWith('support/')) ? (
                <SupportTickets key={me.tenantId} me={me} route={route} variant="agency" />
              ) : (groupCheckout || me.role === 'customer') &&
                /^epolicy\/[0-9a-f-]{36}(\/\d{1,4})?$/.test(route) ? (
                <EPolicy
                  key={route}
                  me={me}
                  caseId={route.split('/')[1]}
                  index={route.split('/')[2] === undefined ? null : Number(route.split('/')[2])}
                />
              ) : groupCheckout &&
                (route === 'group-insurance' || route.startsWith('group-insurance/')) ? (
                <GroupCheckout
                  key={route.split('/')[1] ? 'saved' : 'new'}
                  me={me}
                  busy={busy}
                  act={act}
                  caseId={route.split('/')[1] || undefined}
                />
              ) : agencyWorkspace && route === 'overview' ? (
                <AgencyHome key={`${me.userId}:${me.tenantId}`} me={me} />
              ) : agencyWorkspace && route.startsWith('agency/') ? (
                <AgencyCase key={route} me={me} caseId={route.slice(7)} />
              ) : reviewer ? (
                reviewPage?.key === `${me.userId}:${me.tenantId}:${me.role}` &&
                reviewPage.status === reviewStatus &&
                reviewPage.reference === reviewReference &&
                reviewPage.cursor === reviewHistory[reviewHistory.length - 1] ? (
                  <ReviewWorkspace
                    key={`${reviewPage.key}:${reviewStatus}:${reviewReference}:${reviewPage.cursor ?? ''}`}
                    page={reviewPage}
                    pageNumber={reviewHistory.length}
                    onStatus={(status, reference) => {
                      setReviewPage(null);
                      setReviewHistory([null]);
                      setReviewStatus(status);
                      setReviewReference(reference);
                    }}
                    onReference={(reference) => {
                      setReviewPage(null);
                      setReviewHistory([null]);
                      setReviewReference(reference);
                    }}
                    onPage={(cursor) =>
                      setReviewHistory((history) =>
                        cursor ? [...history, cursor] : history.slice(0, -1),
                      )
                    }
                    me={me}
                    busy={busy}
                    act={act}
                  />
                ) : (
                  <div className="panel loading" role="status">
                    {t('Loading assigned queue…')}
                  </div>
                )
              ) : route === 'profile' || route === 'settings' ? (
                <ProfileEditor key={me.tenantId} me={me} busy={busy} act={act} />
              ) : route === 'tele-tour' && groupOperator ? (
                <>
                  <PageHeading
                    eyebrow={t('GROUP TRAVEL')}
                    title={t('TeleTour contract')}
                    subtitle={t(
                      'Open a group case to prepare or review its separate TeleTour submission.',
                    )}
                    action={
                      <a className="button primary" href="#new/tour">
                        <Plus size={18} /> {t('New group trip')}
                      </a>
                    }
                  />
                  <form
                    className="panel list-filters"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setTourOffset(0);
                      setTourSearch(tourSearchInput.trim());
                    }}
                  >
                    <label>
                      {t('Case reference')}
                      <input
                        placeholder={t('Search case reference')}
                        value={tourSearchInput}
                        onChange={(event) => setTourSearchInput(event.target.value)}
                      />
                    </label>
                    <button className="button secondary">{t('Search')}</button>
                  </form>
                  {tourPage ? (
                    <>
                      <p className="list-count">
                        {tourPage.total} {t('matching group trips · showing')}{' '}
                        {tourPage.items.length ? tourPage.offset + 1 : 0}–
                        {tourPage.offset + tourPage.items.length}
                      </p>
                      {tourPage.total > 0 ? (
                        <ApplicationList cases={tourPage.items} filtered workflow="tour" />
                      ) : (
                        <div className="panel" role="status">
                          {tourSearch
                            ? t('No group trip matches that reference.')
                            : t(
                                'No group trips yet. Create a shared trip, then add travellers and a TeleTour plan.',
                              )}
                        </div>
                      )}
                      <div className="page-controls">
                        <button
                          className="button secondary"
                          disabled={tourOffset === 0}
                          onClick={() => setTourOffset(Math.max(0, tourOffset - 20))}
                        >
                          {t('Previous')}
                        </button>
                        <button
                          className="button secondary"
                          disabled={tourPage.nextOffset === null}
                          onClick={() => setTourOffset(tourPage.nextOffset!)}
                        >
                          {t('Next')}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="panel loading" role="status">
                      {t('Loading group trips…')}
                    </div>
                  )}
                </>
              ) : servicePage ? (
                <>
                  <PageHeading
                    eyebrow={t('TRAVEL SERVICES')}
                    title={t(servicePage.title)}
                    subtitle={t('Service information only.')}
                  />
                  <div className="panel" role="status">
                    {t(servicePage.message)}
                  </div>
                </>
              ) : route === 'new' || (route === 'new/tour' && groupOperator) ? (
                <NewApplication
                  me={me}
                  busy={busy}
                  act={act}
                  next={route === 'new/tour' ? 'tour' : 'insurance'}
                />
              ) : route.startsWith('case/') ? (
                detail ? (
                  <ApplicationDetail
                    key={detail.id}
                    detail={detail}
                    me={me}
                    busy={busy}
                    act={act}
                  />
                ) : (
                  <div className="panel loading" role="status">
                    {t('Loading application…')}
                  </div>
                )
              ) : route.startsWith('tour/') && groupOperator ? (
                detail ? (
                  <TourDetail
                    detail={detail}
                    me={me}
                    busy={busy}
                    act={act}
                    view={route.split('/')[2]}
                  />
                ) : (
                  <div className="panel loading" role="status">
                    {t('Loading TeleTour case…')}
                  </div>
                )
              ) : route === 'applications' ? (
                <>
                  <PageHeading
                    eyebrow={t('YOUR TRAVEL DESK')}
                    title={t('Insurance application')}
                    subtitle={t('One place for every trip, traveller, and next step.')}
                    action={
                      <a className="button primary" href="#new">
                        <Plus size={18} />
                        {t('New application')}
                      </a>
                    }
                  />
                  <form
                    className="panel list-filters"
                    role="search"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setOffset(0);
                      setSearch(searchInput);
                    }}
                  >
                    <label>
                      {t('Reference')}{' '}
                      <input
                        value={searchInput}
                        maxLength={80}
                        onChange={(event) => setSearchInput(event.target.value)}
                        placeholder={t('Search reference')}
                      />
                    </label>
                    <label>
                      {t('Type')}{' '}
                      <select
                        value={kindFilter}
                        onChange={(event) => {
                          setOffset(0);
                          setKindFilter(event.target.value);
                        }}
                      >
                        <option value="all">{t('All types')}</option>
                        <option value="individual">{t('Individual')}</option>
                        <option value="group">{t('Group')}</option>
                      </select>
                    </label>
                    <label>
                      {t('Submission')}{' '}
                      <select
                        value={stateFilter}
                        onChange={(event) => {
                          setOffset(0);
                          setStateFilter(event.target.value);
                        }}
                      >
                        <option value="all">{t('All')}</option>
                        <option value="draft">{t('Draft')}</option>
                        <option value="submitted">{t('Submitted')}</option>
                      </select>
                    </label>
                    <button className="button secondary">{t('Search')}</button>
                  </form>
                  {casePage ? (
                    <>
                      <p className="list-count">
                        {casePage.total} {t('matching applications · showing')}{' '}
                        {casePage.items.length ? casePage.offset + 1 : 0}–
                        {casePage.offset + casePage.items.length}
                      </p>
                      <ApplicationList
                        cases={casePage.items}
                        filtered={Boolean(search || kindFilter !== 'all' || stateFilter !== 'all')}
                      />
                      <div className="page-controls">
                        <button
                          className="button secondary"
                          disabled={offset === 0}
                          onClick={() => setOffset(Math.max(0, offset - 20))}
                        >
                          {t('Previous')}
                        </button>
                        <button
                          className="button secondary"
                          disabled={casePage.nextOffset === null}
                          onClick={() => setOffset(casePage.nextOffset!)}
                        >
                          {t('Next')}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="panel loading" role="status">
                      {t('Loading applications…')}
                    </div>
                  )}
                </>
              ) : (
                <Overview me={me} cases={cases} lao={lao} />
              )}
            </Suspense>
          </main>
          <footer className="app-footer">
            <span>© {new Date().getFullYear()} eTravel Insurance</span>
            <span>
              <LockKeyhole size={13} /> {t('Secure workspace · Status you can follow')}
            </span>
          </footer>
        </div>
      </div>
    </LanguageContext.Provider>
  );
}
