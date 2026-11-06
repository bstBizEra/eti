import { useEffect, useState, useRef } from 'react';
import {
  ShieldCheck,
  LayoutDashboard,
  BriefcaseBusiness,
  ListChecks,
  Plus,
  ArrowUpRight,
  UsersRound,
  ChevronRight,
  LogOut,
  Globe2,
  Compass,
  Headphones,
  LockKeyhole,
  RotateCcw,
  ClipboardPlus,
  Siren,
  Hospital,
  Settings,
} from 'lucide-react';
import type { CaseDetail, CaseSummary, InsurerTask } from '../shared/contracts';
import { api, ApiError, type Me, type Actor, type ReviewPage, type CasePage } from './lib';
import { Brand, ErrorBox, PageHeading } from './components';
import { Overview, ApplicationList } from './Overview';
import { NewApplication, ApplicationDetail, TourDetail } from './Applications';
import { ReviewWorkspace } from './Reviews';
import { ProfileEditor } from './Profile';
import { Verification } from './Verification';
import { InsurerWorkspace } from './Insurer';
function useRoute() {
  const [route, setRoute] = useState(location.hash.slice(1) || 'overview');
  useEffect(() => {
    const change = () => setRoute(location.hash.slice(1) || 'overview');
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return route;
}
export function App() {
  const route = useRoute(),
    [me, setMe] = useState<Me | null>(null),
    [actors, setActors] = useState<Actor[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<ApiError | null>(null),
    [busy, setBusy] = useState(false),
    [cases, setCases] = useState<CaseSummary[]>([]),
    [casePageState, setCasePage] = useState<(CasePage & { key: string }) | null>(null),
    [tourPageState, setTourPage] = useState<(CasePage & { key: string }) | null>(null),
    [tourSearchInput, setTourSearchInput] = useState(''),
    [tourSearch, setTourSearch] = useState(''),
    [tourOffset, setTourOffset] = useState(0),
    [searchInput, setSearchInput] = useState(''),
    [search, setSearch] = useState(''),
    [kindFilter, setKindFilter] = useState('all'),
    [stateFilter, setStateFilter] = useState('all'),
    [offset, setOffset] = useState(0),
    [detail, setDetail] = useState<CaseDetail | null>(null),
    [reviewStatus, setReviewStatus] = useState<ReviewPage['status']>('all'),
    [reviewPurpose, setReviewPurpose] = useState<ReviewPage['purpose']>('all'),
    [reviewAge, setReviewAge] = useState<ReviewPage['age']>('all'),
    [reviewReference, setReviewReference] = useState(''),
    [reviewHistory, setReviewHistory] = useState<(string | null)[]>([null]),
    [reviewPage, setReviewPage] = useState<(ReviewPage & { key: string }) | null>(null),
    [insurerQueue, setInsurerQueue] = useState<{
      key: string;
      tasks: InsurerTask[];
      failed?: boolean;
    } | null>(null),
    [revision, setRevision] = useState(0),
    [lao, setLao] = useState(false),
    [registrationCsrf, setRegistrationCsrf] = useState<string | null>(null),
    [reentryCsrf, setReentryCsrf] = useState<string | null>(null),
    [reentry, setReentry] = useState({ handle: '', password: '' }),
    [registration, setRegistration] = useState({
      handle: '',
      name: '',
      password: '',
      kind: 'individual' as 'individual' | 'agency',
      agencyName: '',
    });
  const workspaceKey = me ? `${me.userId}:${me.tenantId}:${me.role}` : '';
  const casePage = casePageState?.key === workspaceKey ? casePageState : null;
  const tourPage = tourPageState?.key === workspaceKey ? tourPageState : null;
  useEffect(() => {
    const abort = new AbortController();
    api<Me>('/me', null, 'GET', undefined, abort.signal)
      .then(setMe)
      .catch((e) => {
        if (e instanceof ApiError && e.status !== 401) setError(e);
      })
      .finally(() => setLoading(false));
    api<Actor[]>('/auth/actors', null, 'GET', undefined, abort.signal)
      .then(setActors)
      .catch(() => {});
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (!me) return;
    const abort = new AbortController();
    let active = true;
    setDetail(null);
    const queueKey = `${me.userId}:${me.tenantId}:${me.role}`;
    const run = async () => {
      try {
        if (me.role === 'insurer') {
          const result = await api<InsurerTask[]>(
            '/insurer/tasks',
            me,
            'GET',
            undefined,
            abort.signal,
          );
          if (active) setInsurerQueue({ key: queueKey, tasks: result });
        } else if (me.role === 'tourism' || me.role === 'security') {
          const cursor = reviewHistory[reviewHistory.length - 1];
          const query = new URLSearchParams({
            status: reviewStatus,
            purpose: reviewPurpose,
            age: reviewAge,
          });
          if (reviewReference) query.set('reference', reviewReference);
          if (cursor) query.set('cursor', cursor);
          const result = await api<ReviewPage>(
            `/reviews/page?${query}`,
            me,
            'GET',
            undefined,
            abort.signal,
          );
          if (active) setReviewPage({ ...result, key: queueKey });
        } else {
          const result = await api<CaseSummary[]>('/cases', me, 'GET', undefined, abort.signal);
          if (active) setCases(result);
          if (route.startsWith('case/') || route.startsWith('tour/')) {
            const c = await api<CaseDetail>(
              '/cases/' + route.slice(5),
              me,
              'GET',
              undefined,
              abort.signal,
            );
            if (active) setDetail(c);
          }
        }
      } catch (e) {
        if (active) {
          if (me.role === 'insurer') setInsurerQueue({ key: queueKey, tasks: [], failed: true });
          setError(e as ApiError);
        }
      }
    };
    void run();
    return () => {
      active = false;
      abort.abort();
    };
  }, [me, route, revision, reviewStatus, reviewPurpose, reviewAge, reviewReference, reviewHistory]);
  useEffect(() => {
    if (!me || me.role === 'insurer' || route !== 'applications') return;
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
  const actionLock = useRef(false);
  async function act(fn: () => Promise<unknown>, refresh = true) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (refresh) setRevision((n) => n + 1);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  async function login(id: string) {
    await act(async () => {
      const verificationRoute = location.hash.startsWith('#verify/');
      await api('/auth/dev', null, 'POST', { userId: id });
      const user = await api<Me>('/me', null);
      setCases([]);
      setCasePage(null);
      setTourPage(null);
      setReviewPage(null);
      setReviewStatus('all');
      setReviewPurpose('all');
      setReviewAge('all');
      setReviewReference('');
      setReviewHistory([null]);
      setDetail(null);
      setInsurerQueue(null);
      setMe(user);
      if (!verificationRoute) location.hash = 'overview';
    });
  }
  async function register() {
    if (!registrationCsrf) return;
    await act(async () => {
      await api('/auth/register', { csrf: registrationCsrf, tenantId: '' }, 'POST', {
        handle: registration.handle,
        name: registration.name,
        password: registration.password,
        kind: registration.kind,
        ...(registration.kind === 'agency' ? { agencyName: registration.agencyName } : {}),
      });
      const user = await api<Me>('/me', null);
      setMe(user);
      setRegistrationCsrf(null);
      setRegistration({ ...registration, password: '' });
      location.hash = 'overview';
    });
  }
  async function reopenLocalAccount() {
    if (!reentryCsrf) return;
    await act(async () => {
      await api('/auth/reenter', { csrf: reentryCsrf, tenantId: '' }, 'POST', reentry);
      const user = await api<Me>('/me', null);
      setMe(user);
      setReentry({ handle: '', password: '' });
      setReentryCsrf(null);
      location.hash = 'overview';
    });
  }
  async function logout() {
    await act(async () => {
      let credentials: Pick<Me, 'csrf' | 'tenantId'> | null = null;
      try {
        const { csrf } = await api<{ csrf: string }>('/auth/session', null);
        credentials = { csrf, tenantId: me?.tenantId ?? '' };
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
      }
      await api('/auth/session', credentials, 'DELETE');
      setCases([]);
      setCasePage(null);
      setTourPage(null);
      setReviewPage(null);
      setReviewStatus('all');
      setReviewPurpose('all');
      setReviewAge('all');
      setReviewReference('');
      setReviewHistory([null]);
      setDetail(null);
      setInsurerQueue(null);
      setMe(null);
    });
  }
  const reviewer = me?.role === 'tourism' || me?.role === 'security';
  const insurer = me?.role === 'insurer';
  if (loading)
    return (
      <div className="initial-loading" role="status">
        Opening your travel workspace…
      </div>
    );
  if (!me)
    return (
      <div className="welcome">
        <div className="welcome-top">
          <Brand />
          <span className="eyebrow">TRAVEL WITH CLARITY</span>
        </div>
        <main className="welcome-grid">
          <section>
            <span className="eyebrow">A BETTER WAY TO BEGIN</span>
            <h1>
              Your journey.
              <br />
              Everything in view.
            </h1>
            <p>
              Plan your trip, bring your group together, and follow every step of your insurance
              application in one place.
            </p>
            <div className="welcome-points">
              <span>
                <ShieldCheck /> Clear application status
              </span>
              <span>
                <UsersRound /> Individual & group travel
              </span>
              <span>
                <Globe2 /> Made for journeys across Laos
              </span>
            </div>
          </section>
          <section className="sign-in-card">
            <span className="small-icon">
              <Compass />
            </span>
            <h2>
              {registrationCsrf
                ? 'Create local account'
                : reentryCsrf
                  ? 'Return to local account'
                  : 'Welcome to eTravel'}
            </h2>
            <p>
              {registrationCsrf
                ? 'Create a synthetic individual or agency workspace.'
                : reentryCsrf
                  ? 'Use the handle and password you saved when registering.'
                  : 'Sign in to your travel workspace.'}
            </p>
            <ErrorBox error={error} clear={() => setError(null)} />
            {error?.status === 403 && (
              <button className="button secondary" onClick={() => void logout()}>
                Sign out
              </button>
            )}
            {actors.length ? (
              <>
                <div className="notice">
                  <strong>Local demonstration</strong>
                  <span>
                    Use synthetic data only. No payments, official approvals, or insurance coverage
                    are created.
                  </span>
                </div>
                {!registrationCsrf && !reentryCsrf && (
                  <label className="field">
                    <span>Choose a demonstration account</span>
                    <select
                      aria-label="Demonstration account"
                      defaultValue=""
                      onChange={(e) => void login(e.target.value)}
                      disabled={busy}
                    >
                      <option value="" disabled>
                        Select a workspace
                      </option>
                      {actors.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {registrationCsrf ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void register();
                    }}
                  >
                    <label className="field">
                      <span>Local account handle</span>
                      <input
                        required
                        autoComplete="username"
                        pattern="[a-z][a-z0-9_-]{2,39}"
                        maxLength={40}
                        value={registration.handle}
                        onChange={(event) =>
                          setRegistration({ ...registration, handle: event.target.value })
                        }
                      />
                      <small>
                        3–40 characters; start with a lowercase letter, then use letters, numbers, _
                        or -.
                      </small>
                    </label>
                    <label className="field">
                      <span>Your name</span>
                      <input
                        required
                        minLength={2}
                        maxLength={160}
                        value={registration.name}
                        onChange={(event) =>
                          setRegistration({ ...registration, name: event.target.value })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Create local password</span>
                      <input
                        required
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={128}
                        value={registration.password}
                        onChange={(event) =>
                          setRegistration({ ...registration, password: event.target.value })
                        }
                      />
                      <small>
                        At least 12 characters. This disposable demo has no password recovery.
                      </small>
                    </label>
                    <label className="field">
                      <span>Workspace type</span>
                      <select
                        value={registration.kind}
                        onChange={(event) =>
                          setRegistration({
                            ...registration,
                            kind: event.target.value as 'individual' | 'agency',
                          })
                        }
                      >
                        <option value="individual">Individual traveller</option>
                        <option value="agency">Travel agency</option>
                      </select>
                    </label>
                    {registration.kind === 'agency' && (
                      <label className="field">
                        <span>Agency name</span>
                        <input
                          required
                          minLength={2}
                          maxLength={160}
                          value={registration.agencyName}
                          onChange={(event) =>
                            setRegistration({ ...registration, agencyName: event.target.value })
                          }
                        />
                      </label>
                    )}
                    <p className="muted">
                      Local exercise only. No identity or licence is verified. Save this handle and
                      password to return after sign-out or session expiry.
                    </p>
                    <button className="button primary full" disabled={busy}>
                      Create demonstration workspace
                    </button>
                    <button
                      className="button secondary full"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setRegistrationCsrf(null);
                        setRegistration({ ...registration, password: '' });
                      }}
                    >
                      Back to demonstration accounts
                    </button>
                  </form>
                ) : reentryCsrf ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void reopenLocalAccount();
                    }}
                  >
                    <label className="field">
                      <span>Local account handle</span>
                      <input
                        required
                        autoComplete="username"
                        value={reentry.handle}
                        onChange={(event) => setReentry({ ...reentry, handle: event.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Local password</span>
                      <input
                        required
                        type="password"
                        autoComplete="current-password"
                        value={reentry.password}
                        onChange={(event) =>
                          setReentry({ ...reentry, password: event.target.value })
                        }
                      />
                    </label>
                    <button className="button primary full" disabled={busy}>
                      Open local workspace
                    </button>
                    <button
                      className="button secondary full"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setReentryCsrf(null);
                        setReentry({ ...reentry, password: '' });
                      }}
                    >
                      Back to demonstration accounts
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      className="button secondary full"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          setReentryCsrf(null);
                          setRegistrationCsrf(
                            (await api<{ csrf: string }>('/auth/register', null)).csrf,
                          );
                        }, false)
                      }
                    >
                      Create local account
                    </button>
                    <button
                      className="button secondary full"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          setRegistrationCsrf(null);
                          setReentryCsrf((await api<{ csrf: string }>('/auth/reenter', null)).csrf);
                        }, false)
                      }
                    >
                      Return to local account
                    </button>
                  </>
                )}
              </>
            ) : (
              <a className="button primary full" href="/api/v1/auth/login">
                Continue with secure sign-in <ArrowUpRight size={18} />
              </a>
            )}
            <p className="fineprint">
              <LockKeyhole size={14} /> Your account permissions control access to each workspace.
            </p>
          </section>
        </main>
        <footer className="welcome-footer">
          eTravel Insurance <span>Thoughtful travel starts with clear information.</span>
        </footer>
      </div>
    );
  const groupOperator = me.role === 'preparer' || me.role === 'submitter';
  const servicePages: Record<string, { title: string; message: string }> = {
    refund: {
      title: 'Refund',
      message:
        'Refund requests are not available here yet. Payment return and insurance cancellation require separate verified decisions.',
    },
    claim: {
      title: 'Claim',
      message:
        'Claims cannot be submitted here yet. If you hold a real policy, follow the verified claims instructions from its insurer.',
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
    ? [{ id: 'overview', name: 'Insurer queue', icon: BriefcaseBusiness }]
    : reviewer
      ? [
          { id: 'overview', name: lao ? 'ພາບລວມ' : 'Overview', icon: LayoutDashboard },
          { id: 'reviews', name: lao ? 'ການທົບທວນ' : 'Review queue', icon: ListChecks },
        ]
      : [
          { id: 'overview', name: lao ? 'ພາບລວມ' : 'Overview', icon: LayoutDashboard },
          {
            id: 'applications',
            name: lao ? 'ໃບສະໝັກ' : 'Insure Application',
            icon: BriefcaseBusiness,
          },
          ...(groupOperator
            ? [{ id: 'tele-tour', name: 'Tele Tour Contract', icon: UsersRound }]
            : []),
          { id: 'refund', name: 'Refund', icon: RotateCcw },
          { id: 'claim', name: 'Claim', icon: ClipboardPlus },
          { id: 'sos', name: 'SOS', icon: Siren },
          { id: 'hospitals', name: 'Hospital Directory', icon: Hospital },
          { id: 'settings', name: 'Settings', icon: Settings },
        ];
  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">YOUR WORKSPACE</div>
        <nav aria-label="Workspace navigation">
          {nav.map((n) => {
            const active =
              route === n.id ||
              (n.id === 'settings' && route === 'profile') ||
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
                <span
                  lang={lao && ['overview', 'applications', 'reviews'].includes(n.id) ? 'lo' : 'en'}
                >
                  {n.name}
                </span>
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
            <strong>A little guidance?</strong>
            <p>
              For emergencies, contact local emergency services. Claims need verified insurer
              details.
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
            <span className="breadcrumb">Workspace</span>
            <ChevronRight size={14} />
            <strong>
              {insurer ? 'Insurer portal' : reviewer ? 'Officer portal' : 'Travel desk'}
            </strong>
          </div>
          <div className="top-actions">
            <button
              className="icon-button"
              aria-label="Sign out"
              disabled={busy}
              onClick={() => void logout()}
            >
              <LogOut size={18} />
            </button>
            <button
              className="language-button"
              aria-label={`${lao ? 'English' : 'ພາສາລາວ'} Toggle Lao navigation preview`}
              aria-pressed={lao}
              title="Lao navigation preview; forms remain in English"
              onClick={() => setLao(!lao)}
            >
              <Globe2 size={16} />
              <span lang={lao ? 'en' : 'lo'}>{lao ? 'English' : 'ພາສາລາວ'}</span>
            </button>
            {me.memberships.length > 1 && (
              <select
                className="account-switch"
                aria-label="Workspace"
                value={me.tenantId}
                disabled={busy}
                onChange={(e) => {
                  const tenantId = e.target.value;
                  void act(async () => {
                    const user = await api<Me>('/me', { ...me, tenantId });
                    setCases([]);
                    setCasePage(null);
                    setTourPage(null);
                    setReviewPage(null);
                    setReviewStatus('all');
                    setReviewPurpose('all');
                    setReviewAge('all');
                    setReviewReference('');
                    setReviewHistory([null]);
                    setInsurerQueue(null);
                    setDetail(null);
                    setMe(user);
                    location.hash = 'overview';
                  });
                }}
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
                aria-label="Switch demonstration account"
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
            <strong>Demonstration workspace</strong>
            <span>Synthetic data only · No real coverage, official approvals, or payments</span>
          </div>
        )}
        <main id="main-content" tabIndex={-1}>
          <ErrorBox error={error} clear={() => setError(null)} />
          {insurer ? (
            insurerQueue?.key === `${me.userId}:${me.tenantId}:${me.role}` ? (
              insurerQueue.failed ? (
                <div className="panel" role="status">
                  Insurer queue could not be loaded.
                </div>
              ) : (
                <InsurerWorkspace tasks={insurerQueue.tasks} />
              )
            ) : (
              <div className="panel loading" role="status">
                Loading insurer queue…
              </div>
            )
          ) : route.startsWith('verify/') ? (
            <Verification token={route.slice(7)} me={me} />
          ) : reviewer ? (
            reviewPage?.key === `${me.userId}:${me.tenantId}:${me.role}` &&
            reviewPage.status === reviewStatus &&
            reviewPage.purpose === reviewPurpose &&
            reviewPage.age === reviewAge &&
            reviewPage.reference === reviewReference &&
            reviewPage.cursor === reviewHistory[reviewHistory.length - 1] ? (
              <ReviewWorkspace
                key={`${reviewPage.key}:${reviewStatus}:${reviewPurpose}:${reviewAge}:${reviewReference}:${reviewPage.cursor ?? ''}`}
                page={reviewPage}
                refreshToken={revision}
                pageNumber={reviewHistory.length}
                onStatus={(status, reference, purpose, age) => {
                  setReviewPage(null);
                  setReviewHistory([null]);
                  setReviewStatus(status);
                  setReviewPurpose(purpose);
                  setReviewAge(age);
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
                Loading assigned queue…
              </div>
            )
          ) : route === 'profile' || route === 'settings' ? (
            <ProfileEditor key={me.tenantId} me={me} busy={busy} act={act} />
          ) : route === 'tele-tour' && groupOperator ? (
            <>
              <PageHeading
                eyebrow="GROUP TRAVEL"
                title="Tele Tour Contract"
                subtitle="Open a group case to prepare or review its separate TeleTour submission."
                action={
                  <a className="button primary" href="#new/tour">
                    <Plus size={18} /> New group trip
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
                  Case reference
                  <input
                    placeholder="Search case reference"
                    value={tourSearchInput}
                    onChange={(event) => setTourSearchInput(event.target.value)}
                  />
                </label>
                <button className="button secondary">Search</button>
              </form>
              {tourPage ? (
                <>
                  <p className="list-count">
                    {tourPage.total} matching group trips · showing{' '}
                    {tourPage.items.length ? tourPage.offset + 1 : 0}–
                    {tourPage.offset + tourPage.items.length}
                  </p>
                  {tourPage.total > 0 ? (
                    <ApplicationList cases={tourPage.items} filtered workflow="tour" />
                  ) : (
                    <div className="panel" role="status">
                      {tourSearch
                        ? 'No group trip matches that reference.'
                        : 'No group trips yet. Create a shared trip, then add travellers and a TeleTour plan.'}
                    </div>
                  )}
                  <div className="page-controls">
                    <button
                      className="button secondary"
                      disabled={tourOffset === 0}
                      onClick={() => setTourOffset(Math.max(0, tourOffset - 20))}
                    >
                      Previous
                    </button>
                    <button
                      className="button secondary"
                      disabled={tourPage.nextOffset === null}
                      onClick={() => setTourOffset(tourPage.nextOffset!)}
                    >
                      Next
                    </button>
                  </div>
                </>
              ) : (
                <div className="panel loading" role="status">
                  Loading group trips…
                </div>
              )}
            </>
          ) : servicePage ? (
            <>
              <PageHeading
                eyebrow="TRAVEL SERVICES"
                title={servicePage.title}
                subtitle="Service information only."
              />
              <div className="panel" role="status">
                {servicePage.message}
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
              <ApplicationDetail key={detail.id} detail={detail} me={me} busy={busy} act={act} />
            ) : (
              <div className="panel loading" role="status">
                Loading application…
              </div>
            )
          ) : route.startsWith('tour/') && groupOperator ? (
            detail ? (
              <TourDetail detail={detail} me={me} busy={busy} act={act} />
            ) : (
              <div className="panel loading" role="status">
                Loading TeleTour case…
              </div>
            )
          ) : route === 'applications' ? (
            <>
              <PageHeading
                eyebrow="YOUR TRAVEL DESK"
                title="Insure Application"
                subtitle="One place for every trip, traveller, and next step."
                action={
                  <a className="button primary" href="#new">
                    <Plus size={18} />
                    New application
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
                  Reference{' '}
                  <input
                    value={searchInput}
                    maxLength={80}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search reference"
                  />
                </label>
                <label>
                  Type{' '}
                  <select
                    value={kindFilter}
                    onChange={(event) => {
                      setOffset(0);
                      setKindFilter(event.target.value);
                    }}
                  >
                    <option value="all">All types</option>
                    <option value="individual">Individual</option>
                    <option value="group">Group</option>
                  </select>
                </label>
                <label>
                  Submission{' '}
                  <select
                    value={stateFilter}
                    onChange={(event) => {
                      setOffset(0);
                      setStateFilter(event.target.value);
                    }}
                  >
                    <option value="all">All</option>
                    <option value="draft">Draft</option>
                    <option value="submitted">Submitted</option>
                  </select>
                </label>
                <button className="button secondary">Search</button>
              </form>
              {casePage ? (
                <>
                  <p className="list-count">
                    {casePage.total} matching applications · showing{' '}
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
                      Previous
                    </button>
                    <button
                      className="button secondary"
                      disabled={casePage.nextOffset === null}
                      onClick={() => setOffset(casePage.nextOffset!)}
                    >
                      Next
                    </button>
                  </div>
                </>
              ) : (
                <div className="panel loading" role="status">
                  Loading applications…
                </div>
              )}
            </>
          ) : (
            <Overview me={me} cases={cases} lao={lao} />
          )}
        </main>
        <footer className="app-footer">
          <span>© {new Date().getFullYear()} eTravel Insurance</span>
          <span>
            <LockKeyhole size={13} /> Secure workspace · Status you can follow
          </span>
        </footer>
      </div>
    </div>
  );
}
