import { lazy, Suspense, useEffect, useState, useRef } from 'react';
import {
  ShieldCheck,
  ArrowUpRight,
  UsersRound,
  Globe2,
  Compass,
  LockKeyhole,
  CircleHelp,
  LifeBuoy,
  ChevronDown,
} from 'lucide-react';
import type { CaseDetail, CaseSummary, InsurerTask, WalletPayload } from '../shared/contracts';
import { api, ApiError, type Me, type Actor, type ReviewPage } from './lib';
import { Brand, ErrorBox, LanguageContext } from './components';
import { laoReady, loadLao, setLang, t } from './i18n';
import { enterPortal, leavePortal, portalForRole, workspaceReady } from './portals';
import { isEnabled } from './flags';
import { adminConsoleFlag, consoleRoles, type ConsoleRole } from '../shared/admin';
import { clearAllMedicalIds } from './traveller/sosDevice';
import {
  buildWalletSnapshot,
  clearWalletSnapshots,
  forgetOtherWallets,
  isNetworkFailure,
  readLastWalletSnapshot,
  readWalletSnapshot,
  saveWalletSnapshot,
  type WalletSnapshot,
} from './traveller/walletSnapshot';
import { configureTracking, eventForRoute, track, viewportClass } from './pilot';
import { tabForRoute } from './traveller/tripPhase';
import {
  clearBorderData,
  forgetOtherBorderData,
  readLastBorderSnapshot,
  type BorderSnapshot,
} from './border/borderStore';

import { claimsUnavailable, supportOn } from './services';

// Each portal's screens load as their own bundle, so a role downloads only what it uses.
const NewApplication = lazy(() =>
  import('./applications/NewApplication').then((m) => ({ default: m.NewApplication })),
);
const ApplicationDetail = lazy(() =>
  import('./applications/ApplicationDetail').then((m) => ({ default: m.ApplicationDetail })),
);
const ProfileEditor = lazy(() => import('./Profile').then((m) => ({ default: m.ProfileEditor })));
const EPolicy = lazy(() => import('./groupCheckout/EPolicy').then((m) => ({ default: m.EPolicy })));
const Verification = lazy(() =>
  import('./Verification').then((m) => ({ default: m.Verification })),
);
// The phone-first traveller app (ADR-024) is its own bundle, loaded only when its flag is on.
const traveller = () => import('./traveller/TravellerApp');
// `/app` is the traveller app's own address (ADR-024): fetch its bundle alongside
// `/me` instead of after it, so the first paint does not wait for two round trips in a row
// (Lighthouse LCP budget). Only code is fetched; nothing renders until `/me` allows it.
if (typeof location !== 'undefined' && location.pathname === '/app')
  void traveller().catch(() => {});
const TravellerShell = lazy(() => traveller().then((m) => ({ default: m.TravellerShell })));
const TravellerHome = lazy(() => traveller().then((m) => ({ default: m.TravellerHome })));
const TravellerTrips = lazy(() => traveller().then((m) => ({ default: m.TravellerTrips })));
const TravellerNotice = lazy(() => traveller().then((m) => ({ default: m.TravellerNotice })));
// One-time-code sign-in (ADR-025) loads only when the server offers it.
const OtpSignIn = lazy(() => import('./OtpSignIn').then((m) => ({ default: m.OtpSignIn })));
const RegistrationInactive = lazy(() =>
  import('./OtpSignIn').then((m) => ({ default: m.RegistrationInactive })),
);
// Traveller broker sign-in (ADR-054): provider buttons and the consent screen, own chunk.
const SocialProviders = lazy(() =>
  import('./SocialSignIn').then((m) => ({ default: m.SocialProviders })),
);
const TravellerConsent = lazy(() =>
  import('./SocialSignIn').then((m) => ({ default: m.TravellerConsent })),
);
// My people (ADR-026): saved insured candidates and claim links, inside the traveller app.
const people = () => import('./traveller/People');
const PeopleScreen = lazy(() => people().then((m) => ({ default: m.PeopleScreen })));
const ClaimPolicy = lazy(() => people().then((m) => ({ default: m.ClaimPolicy })));
const TravellerSos = lazy(() =>
  import('./traveller/Sos').then((m) => ({ default: m.TravellerSos })),
);
const Hospitals = lazy(() =>
  import('./traveller/Hospitals').then((m) => ({ default: m.Hospitals })),
);
// Offline policy wallet (ADR-028); prefetched while online so it also opens offline.
// Claims (ADR-041): its own lazy chunk, shown only while `claims` is on.
const TravellerClaims = lazy(() =>
  import('./traveller/Claims').then((m) => ({ default: m.TravellerClaims })),
);
const walletModule = () => import('./traveller/Wallet');
const TravellerWallet = lazy(() => walletModule().then((m) => ({ default: m.TravellerWallet })));
const OfflineWallet = lazy(() => walletModule().then((m) => ({ default: m.OfflineWallet })));
// Help centre and contact form (ADR-031), inside the traveller bundle's chunk graph.
const help = () => import('./traveller/Help');
const HelpCentre = lazy(() => help().then((m) => ({ default: m.HelpCentre })));
// Refund and cancel (ADR-040): its own lazy chunk, only while `refund.cancel` is on.
const RefundRequest = lazy(() =>
  import('./refund/RefundRequest').then((m) => ({ default: m.RefundRequest })),
);
const ContactForm = lazy(() => help().then((m) => ({ default: m.ContactForm })));
// Support tickets (ADR-045): their own lazy chunk, only while `support.desk` is on.
const SupportTickets = lazy(() =>
  import('./support/Tickets').then((m) => ({ default: m.SupportTickets })),
);
const OfflineMessage = lazy(() =>
  import('./traveller/StateMessage').then((m) => ({ default: m.OfflineMessage })),
);
// Hospital/clinic portal v1 (ADR-038): its own chunk, only for hospital staff with the flag.
const HospitalPortal = lazy(() =>
  import('./hospital/HospitalPortal').then((m) => ({ default: m.HospitalPortal })),
);
// Government oversight dashboard (ADR-058), behind `gov.dashboard`. Counts only.
const GovDashboard = lazy(() =>
  import('./gov/GovDashboard').then((m) => ({ default: m.GovDashboard })),
);
// Border officer phone app (ADR-037), behind `portal.border`.
const BorderApp = lazy(() => import('./border/BorderApp').then((m) => ({ default: m.BorderApp })));
// Signed-out QR verify page with masked data (ADR-031).
const PublicVerification = lazy(() =>
  import('./PublicVerification').then((m) => ({ default: m.PublicVerification })),
);

/** Runs `task` in the background: after `delayMs`, once the main thread is idle.
 *  Returns a cancel function. */
function inBackground(task: () => void, delayMs: number): () => void {
  let idle: number | undefined;
  const timer = window.setTimeout(() => {
    idle =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(task, { timeout: 2000 })
        : window.setTimeout(task, 0);
  }, delayMs);
  return () => {
    window.clearTimeout(timer);
    if (idle === undefined) return;
    if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
    else window.clearTimeout(idle);
  };
}
// Admin console for eTravel staff (ADR-033), behind `admin.console`; its own chunk.
const AdminConsole = lazy(() =>
  import('./admin/AdminConsole').then((m) => ({ default: m.AdminConsole })),
);
// The travel desk, agency, officer and insurer workspaces, after sign-in only.
const Desk = lazy(() => import('./Desk').then((m) => ({ default: m.Desk })));
const PlannedPortal = lazy(() =>
  import('./PlannedPortal').then((m) => ({ default: m.PlannedPortal })),
);
function useRoute() {
  const [route, setRoute] = useState(location.hash.slice(1) || 'overview');
  useEffect(() => {
    const change = () => setRoute(location.hash.slice(1) || 'overview');
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return route;
}
/** One traveller's ePolicy document of an individual trip: `epolicy/<case>/<traveller index>`. */
const epolicyRoute = /^epolicy\/[0-9a-f-]{36}\/\d{1,4}$/;

export function App() {
  const route = useRoute(),
    [me, setMe] = useState<Me | null>(null),
    [actors, setActors] = useState<Actor[]>([]),
    [otpOffered, setOtpOffered] = useState(false),
    [moreOptions, setMoreOptions] = useState(false),
    [otpChannels, setOtpChannels] = useState<('email' | 'sms')[]>(['email', 'sms']),
    [otpDefaults, setOtpDefaults] = useState<{
      defaultChannel?: 'email' | 'sms';
      phoneCountryCode?: string;
    }>({}),
    [socialProviders, setSocialProviders] = useState<string[]>([]),
    [socialRefused, setSocialRefused] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<ApiError | null>(null),
    [busy, setBusy] = useState(false),
    [cases, setCases] = useState<CaseSummary[]>([]),
    [detail, setDetail] = useState<CaseDetail | null>(null),
    [reviewStatus, setReviewStatus] = useState<ReviewPage['status']>('all'),
    [reviewReference, setReviewReference] = useState(''),
    [reviewHistory, setReviewHistory] = useState<(string | null)[]>([null]),
    [reviewPage, setReviewPage] = useState<(ReviewPage & { key: string }) | null>(null),
    [insurerQueue, setInsurerQueue] = useState<{
      key: string;
      tasks: InsurerTask[];
      failed?: boolean;
    } | null>(null),
    [revision, setRevision] = useState(0),
    // Offline wallet (ADR-028): a saved copy shown when /me cannot be reached; grants no access.
    [offlineWallet, setOfflineWallet] = useState<WalletSnapshot | null>(null),
    // Offline border list (ADR-037): the saved checkpoint list when /me cannot be reached.
    [offlineBorder, setOfflineBorder] = useState<BorderSnapshot | null>(null),
    [wallet, setWallet] = useState<WalletSnapshot | null>(null),
    [walletOffline, setWalletOffline] = useState(false),
    [publicSignIn, setPublicSignIn] = useState(false),
    [lao, setLao] = useState(() => {
      try {
        return localStorage.getItem('etravel.lang') === 'lo';
      } catch {
        return false;
      }
    });
  // Set before children render so t() and label() use the chosen language this pass.
  setLang(lao ? 'lo' : 'en');
  // The Lao dictionary loads on demand; render again once it has arrived.
  const [, setLaoLoaded] = useState(laoReady);
  useEffect(() => {
    if (lao && !laoReady())
      loadLao().then(
        () => setLaoLoaded(true),
        () => {},
      );
  }, [lao]);
  useEffect(() => {
    try {
      localStorage.setItem('etravel.lang', lao ? 'lo' : 'en');
    } catch {
      // Private windows may block storage; the choice then lasts for this visit.
    }
  }, [lao]);
  // A network failure from another screen does not follow the traveller into the hospital
  // finder, which opens offline from its saved list (ADR-029).
  useEffect(() => {
    if (route === 'hospitals') setError((e) => (e instanceof ApiError ? e : null));
  }, [route]);
  useEffect(() => {
    if (loading) return;
    if (me) enterPortal(me.role);
    else leavePortal();
  }, [loading, me]);
  // Pilot funnel events (ADR-032) come from the traveller shell's route changes, so later
  // Phase 1 screens get them by adding a route. `track` is a no-op unless the actor has
  // `pilot.analytics` on; the server checks the flag again and stores nothing when off.
  const travellerShell = !!me && me.role === 'customer' && isEnabled(me, 'traveller.app');
  useEffect(() => {
    configureTracking(travellerShell ? me : null, {
      lang: lao ? 'lo' : 'en',
      online: navigator.onLine,
      standalone: matchMedia('(display-mode: standalone)').matches,
      viewport: viewportClass(innerWidth),
    });
    // The language toggle must not count as a new app open.
  }, [me, travellerShell]);
  useEffect(() => {
    if (!travellerShell) return;
    const event = eventForRoute(route, navigator.onLine);
    if (event) track(event, { tab: tabForRoute(route), lang: lao ? 'lo' : 'en' });
  }, [travellerShell, route]);
  const errorRef = useRef(error);
  errorRef.current = error;
  useEffect(() => {
    // Back online after a failed fetch: clear the offline state and load again.
    const reconnect = () => {
      if (errorRef.current && !(errorRef.current instanceof ApiError)) {
        setError(null);
        setRevision((n) => n + 1);
      }
    };
    addEventListener('online', reconnect);
    return () => removeEventListener('online', reconnect);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    api<Me>('/me', null, 'GET', undefined, abort.signal)
      .then(setMe)
      .catch((e) => {
        if (e instanceof ApiError && e.status !== 401) setError(e);
        // The server could not be reached at all: show this device's saved wallet, if any,
        // in offline mode. No session or API access comes with it (ADR-028).
        else if (!abort.signal.aborted && isNetworkFailure(e)) {
          setOfflineWallet(readLastWalletSnapshot());
          setOfflineBorder(readLastBorderSnapshot());
        }
      })
      .finally(() => setLoading(false));
    return () => abort.abort();
  }, []);
  const travellerApp = me?.role === 'customer' && isEnabled(me, 'traveller.app');
  // Sign-in options and the officer account switcher. A signed-in traveller uses neither,
  // so the traveller app's first paint does not wait behind them (Lighthouse LCP budget).
  const [devLoginOffered, setDevLoginOffered] = useState(false);
  // Only ask for demo accounts when demo sign-in is on (retest R6).
  const needsActors = !loading && !travellerApp && (me ? me.devLogin === true : devLoginOffered);
  const needsMethods = !loading && !me;
  useEffect(() => {
    if (!needsActors) return;
    const abort = new AbortController();
    api<Actor[]>('/auth/actors', null, 'GET', undefined, abort.signal)
      .then(setActors)
      .catch(() => {});
    return () => abort.abort();
  }, [needsActors]);
  useEffect(() => {
    if (!needsMethods) return;
    const abort = new AbortController();
    // `traveller.signin` (ADR-025) and `traveller.signin.<provider>` (ADR-054) global
    // defaults: read before any session exists.
    api<{
      otp: boolean;
      providers?: string[];
      channels?: string[];
      defaultChannel?: string;
      phoneCountryCode?: string;
      devLogin?: boolean;
    }>('/auth/methods', null, 'GET', undefined, abort.signal)
      .then((methods) => {
        setOtpOffered(methods.otp === true);
        setDevLoginOffered(methods.devLogin === true);
        if (Array.isArray(methods.channels) && methods.channels.length)
          setOtpChannels(
            methods.channels.filter((c): c is 'email' | 'sms' => c === 'email' || c === 'sms'),
          );
        setOtpDefaults({
          defaultChannel:
            methods.defaultChannel === 'sms' || methods.defaultChannel === 'email'
              ? methods.defaultChannel
              : undefined,
          phoneCountryCode:
            typeof methods.phoneCountryCode === 'string' ? methods.phoneCountryCode : undefined,
        });
        setSocialProviders(Array.isArray(methods.providers) ? methods.providers : []);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [needsMethods]);
  useEffect(() => {
    // Traveller broker sign-in (ADR-054) ends the broker session and lands on APP_ORIGIN/; a
    // one-use cookie says whether the consent screen or a refusal notice comes next.
    // A link round trip (ADR-055) lands the same way; Account shows its one-use result.
    if (/(?:^|;\s*)etravel_link_result=/.test(document.cookie)) location.hash = 'settings';
    const next = /(?:^|;\s*)etravel_traveller_next=(consent|refused)(?:;|$)/.exec(document.cookie);
    if (!next) return;
    document.cookie = 'etravel_traveller_next=; Max-Age=0; Path=/; SameSite=Lax';
    if (next[1] === 'consent') location.hash = 'traveller-consent';
    else setSocialRefused(true);
  }, []);
  // Opening the wallet refreshes it (and its offline copy) while online.
  const walletRoute = route === 'wallet' || route.startsWith('wallet/');
  useEffect(() => {
    // One account's wallet per device: signing in as anyone else removes the others.
    if (me) forgetOtherWallets(me.userId);
    // One officer's border list and queue per device (ADR-037).
    if (me) forgetOtherBorderData(me.role === 'border' ? me.userId : undefined);
    if (me) setOfflineBorder(null);
    if (me) setOfflineWallet(null);
    setWallet(me ? readWalletSnapshot(me.userId) : null);
    setWalletOffline(false);
  }, [me]);
  useEffect(() => {
    if (!me || !travellerApp) return;
    const abort = new AbortController();
    const refresh = () => {
      void walletModule();
      api<WalletPayload>('/wallet', me, 'GET', undefined, abort.signal)
        .then((payload) => {
          const snapshot = buildWalletSnapshot(me, payload);
          saveWalletSnapshot(snapshot);
          setWallet(snapshot);
          setWalletOffline(false);
        })
        .catch((e) => {
          if (abort.signal.aborted) return;
          if (isNetworkFailure(e)) setWalletOffline(true);
          else setError(e as ApiError);
        });
    };
    if (walletRoute) {
      refresh();
      return () => abort.abort();
    }
    // Elsewhere the offline copy refreshes in the background a moment after the screen
    // has rendered, so it does not compete with the first paint (Lighthouse LCP budget).
    const cancel = inBackground(refresh, 1500);
    return () => {
      cancel();
      abort.abort();
    };
  }, [me, travellerApp, revision, walletRoute]);
  useEffect(() => {
    if (!me || !workspaceReady(me.role)) return;
    const abort = new AbortController();
    let active = true;
    setDetail(null);
    const queueKey = `${me.userId}:${me.tenantId}:${me.role}`;
    const run = async () => {
      try {
        if (me.role === 'insurer') {
          // The work queue loads its own data (ADR-034).
          if (isEnabled(me, 'insurer.workspace')) return;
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
          const query = new URLSearchParams({ status: reviewStatus });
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
              '/cases/' + route.slice(5).split('/')[0],
              me,
              'GET',
              undefined,
              abort.signal,
            );
            if (active) setDetail(c);
          }
        }
      } catch (e) {
        // The hospital finder opens offline from its saved list (ADR-029), so a failed trip
        // refresh there is not an error worth interrupting it for.
        const offlineFinder = route === 'hospitals' && !(e instanceof ApiError);
        if (active && !offlineFinder) {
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
  }, [me, route, revision, reviewStatus, reviewReference, reviewHistory]);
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
      await api('/auth/dev', null, 'POST', { userId: id });
      await enterSession();
    });
  }
  /** After any sign-in: load the actor, clear the previous workspace and go home. */
  async function enterSession() {
    // A shared verify or claim link survives signing in.
    const verificationRoute =
      location.hash.startsWith('#verify/') || location.hash.startsWith('#claim-policy/');
    const user = await api<Me>('/me', null);
    setCases([]);
    setReviewPage(null);
    setReviewStatus('all');
    setReviewReference('');
    setReviewHistory([null]);
    setDetail(null);
    setInsurerQueue(null);
    setMe(user);
    if (!verificationRoute) location.hash = 'overview';
  }
  function switchWorkspace(tenantId: string) {
    void act(async () => {
      const user = await api<Me>('/me', { ...me!, tenantId });
      setCases([]);
      setReviewPage(null);
      setReviewStatus('all');
      setReviewReference('');
      setReviewHistory([null]);
      setInsurerQueue(null);
      setDetail(null);
      setMe(user);
      location.hash = 'overview';
    });
  }
  async function logout() {
    // Signing out leaves no wallet on this device, even if the server cannot be reached.
    clearWalletSnapshots();
    setWallet(null);
    // Signing out leaves no border list or queued action on the device (ADR-037).
    clearBorderData();
    setOfflineBorder(null);
    // Claim drafts kept on this phone (ADR-041) leave with the session.
    void import('./traveller/claimDrafts').then((m) => m.clearClaimDrafts()).catch(() => undefined);
    await act(async () => {
      let credentials: Pick<Me, 'csrf' | 'tenantId'> | null = null;
      try {
        const { csrf } = await api<{ csrf: string }>('/auth/session', null);
        credentials = { csrf, tenantId: me?.tenantId ?? '' };
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
      }
      const { brokerLogout } = await api<{ brokerLogout?: string }>(
        '/auth/session',
        credentials,
        'DELETE',
      );
      if (brokerLogout) window.location.assign(brokerLogout);
      // SOS medical IDs live only on this device; signing out removes them (ADR-030).
      clearAllMedicalIds();
      setCases([]);
      setReviewPage(null);
      setReviewStatus('all');
      setReviewReference('');
      setReviewHistory([null]);
      setDetail(null);
      setInsurerQueue(null);
      setMe(null);
    });
  }
  if (loading)
    return (
      <div className="initial-loading" role="status">
        {t('Opening your travel workspace…')}
      </div>
    );
  if (!me && offlineBorder?.list)
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <BorderApp
            me={null}
            initial={offlineBorder}
            lao={lao}
            onToggleLanguage={() => setLao(!lao)}
            onSignOut={() => {
              clearBorderData();
              setOfflineBorder(null);
            }}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  if (!me && offlineWallet)
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <OfflineWallet
            snapshot={offlineWallet}
            lao={lao}
            onToggleLanguage={() => setLao(!lao)}
            onForget={() => {
              clearWalletSnapshots();
              setOfflineWallet(null);
            }}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  if (!me && route.startsWith('verify/') && !publicSignIn)
    return (
      <Suspense
        fallback={
          <div className="initial-loading" role="status">
            {t('Checking this reference…')}
          </div>
        }
      >
        <PublicVerification
          token={route.slice(7)}
          lao={lao}
          onToggleLanguage={() => setLao(!lao)}
          onSignIn={() => setPublicSignIn(true)}
        />
      </Suspense>
    );
  if (!me)
    return (
      <div className="welcome">
        <WelcomeMotion />
        <div className="welcome-top">
          <Brand />
          <span className="eyebrow">{t('TRAVEL WITH CLARITY')}</span>
        </div>
        <main className="welcome-grid">
          <section>
            <span className="eyebrow">{t('A BETTER WAY TO BEGIN')}</span>
            <h1>
              {t('Your journey.')}
              <br />
              {t('Everything in view.')}
            </h1>
            <p>
              {t(
                'Plan your trip, bring your group together, and follow every step of your insurance application in one place.',
              )}
            </p>
            <div className="welcome-points">
              <span>
                <ShieldCheck /> {t('Clear application status')}
              </span>
              <span>
                <UsersRound /> {t('Individual & group travel')}
              </span>
              <span>
                <Globe2 /> {t('Made for journeys across Laos')}
              </span>
            </div>
          </section>
          <section className="sign-in-card">
            <div className="sign-in-card-top">
              <span className="small-icon">
                <Compass />
              </span>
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
            </div>
            {route === 'traveller-consent' ? (
              <Suspense
                fallback={
                  <p role="status" className="otp-loading">
                    {t('Loading…')}
                  </p>
                }
              >
                <TravellerConsent
                  onSignedIn={enterSession}
                  onLeave={() => {
                    location.hash = '';
                  }}
                />
              </Suspense>
            ) : (
              <>
                <h2>{t('Welcome to eTravel')}</h2>
                <p>{t('Sign in to your travel workspace.')}</p>
                {/* Same text whether or not sign-up is open: the sign-up section below says
                    which, and fixed text keeps the card from jumping when methods load. */}
                <p className="sign-in-help">{t('Have an eTravel account? Use secure sign-in.')}</p>
                <ErrorBox error={error} clear={() => setError(null)} />
                {socialRefused && (
                  <p className="error-copy" role="alert">
                    {t(
                      'That sign-in did not come from the provider you chose, so nothing was saved. Start again.',
                    )}
                  </p>
                )}
                {error?.status === 403 && (
                  <button className="button secondary" onClick={() => void logout()}>
                    {t('Sign out')}
                  </button>
                )}
                <a
                  className="button primary full"
                  href={`/api/v1/auth/login?lang=${lao ? 'lo' : 'en'}`}
                >
                  {t('Continue with secure sign-in')} <ArrowUpRight size={18} />
                </a>
                {/* Local demonstration only: the picker sits under the real sign-in, never instead of it. */}
                {actors.length > 0 && (
                  <>
                    {/* Compact: a visible label here pushed the card past 1280×720 when the
                        sign-in options were open (test finding N7). */}
                    <label className="field demo-picker">
                      <span className="visually-hidden">{t('Choose a demonstration account')}</span>
                      <select
                        aria-label={t('Demonstration account')}
                        defaultValue=""
                        onChange={(e) => void login(e.target.value)}
                        disabled={busy}
                      >
                        <option value="" disabled>
                          {t('Choose a demonstration account')}
                        </option>
                        {actors.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                <p className="sign-in-divider">
                  <span>{t('New to eTravel?')}</span>
                </p>
                {/* The sign-up section loads lazily; its fallback keeps the section's height so
                    the page does not jump when it arrives (Lighthouse layout-shift budget). */}
                {otpOffered && (
                  <Suspense
                    fallback={
                      <p role="status" className="otp-loading otp-reserve">
                        {t('Loading…')}
                      </p>
                    }
                  >
                    <OtpSignIn onSignedIn={enterSession} channels={otpChannels} {...otpDefaults} />
                  </Suspense>
                )}
                {!otpOffered && (
                  <Suspense fallback={<div className="otp-reserve" aria-hidden="true" />}>
                    <RegistrationInactive />
                  </Suspense>
                )}
                <button
                  type="button"
                  className="text-link options-toggle"
                  aria-expanded={moreOptions}
                  aria-controls="more-sign-in-options"
                  onClick={() => setMoreOptions((open) => !open)}
                >
                  {moreOptions ? t('Hide sign-in options') : t('Sign-in options')}
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                <div id="more-sign-in-options" className="more-sign-in" hidden={!moreOptions}>
                  <p className="sign-in-divider">
                    <span>{t('Or continue with')}</span>
                  </p>
                  <Suspense fallback={null}>
                    <SocialProviders providers={socialProviders} />
                  </Suspense>
                </div>
                <p className="fineprint">
                  <LockKeyhole size={14} />{' '}
                  {t('Your account permissions control access to each workspace.')}
                </p>
              </>
            )}
          </section>
        </main>
        <footer className="welcome-footer">
          eTravel Insurance <span>{t('Thoughtful travel starts with clear information.')}</span>
        </footer>
      </div>
    );
  if (consoleRoles.includes(me.role as ConsoleRole) && isEnabled(me, adminConsoleFlag))
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="panel loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <AdminConsole
            me={me}
            route={route}
            lao={lao}
            onToggleLanguage={() => setLao(!lao)}
            busy={busy}
            error={error}
            clearError={() => setError(null)}
            actors={actors}
            onSwitchAccount={(id) => void login(id)}
            onSignOut={() => void logout()}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  if (me.role === 'border' && isEnabled(me, 'portal.border'))
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <BorderApp
            key={me.userId + ':' + me.tenantId}
            me={me}
            initial={null}
            lao={lao}
            onToggleLanguage={() => setLao(!lao)}
            onSignOut={() => void logout()}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  // While `gov.dashboard` is off government officers keep the planned placeholder below.
  if (me.role.startsWith('gov_') && isEnabled(me, 'gov.dashboard'))
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <GovDashboard
            key={me.userId + ':' + me.tenantId}
            me={me}
            lao={lao}
            onToggleLanguage={() => setLao(!lao)}
            onSignOut={() => void logout()}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  // While `portal.hospital` is off the hospital role keeps the planned placeholder below.
  if (me.role === 'hospital' && isEnabled(me, 'portal.hospital'))
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <HospitalPortal
            me={me}
            lao={lao}
            busy={busy}
            onToggleLanguage={() => setLao(!lao)}
            onSignOut={() => void logout()}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  if (!workspaceReady(me.role))
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense
          fallback={
            <div className="initial-loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          <PlannedPortal
            me={me}
            portal={portalForRole(me.role)}
            busy={busy}
            error={error}
            clearError={() => setError(null)}
            onSignOut={() => void logout()}
          />
        </Suspense>
      </LanguageContext.Provider>
    );
  // Phase 1 traveller app (ADR-024): customers whose tenant or role has `traveller.app` on
  // get the phone-first shell. Everyone else keeps the travel desk below.
  if (travellerApp) {
    const loadingPanel = (
      <div className="panel loading" role="status">
        {t('Loading…')}
      </div>
    );
    const tabRoute = route === 'overview' ? 'home' : route;
    // A rejected fetch (no connection) gets a designed offline state, not "Failed to fetch".
    const offlineError = !!error && (!(error instanceof ApiError) || !navigator.onLine);
    let screen;
    if (route.startsWith('verify/')) screen = <Verification token={route.slice(7)} me={me} />;
    else if (epolicyRoute.test(route))
      screen = (
        <EPolicy
          key={route}
          me={me}
          caseId={route.split('/')[1]!}
          index={Number(route.split('/')[2])}
        />
      );
    else if (tabRoute === 'trips' || tabRoute === 'applications')
      screen = <TravellerTrips cases={cases} onRefresh={() => setRevision((n) => n + 1)} />;
    else if (tabRoute === 'new')
      screen = <NewApplication me={me} busy={busy} act={act} next="insurance" />;
    else if (tabRoute === 'wallet' || tabRoute.startsWith('wallet/'))
      screen = (
        <TravellerWallet
          snapshot={wallet}
          offline={walletOffline}
          focusCaseId={tabRoute.slice(7) || undefined}
          onRefresh={() => setRevision((n) => n + 1)}
        />
      );
    else if (route.startsWith('case/'))
      screen = detail ? (
        <>
          {wallet?.cards.some((card) => card.caseId === detail.id) && (
            <a className="back-link" href={`#wallet/${detail.id}`}>
              {t('Open in My policies')}
            </a>
          )}
          {isEnabled(me, 'refund.cancel') &&
            detail.payments.some((p) => p.status === 'SIMULATED_SUCCEEDED') && (
              <a className="button secondary full" href={`#refund/${detail.id}`}>
                {t('Cancel or refund')}
              </a>
            )}
          <ApplicationDetail
            key={detail.id}
            detail={detail}
            me={me}
            busy={busy}
            act={act}
            traveller
          />
        </>
      ) : (
        loadingPanel
      );
    else if (route.startsWith('refund/') && isEnabled(me, 'refund.cancel'))
      screen = <RefundRequest key={route} me={me} caseId={route.slice(7)} variant="traveller" />;
    else if (tabRoute === 'sos') screen = <TravellerSos me={me} cases={cases} />;
    else if (tabRoute === 'hospitals') screen = <Hospitals me={me} cases={cases} />;
    else if (
      isEnabled(me, 'claims') &&
      (tabRoute === 'claims' || tabRoute === 'claim' || tabRoute.startsWith('claims/'))
    )
      screen = <TravellerClaims me={me} route={tabRoute === 'claim' ? 'claims' : tabRoute} />;
    else if (tabRoute === 'claims' || tabRoute === 'claim' || tabRoute === 'refund')
      screen = <TravellerNotice title={t('Claims')} message={t(claimsUnavailable)} />;
    else if (tabRoute === 'people')
      screen = <PeopleScreen key={me.tenantId} me={me} busy={busy} act={act} />;
    else if (route.startsWith('claim-policy/'))
      screen = <ClaimPolicy key={route} me={me} busy={busy} act={act} token={route.slice(13)} />;
    else if (tabRoute === 'help')
      screen = (
        <>
          <HelpCentre />
          {supportOn(me) && (
            <a className="traveller-link-card" href="#support">
              <LifeBuoy size={22} aria-hidden="true" />
              <span>
                <strong>{t('Support tickets')}</strong>
                <span>
                  {t('Ask about a payment, refund, claim or decision and follow the answer.')}
                </span>
              </span>
            </a>
          )}
        </>
      );
    else if (supportOn(me) && (tabRoute === 'support' || tabRoute.startsWith('support/')))
      screen = <SupportTickets key={me.tenantId} me={me} route={tabRoute} variant="traveller" />;
    else if (tabRoute === 'help/contact') screen = <ContactForm me={me} />;
    else if (tabRoute === 'me' || tabRoute === 'profile' || tabRoute === 'settings')
      screen = (
        <>
          <nav className="quick-actions me-links" aria-label={t('Your account')}>
            <a href="#people">
              <UsersRound size={22} aria-hidden="true" />
              <span>{t('My people')}</span>
            </a>
          </nav>
          <ProfileEditor key={me.tenantId} me={me} busy={busy} act={act} />
          <a className="traveller-link-card" href="#help">
            <CircleHelp size={22} aria-hidden="true" />
            <span>
              <strong>{t('Help and support')}</strong>
              <span>{t('Answers about the pilot app and a way to contact the pilot team.')}</span>
            </span>
          </a>
        </>
      );
    else screen = <TravellerHome me={me} cases={cases} />;
    return (
      <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
        <Suspense fallback={loadingPanel}>
          <TravellerShell
            me={me}
            route={tabRoute}
            lao={lao}
            busy={busy}
            onToggleLanguage={() => setLao(!lao)}
            onSignOut={() => void logout()}
          >
            {offlineError ? (
              <Suspense fallback={loadingPanel}>
                <OfflineMessage
                  context={t(
                    tabRoute === 'trips' || tabRoute === 'applications'
                      ? 'Your trips could not be loaded.'
                      : 'This page could not be loaded or saved.',
                  )}
                  onRetry={() => {
                    setError(null);
                    setRevision((n) => n + 1);
                  }}
                />
                {/* Home keeps its quick actions: the hospital finder opens offline (ADR-029). */}
                {tabRoute === 'home' && screen}
              </Suspense>
            ) : (
              <>
                <ErrorBox error={error} clear={() => setError(null)} />
                <Suspense fallback={loadingPanel}>{screen}</Suspense>
              </>
            )}
          </TravellerShell>
        </Suspense>
      </LanguageContext.Provider>
    );
  }
  return (
    <LanguageContext.Provider value={lao ? 'lo' : 'en'}>
      <Suspense
        fallback={
          <div className="initial-loading" role="status">
            {t('Loading…')}
          </div>
        }
      >
        <Desk
          me={me}
          busy={busy}
          act={act}
          route={route}
          lao={lao}
          setLao={setLao}
          revision={revision}
          cases={cases}
          detail={detail}
          actors={actors}
          error={error}
          setError={setError}
          login={login}
          logout={logout}
          switchWorkspace={switchWorkspace}
          insurerQueue={insurerQueue}
          reviewStatus={reviewStatus}
          setReviewStatus={setReviewStatus}
          reviewReference={reviewReference}
          setReviewReference={setReviewReference}
          reviewHistory={reviewHistory}
          setReviewHistory={setReviewHistory}
          reviewPage={reviewPage}
          setReviewPage={setReviewPage}
        />
      </Suspense>
    </LanguageContext.Provider>
  );
}

/**
 * The river scene's motion loop (rendered with Remotion from motion/, see its README).
 * The still background stays the page's first paint; the loop fades in over it only
 * on wider screens, when the visitor allows motion and is not saving data.
 */
function WelcomeMotion() {
  const [show, setShow] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
      ?.saveData;
    const query = matchMedia('(min-width: 681px) and (prefers-reduced-motion: no-preference)');
    const update = () => setShow(query.matches && !saveData);
    // After load, so the loop never competes with the sign-in card for bandwidth.
    const start = () => {
      update();
      query.addEventListener('change', update);
    };
    if (document.readyState === 'complete') start();
    else addEventListener('load', start, { once: true });
    return () => {
      removeEventListener('load', start);
      query.removeEventListener('change', update);
    };
  }, []);
  if (!show || failed) return null;
  return (
    <video
      className={playing ? 'welcome-motion playing' : 'welcome-motion'}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      onPlaying={() => setPlaying(true)}
      // A decode failure would leave a frozen first frame; fall back to the still.
      onError={() => setFailed(true)}
    >
      {/* H.264 first: hardware-decoded almost everywhere; some GPUs fail this VP9 file. */}
      <source src="/login-motion.mp4" type="video/mp4" />
      <source src="/login-motion.webm" type="video/webm" />
    </video>
  );
}
