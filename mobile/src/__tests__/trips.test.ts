import { formatDate, formatDateTime } from '../dates';
import { translate } from '../i18n';
import {
  rememberTrips,
  rememberedTrip,
  forgetTrips,
  toTrips,
  statusWord,
  tripSteps,
} from '../trips';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'case-1',
  reference: 'ETI-0001',
  kind: 'individual',
  status: 'READY_FOR_QUOTE',
  version: 3,
  destination: 'Luang Prabang',
  startDate: '2027-01-05',
  endDate: '2027-01-12',
  travellerCount: 1,
  updatedAt: '2026-12-10T07:00:00Z',
  insuranceStage: 'PAID_AWAITING_INSURER',
  ...over,
});

describe('trips list mapping', () => {
  it('maps GET /cases rows and shows the insurance stage like the web', () => {
    const [trip] = toTrips([row()]);
    expect(trip).toMatchObject({
      id: 'case-1',
      reference: 'ETI-0001',
      kind: 'individual',
      statusCode: 'PAID_AWAITING_INSURER',
    });
    expect(toTrips([row({ insuranceStage: 'NOT_STARTED' })])[0].statusCode).toBe('READY_FOR_QUOTE');
    expect(toTrips([row({ status: 'DRAFT', insuranceStage: 'NOT_STARTED' })])[0].statusCode).toBe(
      'DRAFT',
    );
  });

  it('drops malformed rows and fields the app does not show', () => {
    const trips = toTrips([
      null,
      { id: 1 },
      row({ payload: { documentNumber: 'X' }, kind: 'weird' }),
    ]);
    expect(trips).toHaveLength(1);
    expect(trips[0].kind).toBe('individual');
    expect(JSON.stringify(trips)).not.toContain('documentNumber');
    expect(toTrips({ items: [] })).toEqual([]);
  });

  it('never marks simulated payment or insurer steps as done', () => {
    const steps = tripSteps({
      kind: 'individual',
      status: 'READY_FOR_QUOTE',
      insuranceStage: 'INSURER_CONFIRMED_DEMO',
    });
    expect(steps.map((s) => [s.label, s.state])).toEqual([
      ['Application submitted', 'done'],
      ['Quote accepted', 'done'],
      ['Payment simulated', 'demo'],
      ['Insurer confirmed (demo)', 'demo'],
    ]);
    const paid = tripSteps({
      kind: 'individual',
      status: 'READY_FOR_QUOTE',
      insuranceStage: 'PAID_AWAITING_INSURER',
    });
    expect(paid[3].state).toBe('current');
  });

  it('a delegated issue is pending until the insurer accepts, and blocked on a decline (D1)', () => {
    const pending = tripSteps({
      kind: 'individual',
      status: 'READY_FOR_QUOTE',
      insuranceStage: 'DELEGATED_REVIEW_PENDING',
    });
    expect(pending.slice(2).map((s) => [s.label, s.state])).toEqual([
      ['Payment simulated', 'demo'],
      ['Issued (demo) · insurer review pending', 'demo'],
      ['Insurer confirmed (demo)', 'current'],
    ]);
    const declined = tripSteps({
      kind: 'individual',
      status: 'READY_FOR_QUOTE',
      insuranceStage: 'DELEGATED_DECLINED',
    });
    expect(declined.at(-1)).toEqual({ label: 'Cancelled · refund under review', state: 'blocked' });
    expect(statusWord('DELEGATED_REVIEW_PENDING')).toBe('Issued (demo) · insurer review pending');
  });

  it('adds the ministry review step for a group and stops on rejection', () => {
    const review = tripSteps({
      kind: 'group',
      status: 'TOURISM_REVIEW',
      insuranceStage: 'NOT_STARTED',
    });
    expect(review.map((s) => s.state)).toEqual(['done', 'current', 'todo', 'todo', 'todo']);
    const rejected = tripSteps({
      kind: 'group',
      status: 'REJECTED',
      insuranceStage: 'NOT_STARTED',
    });
    expect(rejected[1]).toEqual({ label: 'Ministry review', state: 'blocked' });
    const draft = tripSteps({ kind: 'individual', status: 'DRAFT', insuranceStage: 'NOT_STARTED' });
    expect(draft[0].state).toBe('current');
  });

  it('remembers the last list in memory for the detail screen', () => {
    rememberTrips(toTrips([row()]));
    expect(rememberedTrip('case-1')?.reference).toBe('ETI-0001');
    forgetTrips();
    expect(rememberedTrip('case-1')).toBeNull();
  });
});

describe('dates in English and Lao', () => {
  it('writes Lao month names without Intl', () => {
    expect(formatDate('2027-01-05', 'en')).toBe('5 Jan 2027');
    expect(formatDate('2027-01-05', 'lo')).toBe('5 ມ.ກ. 2027');
    expect(formatDate('', 'en')).toBe('—');
    expect(formatDate('soon', 'en')).toBe('soon');
  });

  it('shows times on the Vientiane clock (UTC+7)', () => {
    expect(formatDateTime('2026-12-10T17:05:00Z', 'en')).toBe('11 Dec 2026, 00:05');
    expect(formatDateTime('2026-12-10T07:05:00Z', 'lo')).toBe('10 ທ.ວ. 2026, 14:05');
    expect(formatDateTime('nope', 'en')).toBe('—');
  });

  it('has a Lao draft for every new M1 string', () => {
    for (const key of [
      'Last updated {time}',
      'One-time-code sign-in is switched off on this server.',
      'Trips you insure on the eTravel website appear here.',
      'Signing out removes your saved policies from this phone.',
      'Demonstration · no coverage',
      'ePolicy issued after payment (demo)',
    ])
      expect(translate(key, 'lo')).not.toBe(key);
  });
});
