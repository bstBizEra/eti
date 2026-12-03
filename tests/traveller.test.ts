import test from 'node:test';
import assert from 'node:assert/strict';
import { focusTrip, localDate, tabForRoute } from '../src/traveller/tripPhase.js';
import type { CaseSummary } from '../shared/contracts.js';
import { helpEntries, helpContentVersion, searchHelp } from '../src/traveller/helpContent.js';
import { maskName, publicView, vientianeDate } from '../server/support.js';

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
  assert.equal(tabForRoute('help'), 'me');
  assert.equal(tabForRoute('help/contact'), 'me');
});

test('help content is versioned, bilingual, covers the required topics and makes no promises', () => {
  assert.match(helpContentVersion, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  assert.equal(new Set(helpEntries.map((e) => e.id)).size, helpEntries.length);
  const topics = new Set(helpEntries.map((e) => e.topic.en));
  for (const topic of [
    'Buying insurance',
    'Demonstration',
    'Payment',
    'Wallet and offline use',
    'SOS',
    'Hospitals',
    'Family and claims',
    'Privacy and passport data',
    'Contacting us',
  ])
    assert.ok(topics.has(topic), topic);
  for (const entry of helpEntries) {
    assert.ok(entry.question.lo && entry.question.lo !== entry.question.en, entry.id);
    assert.equal(entry.answer.lo.length, entry.answer.en.length, entry.id);
    const text = entry.answer.en.join(' ');
    // No response-time promise, no claim of a monitored service or of real coverage.
    assert.doesNotMatch(
      text,
      /we aim to reply|within \d+|24\/7|(?<!means )you are (covered|insured)\b/i,
    );
    assert.doesNotMatch(text, /\+?\d[\d\s-]{6,}/, `${entry.id} has no phone numbers`);
  }
  assert.match(
    helpEntries.find((e) => e.id === 'contact-us')!.answer.en.join(' '),
    /no staffed support desk during the pilot; requests are reviewed by the pilot team/,
  );
});

test('help search matches every word, in English or Lao, and empty search shows all', () => {
  assert.equal(searchHelp('').length, helpEntries.length);
  assert.deepEqual(
    searchHelp('SOS monitored').map((e) => e.id),
    ['sos-monitored'],
  );
  assert.ok(searchHelp('ໂຮງໝໍ').some((e) => e.id === 'hospitals-coverage'));
  assert.equal(searchHelp('zzzz-no-such-word').length, 0);
});

test('public QR view masks names and decides validity by the Vientiane calendar date', () => {
  assert.equal(maskName('Synthetic Traveller'), 'S*** T***');
  assert.equal(maskName('  ana   maria  lopez '), 'A*** M*** L***');
  // 17:30 UTC on 1 December is already 2 December in Vientiane (UTC+7).
  assert.equal(vientianeDate(new Date('2026-12-01T17:30:00Z')), '2026-12-02');
  const base = {
    statuses: { insurance: { status: 'ISSUANCE_PENDING' }, teletour: { status: 'NOT_SUBMITTED' } },
    traveller: {
      name: 'Synthetic Traveller',
      nationality: 'LA',
      birthDate: '1990-01-01',
      documentNumber: 'TEST-123',
    },
    trip: { startDate: '2026-12-01', endDate: '2026-12-05' },
  };
  assert.equal(publicView(base, '2026-12-05').validity, 'VALID');
  assert.equal(publicView(base, '2026-12-06').validity, 'EXPIRED');
  const none = publicView({ ...base, traveller: null, trip: null }, '2026-12-01');
  assert.equal(none.validity, 'CANNOT_CONFIRM');
  assert.equal(none.traveller, null);
  const text = JSON.stringify(publicView(base, '2026-12-01'));
  for (const secret of ['TEST-123', '1990-01-01', 'Synthetic', '"LA"'])
    assert.ok(!text.includes(secret));
});
