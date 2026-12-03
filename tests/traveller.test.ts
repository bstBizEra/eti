import test from 'node:test';
import assert from 'node:assert/strict';
import { focusTrip, localDate, tabForRoute } from '../src/traveller/tripPhase.js';
import type { CaseSummary } from '../shared/contracts.js';

const trip = (id: string, startDate: string, endDate: string): CaseSummary => ({
  id,
  reference: 'ETI-' + id,
  kind: 'individual',
  status: 'DRAFT',
  version: 1,
  destination: 'Synthetic destination',
  startDate,
  endDate,
  travellerCount: 1,
  updatedAt: '2026-12-01T00:00:00Z',
  insuranceStage: 'NOT_STARTED',
});

test('a trip under way wins over upcoming and past trips', () => {
  const focus = focusTrip(
    [
      trip('past', '2026-11-01', '2026-11-05'),
      trip('next', '2026-12-20', '2026-12-24'),
      trip('now', '2026-12-01', '2026-12-10'),
    ],
    '2026-12-03',
  );
  assert.equal(focus.phase, 'during');
  assert.equal(focus.trip?.id, 'now');
});

test('the start and end dates both count as during the trip', () => {
  assert.equal(focusTrip([trip('a', '2026-12-03', '2026-12-05')], '2026-12-03').phase, 'during');
  assert.equal(focusTrip([trip('a', '2026-12-01', '2026-12-03')], '2026-12-03').phase, 'during');
});

test('the nearest upcoming trip is chosen and counts whole days to go', () => {
  const focus = focusTrip(
    [trip('later', '2027-01-10', '2027-01-12'), trip('soon', '2026-12-04', '2026-12-06')],
    '2026-12-03',
  );
  assert.equal(focus.phase, 'before');
  assert.equal(focus.trip?.id, 'soon');
  assert.equal(focus.daysToGo, 1);
});

test('after all trips end, the most recent one is in focus', () => {
  const focus = focusTrip(
    [trip('old', '2026-01-01', '2026-01-03'), trip('recent', '2026-11-20', '2026-11-25')],
    '2026-12-03',
  );
  assert.equal(focus.phase, 'after');
  assert.equal(focus.trip?.id, 'recent');
  assert.equal(focus.daysToGo, null);
});

test('no trips, or only undated ones, leave the home screen in its welcome state', () => {
  assert.deepEqual(focusTrip([], '2026-12-03'), { phase: 'none', trip: null, daysToGo: null });
  assert.equal(focusTrip([trip('bad', '', 'not-a-date')], '2026-12-03').phase, 'none');
});

test('local date follows the phone calendar, not UTC', () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('screens opened from a tab keep that tab current', () => {
  assert.equal(tabForRoute('overview'), 'home');
  assert.equal(tabForRoute('new'), 'trips');
  assert.equal(tabForRoute('case/123'), 'trips');
  assert.equal(tabForRoute('wallet'), 'trips');
  assert.equal(tabForRoute('wallet/123'), 'trips');
  assert.equal(tabForRoute('hospitals'), 'sos');
  assert.equal(tabForRoute('refund'), 'claims');
  assert.equal(tabForRoute('settings'), 'me');
  assert.equal(tabForRoute('verify/abc'), 'home');
  assert.equal(tabForRoute('people'), 'me');
  assert.equal(tabForRoute('claim-policy/abc'), 'me');
});
