import type { CaseSummary } from '../../shared/contracts';

// Trip-phase home (UX blueprint, Phase 1 step "Wallet and home"): the traveller's home
// screen follows where they are in their trip, not where the case is in a workflow.
export type TripPhase = 'none' | 'before' | 'during' | 'after';

export type FocusTrip = { phase: TripPhase; trip: CaseSummary | null; daysToGo: number | null };

const day = 86_400_000;
// Trip dates are calendar dates (YYYY-MM-DD). Compare them as UTC days so a phone in
// any time zone puts the same trip in the same phase on the same local calendar date.
const toDay = (value: string) => Date.parse(value + 'T00:00:00Z') / day;
export const localDate = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/**
 * The trip the home screen is about: a trip under way first, then the next one to start,
 * then the one that ended most recently. Trips without valid dates are ignored.
 */
export function focusTrip(cases: CaseSummary[], today: string): FocusTrip {
  const now = toDay(today);
  const dated = cases.filter(
    (c) => Number.isFinite(toDay(c.startDate)) && Number.isFinite(toDay(c.endDate)),
  );
  const during = dated
    .filter((c) => toDay(c.startDate) <= now && now <= toDay(c.endDate))
    .sort((a, b) => toDay(a.endDate) - toDay(b.endDate))[0];
  if (during) return { phase: 'during', trip: during, daysToGo: 0 };
  const next = dated
    .filter((c) => toDay(c.startDate) > now)
    .sort((a, b) => toDay(a.startDate) - toDay(b.startDate))[0];
  if (next) return { phase: 'before', trip: next, daysToGo: toDay(next.startDate) - now };
  const last = dated
    .filter((c) => toDay(c.endDate) < now)
    .sort((a, b) => toDay(b.endDate) - toDay(a.endDate))[0];
  if (last) return { phase: 'after', trip: last, daysToGo: null };
  return { phase: 'none', trip: null, daysToGo: null };
}

// Bottom tab bar destinations (UX blueprint: Home · Trips · SOS · Claims · Me).
export const travellerTabs = ['home', 'trips', 'sos', 'claims', 'me'] as const;
export type TravellerTab = (typeof travellerTabs)[number];

/** Which tab a hash route belongs to, so screens opened from a tab keep it highlighted. */
export function tabForRoute(route: string): TravellerTab {
  if (route === 'overview' || route === 'home' || route === '') return 'home';
  if (
    route === 'trips' ||
    route === 'applications' ||
    route === 'new' ||
    route.startsWith('case/') ||
    route.startsWith('epolicy/') ||
    route === 'wallet' ||
    route.startsWith('wallet/') ||
    route.startsWith('refund/')
  )
    return 'trips';
  if (route === 'sos' || route === 'hospitals') return 'sos';
  if (route === 'claims' || route === 'claim' || route === 'refund' || route.startsWith('claims/'))
    return 'claims';
  if (
    route === 'me' ||
    route === 'profile' ||
    route === 'settings' ||
    route === 'people' ||
    route.startsWith('claim-policy/')
  )
    return 'me';
  if (route === 'me' || route === 'profile' || route === 'settings') return 'me';
  if (
    route === 'help' ||
    route.startsWith('help/') ||
    route === 'support' ||
    route.startsWith('support/')
  )
    return 'me';
  return 'home';
}
