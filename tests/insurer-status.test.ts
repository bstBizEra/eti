import test from 'node:test';
import assert from 'node:assert/strict';
import {
  delegatedReview,
  ePolicyStatus,
  insurerStatusCode,
  type DelegatedReview,
} from '../shared/insurerStatus.js';
import { insuranceStage } from '../shared/insuranceStage.js';
import { coverCard } from '../server/hospital.js';
import { sanitizeCard } from '../src/traveller/walletSnapshot.js';
import { statusKind, statusWord } from '../src/status.js';
import type { WalletCard } from '../shared/contracts.js';

// D1 (12 Dec 2026 UX test N1/N2): one insurer status after a delegated demo issue.
const delegated = { status: 'SIMULATED_CONFIRMED', authority: 'delegated_demo' };

test('a delegated issue is pending until the insurer accepts; a referral is not an answer', () => {
  assert.equal(delegatedReview(delegated, null), 'PENDING');
  assert.equal(delegatedReview(delegated, 'REFERRED_DEMO'), 'PENDING');
  assert.equal(delegatedReview(delegated, 'ACCEPTED_DEMO'), 'ACCEPTED');
  assert.equal(delegatedReview(delegated, 'DECLINED_DEMO'), 'DECLINED');
  // A simulator bind or no bind has no delegated review.
  assert.equal(delegatedReview({ ...delegated, authority: 'simulated' }, 'ACCEPTED_DEMO'), null);
  assert.equal(delegatedReview({ status: 'SIMULATED_DECLINED' }, null), null);
  assert.equal(delegatedReview(null, null), null);
});

test('every screen reads one word: never "Insurer confirmed" before the insurer accepts', () => {
  const word = (review?: DelegatedReview | null) =>
    statusWord(insurerStatusCode('SIMULATED_CONFIRMED', 'delegated_demo', review)!);
  assert.equal(word('PENDING'), 'Issued (demo) · insurer review pending');
  // A saved card from before the review field existed reads as pending, never confirmed.
  assert.equal(word(undefined), 'Issued (demo) · insurer review pending');
  assert.equal(word('ACCEPTED'), 'Insurer confirmed (demo)');
  assert.equal(word('DECLINED'), 'Cancelled · refund under review');
  assert.equal(statusKind('DELEGATED_DECLINED'), 'blocked');
  assert.notEqual(statusKind('DELEGATED_REVIEW_PENDING'), 'done');
  // A simulator bind keeps its own word.
  assert.equal(insurerStatusCode('SIMULATED_CONFIRMED', 'simulated', null), 'SIMULATED_CONFIRMED');
  assert.equal(insurerStatusCode(null, null, null), null);
  // The ePolicy: issued (demo) under delegated authority, cancelled on a decline.
  assert.equal(
    ePolicyStatus('SIMULATED_CONFIRMED', 'delegated_demo', 'PENDING'),
    'EPOLICY_ISSUED_DEMO',
  );
  assert.equal(statusWord('EPOLICY_ISSUED_DEMO'), 'Issued (demo)');
  assert.equal(
    ePolicyStatus('SIMULATED_CONFIRMED', 'delegated_demo', 'DECLINED'),
    'EPOLICY_CANCELLED_DEMO',
  );
  assert.equal(ePolicyStatus('SIMULATED_CONFIRMED', 'simulated', null), 'NOT_ISSUED');
});

test('insurance stage follows the delegated review', () => {
  const bound = { quoteAccepted: true, paid: true, bound: true };
  assert.equal(insuranceStage({ ...bound, review: 'PENDING' }), 'DELEGATED_REVIEW_PENDING');
  assert.equal(insuranceStage({ ...bound, review: 'DECLINED' }), 'DELEGATED_DECLINED');
  assert.equal(insuranceStage({ ...bound, review: 'ACCEPTED' }), 'INSURER_CONFIRMED_DEMO');
  assert.equal(insuranceStage({ ...bound, review: null }), 'INSURER_CONFIRMED_DEMO');
});

test('the hospital card: pending, confirmed and cancelled after a delegated issue', () => {
  const card = (review: DelegatedReview, issue: { by: string; onBehalfOf: string } | null) =>
    coverCard(
      {
        traveller: { name: 'A B' },
        trip: { startDate: '2026-12-01', endDate: '2026-12-03' },
        matching: true,
        statuses: { insurance: { status: 'DELEGATED_REVIEW_PENDING' } },
        paymentStatus: 'SIMULATED_SUCCEEDED',
        bindStatus: 'SIMULATED_CONFIRMED',
        bindAuthority: 'delegated_demo',
        review,
        issue,
      },
      '2026-12-02',
    );
  const parties = { by: 'Agency', onBehalfOf: 'Insurer' };
  const pending = card('PENDING', parties);
  assert.equal(pending.insurer.status, 'DELEGATED_REVIEW_PENDING');
  assert.equal(pending.ePolicy.status, 'EPOLICY_ISSUED_DEMO');
  assert.equal(card('ACCEPTED', parties).insurer.status, 'SIMULATED_CONFIRMED');
  // The server sends no issuer line for a declined issue: the ePolicy is cancelled.
  const declined = card('DECLINED', null);
  assert.equal(declined.insurer.status, 'DELEGATED_DECLINED');
  assert.equal(declined.ePolicy.status, 'EPOLICY_CANCELLED_DEMO');
  assert.equal('issue' in declined, false);
});

test('a saved wallet card derives its ePolicy status, never trusting the saved copy', () => {
  const base = {
    caseId: 'c',
    reference: 'R',
    kind: 'individual',
    destination: 'Vientiane',
    startDate: '2026-12-01',
    endDate: '2026-12-03',
    travellers: [],
    packageName: null,
    insurerName: null,
    paymentStatus: 'SIMULATED_SUCCEEDED',
    insurerHotline: null,
    synthetic: true,
  } as const;
  const simulator = sanitizeCard({
    ...base,
    insurerStatus: 'SIMULATED_CONFIRMED',
    bindAuthority: 'simulated',
    insurerReview: null,
    ePolicyStatus: 'EPOLICY_ISSUED_DEMO',
  } as unknown as WalletCard);
  assert.equal(simulator.ePolicyStatus, 'NOT_ISSUED');
  const declined = sanitizeCard({
    ...base,
    insurerStatus: 'SIMULATED_CONFIRMED',
    bindAuthority: 'delegated_demo',
    insurerReview: 'DECLINED',
    ePolicyStatus: 'EPOLICY_ISSUED_DEMO',
  } as unknown as WalletCard);
  assert.equal(declined.ePolicyStatus, 'EPOLICY_CANCELLED_DEMO');
  const tampered = sanitizeCard({
    ...base,
    insurerStatus: 'SIMULATED_CONFIRMED',
    bindAuthority: 'delegated_demo',
    insurerReview: 'BOGUS',
    ePolicyStatus: 'NOT_ISSUED',
  } as unknown as WalletCard);
  assert.equal(tampered.insurerReview, null);
  assert.equal(tampered.ePolicyStatus, 'EPOLICY_ISSUED_DEMO');
});
