import type { ReactNode } from 'react';
import {
  House,
  Luggage,
  Siren,
  ClipboardPlus,
  CircleUserRound,
  Globe2,
  LogOut,
  Plus,
  Hospital,
  ShieldCheck,
  ChevronRight,
  CalendarDays,
  CircleHelp,
} from 'lucide-react';
import type { CaseSummary } from '../../shared/contracts';
import { date, destinationLabel, shownStatus, type Me } from '../lib';
import { Badge, Brand } from '../components';
import { BottomTabBar } from '../ui/kit';
import { ApplicationList } from '../Overview';
import { t } from '../i18n';
import { focusTrip, localDate, tabForRoute, type FocusTrip } from './tripPhase';
import { PullToRefresh } from './PullToRefresh';
import { StateMessage } from './StateMessage';
import { InboxBell } from '../InboxBell';
import './traveller.css';

/**
 * Phone-first traveller shell (ADR-024): a slim header, one column and the bottom tab bar
 * Home · Trips · SOS · Claims · Me. Screens keep their existing hash routes, so links into
 * a case, QR verify links and the insurance form work unchanged inside the shell.
 */
export function TravellerShell({
  me,
  route,
  lao,
  busy,
  onToggleLanguage,
  onSignOut,
  header,
  children,
}: {
  me: Me;
  route: string;
  lao: boolean;
  busy: boolean;
  onToggleLanguage: () => void;
  onSignOut: () => void;
  header?: ReactNode;
  children: ReactNode;
}) {
  const tabs = [
    { id: 'home', name: t('Home'), href: '#home', icon: <House size={22} aria-hidden="true" /> },
    {
      id: 'trips',
      name: t('Trips'),
      href: '#trips',
      icon: <Luggage size={22} aria-hidden="true" />,
    },
    { id: 'sos', name: 'SOS', href: '#sos', icon: <Siren size={22} aria-hidden="true" /> },
    {
      id: 'claims',
      name: t('Claims'),
      href: '#claims',
      icon: <ClipboardPlus size={22} aria-hidden="true" />,
    },
    {
      id: 'me',
      name: t('Me'),
      href: '#me',
      icon: <CircleUserRound size={22} aria-hidden="true" />,
    },
  ];
  return (
    <div className="traveller-app" lang={lao ? 'lo' : 'en'} data-portal="app">
      <a className="skip-link" href="#main-content">
        {t('Skip to content')}
      </a>
      <header className="traveller-top">
        <Brand />
        <div className="traveller-top-actions">
          {header}
          <InboxBell me={me} />
          <button
            type="button"
            className="language-button"
            aria-label={`Switch language: ${lao ? 'EN (English)' : 'ລາວ (ພາສາລາວ)'}`}
            aria-pressed={lao}
            title="Lao wording is a draft pending review by a Lao speaker"
            onClick={onToggleLanguage}
          >
            <Globe2 size={16} aria-hidden="true" />
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Sign out')}
            disabled={busy}
            onClick={onSignOut}
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      {me.mode === 'demonstration' && (
        <p className="traveller-demo">
          <span className="demo-dot" aria-hidden="true" />
          {t('Demonstration · synthetic data · no real coverage or payments')}
        </p>
      )}
      <main id="main-content" tabIndex={-1} className="traveller-main">
        {children}
      </main>
      <BottomTabBar label={t('Traveller navigation')} items={tabs} current={tabForRoute(route)} />
    </div>
  );
}

const phaseCopy = (focus: FocusTrip) => {
  const place = focus.trip ? destinationLabel(focus.trip.destination) : '';
  switch (focus.phase) {
    case 'before':
      return {
        eyebrow: t('BEFORE YOUR TRIP'),
        title:
          focus.daysToGo === 1
            ? t('{place} starts tomorrow').replace('{place}', place)
            : t('{place} in {days} days')
                .replace('{place}', place)
                .replace('{days}', String(focus.daysToGo)),
      };
    case 'during':
      return {
        eyebrow: t('ON YOUR TRIP'),
        title: t('Travel safely in {place}').replace('{place}', place),
      };
    case 'after':
      return {
        eyebrow: t('AFTER YOUR TRIP'),
        title: t('Welcome back from {place}').replace('{place}', place),
      };
    default:
      return { eyebrow: t('WELCOME'), title: t('Plan your next trip') };
  }
};

/** Trip-phase home: what matters before, during and after the trip in focus. */
export function TravellerHome({
  me,
  cases,
  today = localDate(new Date()),
}: {
  me: Me;
  cases: CaseSummary[];
  today?: string;
}) {
  const focus = focusTrip(cases, today);
  const copy = phaseCopy(focus);
  const first = me.name.split(' · ')[0];
  return (
    <div className="traveller-home">
      <p className="traveller-greeting">
        {t('Hello,')} {first}
      </p>
      <section className={`trip-focus phase-${focus.phase}`} aria-labelledby="trip-focus-title">
        <span className="eyebrow">{copy.eyebrow}</span>
        <h1 id="trip-focus-title">{copy.title}</h1>
        {focus.trip ? (
          <>
            <p className="trip-focus-dates">
              <CalendarDays size={16} aria-hidden="true" /> {date(focus.trip.startDate)} –{' '}
              {date(focus.trip.endDate)} · {focus.trip.reference}
            </p>
            <div className="trip-focus-status">
              <Badge value={shownStatus(focus.trip)} />
            </div>
            <a className="button primary full" href={`#case/${focus.trip.id}`}>
              {t('Open trip')} <ChevronRight size={18} aria-hidden="true" />
            </a>
          </>
        ) : (
          <>
            <p>{t('Insure a trip in a few steps. Your policy and help stay on this phone.')}</p>
            <a className="button primary full" href="#new">
              <Plus size={18} aria-hidden="true" /> {t('Insure a trip')}
            </a>
          </>
        )}
      </section>
      <nav className="quick-actions" aria-label={t('Quick actions')}>
        {focus.trip && (
          <a href="#new">
            <Plus size={22} aria-hidden="true" />
            <span>{t('Insure a trip')}</span>
          </a>
        )}
        <a href="#sos">
          <Siren size={22} aria-hidden="true" />
          <span>{t('Emergency help')}</span>
        </a>
        <a href="#hospitals">
          <Hospital size={22} aria-hidden="true" />
          <span>{t('Hospitals')}</span>
        </a>
        <a href="#wallet">
          <ShieldCheck size={22} aria-hidden="true" />
          <span>{t('My policies')}</span>
        </a>
      </nav>
      <p className="traveller-note">
        {t(
          'For an emergency, call local emergency services first. This app is not a monitored emergency service.',
        )}
      </p>
      <a className="traveller-link-card" href="#help">
        <CircleHelp size={22} aria-hidden="true" />
        <span>
          <strong>{t('Help and support')}</strong>
          <span>{t('Answers about the pilot app and a way to contact the pilot team.')}</span>
        </span>
      </a>
    </div>
  );
}

/** Every trip, newest first, with one way to start another. */
export function TravellerTrips({
  cases,
  onRefresh,
}: {
  cases: CaseSummary[];
  onRefresh?: () => void;
}) {
  const heading = (
    <div className="traveller-heading">
      <h1>{t('Trips')}</h1>
      <a className="button primary" href="#new">
        <Plus size={18} aria-hidden="true" /> {t('Insure a trip')}
      </a>
    </div>
  );
  const list = cases.length ? (
    <ApplicationList cases={cases} filtered={false} />
  ) : (
    <StateMessage
      icon={<Luggage size={28} />}
      title={t('No trips yet')}
      body={<p>{t('No trips yet. Insure a trip to see it here.')}</p>}
      action={{ label: t('Insure a trip'), href: '#new' }}
    />
  );
  return (
    <div className="traveller-trips">
      {onRefresh ? (
        <PullToRefresh onRefresh={onRefresh} heading={heading}>
          {list}
        </PullToRefresh>
      ) : (
        <>
          {heading}
          {list}
        </>
      )}
    </div>
  );
}

/** A tab whose service arrives in a later Phase 1 step: says plainly what is and is not here. */
export function TravellerNotice({
  title,
  message,
  children,
}: {
  title: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <div className="traveller-notice">
      <h1>{title}</h1>
      <div className="panel" role="status">
        {message}
      </div>
      {children}
    </div>
  );
}

/** SOS tab until SOS v1: the information notice plus the way to the hospital finder. */
export function TravellerSos({ message }: { message: string }) {
  return (
    <TravellerNotice title="SOS" message={message}>
      <a className="button secondary full sos-hospitals" href="#hospitals">
        <Hospital size={18} aria-hidden="true" /> {t('Find a hospital or clinic')}
      </a>
    </TravellerNotice>
  );
}
