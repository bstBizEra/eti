import test from 'node:test';
import assert from 'node:assert/strict';
import { ZodError } from 'zod';
import {
  diffRuleBodies,
  estimateRefund,
  parseRuleBody,
  requiredDocuments,
  ruleKinds,
  syntheticRuleDefaults,
} from '../shared/rules.js';

// Pure helpers later Phase 3 steps import (ADR-039). Synthetic placeholder rules only.
const table = syntheticRuleDefaults.refund_table;
const estimate = (
  cancelledOn: string,
  reason: 'traveller_cancel' | 'permit_rejected' = 'traveller_cancel',
) => estimateRefund(table, { premium: 250_000, travelStart: '2027-03-01', cancelledOn, reason });

test('ADR-039: synthetic defaults satisfy their own contracts', () => {
  for (const kind of ruleKinds)
    assert.deepEqual(parseRuleBody(kind, syntheticRuleDefaults[kind]), syntheticRuleDefaults[kind]);
});

test('ADR-039: refund bands by whole days before the travel start date', () => {
  // 31 or more days before: 90 %.
  assert.deepEqual(
    [estimate('2027-01-01'), estimate('2027-01-29')].map((e) => [
      e.daysBefore,
      e.percent,
      e.amount,
    ]),
    [
      [59, 90, 225_000],
      [31, 90, 225_000],
    ],
  );
  // 8-30 days: 50 %; 1-7 days: 0 %.
  const at30 = estimate('2027-01-30');
  assert.deepEqual([at30.daysBefore, at30.percent, at30.bandMinDaysBefore], [30, 50, 8]);
  assert.equal(estimate('2027-02-21').percent, 50);
  assert.deepEqual([estimate('2027-02-22').daysBefore, estimate('2027-02-22').percent], [7, 0]);
  assert.equal(estimate('2027-02-28').rule, 'band');
  // On or after the start date: after-start rule, 0 %.
  assert.deepEqual(
    [estimate('2027-03-01'), estimate('2027-03-05')].map((e) => [e.rule, e.percent, e.amount]),
    [
      ['after_start', 0, 0],
      ['after_start', 0, 0],
    ],
  );
  assert.equal(estimate('2027-03-05').daysBefore, -4);
});

test('ADR-039: a permit rejection refunds the full premium at any time', () => {
  for (const on of ['2027-01-01', '2027-02-27', '2027-03-03']) {
    const e = estimate(on, 'permit_rejected');
    assert.deepEqual(
      [e.rule, e.percent, e.amount, e.synthetic],
      ['permit_rejected', 100, 250_000, true],
    );
  }
});

test('ADR-039: estimates round down to a whole minor unit and refuse bad input', () => {
  const e = estimateRefund(table, {
    premium: 333,
    travelStart: '2027-03-01',
    cancelledOn: '2027-02-10',
    reason: 'traveller_cancel',
  });
  assert.equal(e.amount, 166);
  // Leap day and month ends count as calendar days in UTC.
  assert.equal(
    estimateRefund(table, {
      premium: 1,
      travelStart: '2028-03-01',
      cancelledOn: '2028-02-28',
      reason: 'traveller_cancel',
    }).daysBefore,
    2,
  );
  assert.throws(
    () =>
      estimateRefund(table, {
        premium: -1,
        travelStart: '2027-03-01',
        cancelledOn: '2027-01-01',
        reason: 'traveller_cancel',
      }),
    RangeError,
  );
  assert.throws(
    () =>
      estimateRefund(table, {
        premium: 1.5,
        travelStart: '2027-03-01',
        cancelledOn: '2027-01-01',
        reason: 'traveller_cancel',
      }),
    RangeError,
  );
  assert.throws(
    () =>
      estimateRefund(table, {
        premium: 1,
        travelStart: '2027-02-30',
        cancelledOn: '2027-01-01',
        reason: 'traveller_cancel',
      }),
    RangeError,
  );
  assert.throws(
    () =>
      estimateRefund(table, {
        premium: 1,
        travelStart: '1 March',
        cancelledOn: '2027-01-01',
        reason: 'traveller_cancel',
      }),
    RangeError,
  );
  // An invalid table is refused, not silently used.
  assert.throws(
    () =>
      estimateRefund(
        { ...table, bands: [{ minDaysBefore: 5, percent: 10 }] },
        {
          premium: 1,
          travelStart: '2027-03-01',
          cancelledOn: '2027-01-01',
          reason: 'traveller_cancel',
        },
      ),
    ZodError,
  );
});

test('ADR-039: refund table contract: bands descend, end at 1 day, percentages 0-100', () => {
  const ok = (bands: { minDaysBefore: number; percent: number }[]) =>
    parseRuleBody('refund_table', { ...table, bands });
  assert.throws(
    () =>
      ok([
        { minDaysBefore: 8, percent: 50 },
        { minDaysBefore: 31, percent: 90 },
        { minDaysBefore: 1, percent: 0 },
      ]),
    ZodError,
  );
  assert.throws(
    () =>
      ok([
        { minDaysBefore: 8, percent: 50 },
        { minDaysBefore: 8, percent: 0 },
      ]),
    ZodError,
  );
  assert.throws(() => ok([{ minDaysBefore: 1, percent: 101 }]), ZodError);
  assert.throws(() => ok([]), ZodError);
  assert.deepEqual(ok([{ minDaysBefore: 1, percent: 20 }]).bands, [
    { minDaysBefore: 1, percent: 20 },
  ]);
});

test('ADR-039: required documents per claim type', () => {
  const types = syntheticRuleDefaults.claim_types;
  assert.deepEqual(
    types.types.map((t) => t.code),
    ['medical', 'trip_delay', 'baggage', 'cancellation'],
  );
  const medical = requiredDocuments(types, 'medical')!;
  assert.ok(medical.includes('Medical report from the treating doctor'));
  // The result is a copy: changing it never changes the rule.
  medical.push('Changed');
  assert.ok(!requiredDocuments(types, 'medical')!.includes('Changed'));
  assert.equal(requiredDocuments(types, 'dental'), null);
  for (const t of types.types) assert.ok(requiredDocuments(types, t.code)!.length >= 1);
  assert.throws(
    () => parseRuleBody('claim_types', { types: [types.types[0], types.types[0]] }),
    ZodError,
  );
  assert.throws(
    () => parseRuleBody('claim_types', { types: [{ ...types.types[0], requiredDocuments: [] }] }),
    ZodError,
  );
});

test('ADR-039: GOP thresholds contract', () => {
  const gop = syntheticRuleDefaults.gop_thresholds;
  assert.throws(
    () => parseRuleBody('gop_thresholds', { ...gop, seniorReviewAbove: gop.autoReviewBelow }),
    ZodError,
  );
  assert.throws(() => parseRuleBody('gop_thresholds', { ...gop, emergencySlaHours: 48 }), ZodError);
  // Kip since ADR-071; USD is still read (versions approved before it), nothing else.
  assert.equal(gop.currency, 'LAK');
  assert.equal(parseRuleBody('gop_thresholds', { ...gop, currency: 'USD' }).currency, 'USD');
  assert.throws(() => parseRuleBody('gop_thresholds', { ...gop, currency: 'THB' }), ZodError);
});

test('ADR-039: diff lists leaf changes with stable paths', () => {
  const after = structuredClone(table);
  after.bands[1].percent = 40;
  after.bands.push({ minDaysBefore: 1, percent: 0 });
  assert.deepEqual(diffRuleBodies(table, after), [
    { path: 'bands[1].percent', before: 50, after: 40 },
    { path: 'bands[3].minDaysBefore', before: null, after: 1 },
    { path: 'bands[3].percent', before: null, after: 0 },
  ]);
  assert.deepEqual(diffRuleBodies(table, structuredClone(table)), []);
});
