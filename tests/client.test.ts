import test from 'node:test';
import assert from 'node:assert/strict';
import { api, ApiError, date, dateTime } from '../src/lib.js';
import { auditLabel, auditGroupLabel } from '../src/audit.js';
import { dayMonthTime, loadLao, monthShort, monthYear, setLang } from '../src/i18n.js';
import { auditGroups, auditGroupIds } from '../shared/audit.js';

test('api() turns a non-JSON error response (dev proxy 502) into an ApiError', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 502 }));
  await assert.rejects(api('/me', null), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 502);
    assert.deepEqual(e.fields, []);
    return true;
  });
});

test('audit labels read as words in both languages and every filter group is named', async () => {
  await loadLao();
  assert.equal(auditLabel('application.created'), 'Application · created');
  assert.equal(auditLabel('quote.offered.demo'), 'Quote · offered · demonstration');
  assert.equal(auditLabel('teletour.submitted.demo'), 'TeleTour · submitted · demonstration');
  assert.equal(
    auditLabel('insurer.pre_review.queued.demo'),
    'Insurer · pre review · queued · demonstration',
  );
  // Every action a trip's activity list can show reads in Lao, with no English part left.
  setLang('lo');
  for (const action of [
    'application.created',
    'draft.updated',
    'manifest.import.applied',
    'revision.created',
    'snapshot.submitted.demo',
    'teletour.submitted.demo',
    'teletour.contract.demo_recorded',
    'review.tourism.demo_approved',
    'review.security.returned',
    'quote.offered.demo',
    'quote.accepted',
    'payment.created.demo',
    'payment.method_changed.demo',
    'payment.attempt.started.demo',
    'payment.attempt.succeeded.demo',
    'payment.attempt.failed.demo',
    'payment.attempt.expired.demo',
    'payment.simulated_succeeded',
    'insurer.pre_review.queued.demo',
    'insurer.endorsement.requested.demo',
    'insurer.endorsement.applied.demo',
    'bind.delegated_demo.simulated_confirmed',
    'policy.replacement.opened',
    'policy.replacement.discarded',
    'policy.replaced.demo',
    'replacement.refunded.demo',
    'refund.estimated.demo',
    'refund.submitted.demo',
    'refund.withdrawn.demo',
    'refund.insurer_approved.demo',
    'refund.money_queued.demo',
    'refund.money_paid.demo',
    'refund.money_failed.demo',
    'verification.handles.prepared.demo',
    'demonstration.evidence.downloaded',
  ])
    assert.doesNotMatch(auditLabel(action).replace('TeleTour', ''), /[A-Za-z]/, action);
  setLang('en');
  for (const group of ['', ...auditGroupIds] as const) {
    setLang('en');
    const en = auditGroupLabel(group);
    setLang('lo');
    const lo = auditGroupLabel(group);
    setLang('en');
    assert.ok(en.length > 0);
    assert.notEqual(lo, en, `${group || 'all'} has a Lao draft`);
  }
  const prefixes = Object.values(auditGroups).flat();
  assert.equal(new Set(prefixes).size, prefixes.length, 'an action belongs to one group');
});

test('ADR-027 payment polling backs off, is bounded and stops on terminal states', async () => {
  const { pollDelay, shouldPoll, secondsLeft, countdown, poll } =
    await import('../src/applications/paymentState.js');
  assert.deepEqual([0, 1, 2, 3].map(pollDelay), [2000, 3000, 4500, 6750]);
  assert.equal(pollDelay(20), poll.capMs);
  assert.ok(shouldPoll({ status: 'PENDING' }, 0));
  assert.ok(!shouldPoll({ status: 'PENDING' }, poll.maxPolls));
  for (const status of ['EXPIRED', 'FAILED', 'SUCCEEDED'] as const)
    assert.ok(!shouldPoll({ status }, 0), status);
  assert.ok(!shouldPoll(null, 0));
  // ADR-109: an expired gateway code may still be paid at the last moment, so keep asking.
  const ended = { status: 'EXPIRED', provider: 'easypos-sandbox' } as const;
  assert.ok(shouldPoll(ended, 0));
  assert.ok(!shouldPoll(ended, poll.maxPolls));
  assert.ok(!shouldPoll({ ...ended, moneyInReview: 'checking' }, 0));
  assert.ok(!shouldPoll({ ...ended, provider: 'demo-simulator' }, 0));
  // The countdown follows the server clock, not a skewed phone clock.
  const expiresAt = '2026-12-03T10:05:00.000Z',
    phone = Date.parse('2026-12-03T10:00:00.000Z');
  assert.equal(secondsLeft(expiresAt, phone, 0), 300);
  assert.equal(secondsLeft(expiresAt, phone, 60_000), 240);
  assert.equal(secondsLeft(expiresAt, phone + 400_000, 0), 0);
  assert.equal(countdown(299), '4:59');
  assert.equal(countdown(5), '0:05');
});

test('ADR-027 package suggestion names the trip-length band from shared products', async () => {
  const { suggestedProduct, defaultProductId, products } = await import('../shared/products.js');
  const short = suggestedProduct('2026-12-01', '2026-12-03');
  assert.equal(short?.productId, 'gold-demo');
  assert.equal(short?.days, 3);
  assert.deepEqual([short?.band.minDays, short?.band.maxDays], [2, 3]);
  assert.equal(short?.alternative?.product.id, 'platinum-demo');
  assert.equal(short?.alternative?.available, false);
  assert.equal(short?.alternative?.minDays, 4);
  const long = suggestedProduct('2026-12-01', '2026-12-10');
  assert.deepEqual(
    [long?.band.minDays, long?.band.maxDays, long?.alternative?.available],
    [8, 14, true],
  );
  assert.equal(suggestedProduct('2026-12-01', '2027-03-01'), null);
  assert.equal(suggestedProduct('bad', '2026-12-01'), null);
  // ADR-085: the package Settings marks is suggested; with none marked, the first listed.
  const flipped = products.map((p) => ({ ...p, suggested: p.id === 'platinum-demo' }));
  assert.equal(defaultProductId(flipped), 'platinum-demo');
  assert.equal(suggestedProduct('2026-12-01', '2026-12-10', flipped)?.productId, 'platinum-demo');
  assert.equal(
    suggestedProduct('2026-12-01', '2026-12-10', flipped)?.alternative?.product.id,
    'gold-demo',
  );
  // Platinum has no 1-day band, so nothing is suggested for a day trip.
  assert.equal(suggestedProduct('2026-12-01', '2026-12-01', flipped), null);
  const unmarked = products.map((p) => ({ ...p, suggested: false }));
  assert.equal(defaultProductId(unmarked), 'gold-demo');
  assert.equal(defaultProductId([]), '');
  // Settings refuses two suggested packages and a withdrawn suggested one.
  const { productsSettingSchema, defaultProductsSetting } = await import('../shared/settings.js');
  assert.ok(productsSettingSchema.safeParse(defaultProductsSetting).success);
  const both = {
    ...defaultProductsSetting,
    products: defaultProductsSetting.products.map((p) => ({ ...p, suggested: true })),
  };
  assert.equal(productsSettingSchema.safeParse(both).success, false);
  const withdrawn = {
    ...defaultProductsSetting,
    products: defaultProductsSetting.products.map((p) =>
      p.suggested ? { ...p, status: 'withdrawn' as const } : p,
    ),
  };
  assert.equal(productsSettingSchema.safeParse(withdrawn).success, false);
});

test('L1: Lao month labels do not depend on browser Lao locale data', () => {
  const dec = new Date('2026-12-01T00:00:00Z');
  setLang('en');
  assert.equal(monthYear(dec), 'December 2026');
  assert.equal(monthShort(dec), 'Dec');
  assert.equal(dayMonthTime(new Date('2026-12-10T07:05:00Z')), '10 Dec 2026, 14:05');
  setLang('lo');
  assert.equal(monthYear(dec), 'ທັນວາ 2026');
  assert.equal(monthShort(new Date('2026-01-15T00:00:00Z')), 'ມ.ກ.');
  assert.equal(dayMonthTime(new Date('2026-12-10T07:05:00Z')), '10 ທ.ວ. 2026, 14:05');
  setLang('en');
});

test('L1 (12 Dec test): shared date and date-time formats read in Lao on a Lao page', () => {
  setLang('en');
  assert.equal(date('2026-12-12'), '12 Dec 2026');
  assert.equal(dateTime('2026-12-10T07:05:00Z'), '10 Dec 2026, 14:05');
  setLang('lo');
  assert.equal(date('2026-12-12'), '12 ທ.ວ. 2026');
  assert.equal(date('2027-01-03'), '3 ມ.ກ. 2027');
  assert.equal(dateTime('2026-12-10T07:05:00Z'), '10 ທ.ວ. 2026, 14:05');
  setLang('en');
});
