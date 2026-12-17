// Refund and cancel (ADR-040, migration 034). Contracts shared by the API and the screens.
// Every estimate, insurer decision and money state here is SYNTHETIC: no real payment is
// returned, no cover is cancelled and no signed refund terms exist yet (PENDING: Ministry of
// Finance and insurers; payment provider refund API).
import { z } from 'zod';
import type { RefundEstimate, RefundTable } from './rules.js';

/** Feature flag for every refund route and screen (default off, ADR-021). */
export const refundFlag = 'refund.cancel';

export const refundReasons = [
  'traveller_cancel',
  'illness_or_injury',
  'visa_or_entry_refused',
  'permit_rejected',
  'other',
] as const;
export type RefundReasonCode = (typeof refundReasons)[number];
export const proofKinds = [
  'rejection_letter',
  'medical_certificate',
  'booking_change',
  'other',
] as const;
export type ProofKind = (typeof proofKinds)[number];

export const requestStatuses = ['draft', 'submitted', 'withdrawn', 'closed'] as const;
export type RefundRequestStatus = (typeof requestStatuses)[number];
export const decisionStatuses = ['pending', 'approved', 'partially_approved', 'declined'] as const;
export type RefundDecisionStatus = (typeof decisionStatuses)[number];
export const moneyStatuses = [
  'not_started',
  'refund_queued_synthetic',
  'refunded_synthetic',
  'failed_synthetic',
] as const;
export type RefundMoneyStatus = (typeof moneyStatuses)[number];

/** Only a permit rejection uses its own percentage; every other reason is a cancellation. */
export const estimateReason = (reason: RefundReasonCode) =>
  reason === 'permit_rejected' ? 'permit_rejected' : 'traveller_cancel';

export const refundCreateInput = z
  .object({
    scope: z.enum(['trip', 'people']),
    /** Membership ids of the paid version's insured people; required for `people`. */
    people: z.array(z.uuid()).max(1000).default([]),
    reason: z.enum(refundReasons),
    proofKind: z.enum(proofKinds).nullable().default(null),
    /** An upload (ADR-023) linked to the same case; only while `platform.uploads` is on. */
    proofUploadId: z.uuid().nullable().default(null),
    idempotencyKey: z.uuid(),
  })
  .strict();
export type RefundCreateInput = z.input<typeof refundCreateInput>;

export const refundDecisionInput = z
  .object({
    outcome: z.enum(['approve', 'partial', 'decline']),
    /** Partial approvals only: less than the estimate, more than zero. */
    amountMinor: z.number().int().min(1).optional(),
    reason: z.string().trim().min(5).max(500).optional(),
  })
  .strict();

export const refundMoneyInput = z.object({ action: z.enum(['queue', 'succeed', 'fail']) }).strict();

/** The estimate as recorded with the request: never recomputed after confirm. */
export type RefundEstimateRecord = RefundEstimate & {
  cancelledOn: string;
  travelStart: string;
  reason: 'traveller_cancel' | 'permit_rejected';
  /** The share of the premium for the selected people (whole premium for the trip). */
  basis: { premium: number; travellers: number; selected: number };
  table: RefundTable;
};

export type RefundItem = {
  id: string;
  reference: string;
  caseReference: string;
  caseKind: 'individual' | 'group';
  openedVia: 'traveller' | 'agency' | 'permit_rejection';
  scope: 'trip' | 'people';
  travellerCount: number;
  selectedCount: number;
  /** Requesting side only; the insurer and operations never receive membership ids. */
  selectedPeople: string[] | null;
  reason: RefundReasonCode;
  proofKind: ProofKind | null;
  proofAttached: boolean;
  ruleSource: 'approved' | 'synthetic_default';
  ruleVersionId: string | null;
  ruleVersion: number | null;
  estimate: RefundEstimateRecord;
  premiumMinor: number;
  basisMinor: number;
  estimatePercent: number;
  estimateMinor: number;
  currency: string;
  /** Set version of the roster change (ADR-034) a partial group cancellation asked for. */
  endorsementSetVersion: number | null;
  request: RefundRequestStatus;
  decision: RefundDecisionStatus;
  decisionReason: string | null;
  approvedMinor: number | null;
  money: RefundMoneyStatus;
  moneyReference: string | null;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  moneyAt: string | null;
  synthetic: true;
};

export type RefundBlock = 'ROLE' | 'NOT_PAID' | 'OPEN_REQUEST' | 'REFUNDED' | null;

/** What the requester's "Cancel or refund" screen needs for one case. */
export type RefundCaseView = {
  caseId: string;
  caseReference: string;
  caseKind: 'individual' | 'group';
  policy: {
    premiumMinor: number;
    currency: string;
    startDate: string;
    endDate: string;
    insurerId: string;
    travellers: { membershipId: string; name: string }[];
  } | null;
  rule: {
    source: 'approved' | 'synthetic_default';
    versionId: string | null;
    version: number | null;
  };
  blocked: RefundBlock;
  uploadsEnabled: boolean;
  items: RefundItem[];
  synthetic: true;
  noRealPayment: true;
};

export type RefundList = { items: RefundItem[]; synthetic: true; noRealPayment: true };
