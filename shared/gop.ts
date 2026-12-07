// Hospital guarantee of payment (GOP) contract (ADR-042, migration 036). Shared by the API
// and the lazy GOP screens. No runtime dependencies, so web chunks do not pull in zod.
//
// SYNTHETIC ONLY. A GOP here is never a real guarantee, payment promise or claim payment:
// no hospital billing agreement, insurer GOP authority or limits exist yet (ADR-042 PENDING).
import type { GopThresholds } from './rules.js';

/** Feature flag for every GOP route and screen (default off, ADR-021). The hospital screens
 * also need `portal.hospital`. */
export const gopFlag = 'gop';

export const gopUrgencies = ['emergency', 'planned'] as const;
export type GopUrgency = (typeof gopUrgencies)[number];

/** Coarse synthetic category only: there is no free-text diagnosis anywhere. */
export const gopCategories = [
  'accident_injury',
  'acute_illness',
  'infection',
  'surgical_procedure',
  'observation',
  'other',
] as const;
export type GopCategory = (typeof gopCategories)[number];

export const gopDocumentKinds = [
  'admission_note',
  'cost_estimate',
  'medical_report',
  'invoice',
  'other',
] as const;
export type GopDocumentKind = (typeof gopDocumentKinds)[number];

export const gopRequestStatuses = [
  'draft',
  'submitted',
  'info_requested',
  'resubmitted',
  'closed',
  'withdrawn',
] as const;
export type GopRequestStatus = (typeof gopRequestStatuses)[number];
export const gopDecisionStatuses = [
  'pending',
  'approved',
  'partially_approved',
  'declined',
] as const;
export type GopDecisionStatus = (typeof gopDecisionStatuses)[number];
export type GopInvoiceStatus = 'none' | 'invoice_uploaded' | 'reconciled_synthetic';
export type GopReviewTier = 'standard' | 'review' | 'senior';
export type GopEventKind =
  | 'created'
  | 'submitted'
  | 'info_requested'
  | 'resubmitted'
  | 'approved'
  | 'partially_approved'
  | 'declined'
  | 'withdrawn'
  | 'invoice_uploaded'
  | 'reconciled'
  | 'closed'
  | 'message';

export const gopLimits = {
  /**
   * Estimated cost and invoice, in kip minor units (1/100 kip; ADR-071): LAK 1,000 to
   * LAK 10,000,000,000. GOPs made before migration 062 stay in US cents with currency USD.
   */
  minMinor: 100_000,
  maxMinor: 1_000_000_000_000,
  admissionPastDays: 30,
  messageMax: 500,
  reasonMax: 300,
  labelMax: 60,
  documentsMax: 10,
} as const;

/** Decision target hours for a request of this urgency under a thresholds rule. */
export const gopSlaHours = (rule: GopThresholds, urgency: GopUrgency) =>
  urgency === 'emergency' ? rule.emergencySlaHours : rule.decisionSlaHours;

/**
 * Review tier for an estimate (minor units of `currency`) under a thresholds rule (whole units
 * of the rule's currency): below `autoReviewBelow` the standard queue, at or above
 * `seniorReviewAbove` senior review, else full review. A tier routes work; it never approves
 * anything by itself. A rule approved in USD before ADR-071 is compared to a kip estimate at
 * the published USD rate (kip per dollar); without one the request goes to senior review.
 */
export function gopReviewTier(
  rule: GopThresholds,
  estimatedMinor: number,
  currency: GopCurrency = 'LAK',
  lakPerUsd: number | null = null,
): GopReviewTier {
  let factor = 1;
  if (rule.currency !== currency) {
    if (!lakPerUsd || lakPerUsd <= 0) return 'senior';
    factor = rule.currency === 'USD' ? lakPerUsd : 1 / lakPerUsd;
  }
  if (estimatedMinor >= rule.seniorReviewAbove * 100 * factor) return 'senior';
  if (estimatedMinor < rule.autoReviewBelow * 100 * factor) return 'standard';
  return 'review';
}

/** LAK for every new GOP; USD only on requests made before migration 062. */
export type GopCurrency = 'LAK' | 'USD';

export type GopSla = {
  /** `waiting_hospital` while information is requested (the insurer clock is paused). */
  state: 'running' | 'overdue' | 'waiting_hospital' | 'decided' | 'not_submitted' | 'stopped';
  dueAt: string | null;
  hours: number | null;
  ruleSource: 'approved' | 'synthetic_default' | null;
  ruleVersionId: string | null;
  ruleVersion: number | null;
};

export type GopDocument = {
  id: string;
  kind: GopDocumentKind;
  uploadId: string | null;
  referenceLabel: string | null;
  mediaType: string | null;
  byteSize: number | null;
  createdAt: string;
};

export type GopEvent = {
  id: string;
  kind: GopEventKind;
  side: 'hospital' | 'insurer';
  /** Decrypted message text for `message` events, shown only to the hospital and insurer. */
  message: string | null;
  createdAt: string;
};

/** A request as the hospital or the routed insurer sees it. */
export type GopRequest = {
  id: string;
  reference: string;
  facility: { id: string; nameEn: string; nameLo: string };
  admissionDate: string;
  urgency: GopUrgency;
  category: GopCategory;
  estimatedCostMinor: number;
  currency: GopCurrency;
  requestStatus: GopRequestStatus;
  decisionStatus: GopDecisionStatus;
  invoiceStatus: GopInvoiceStatus;
  reviewTier: GopReviewTier | null;
  approvedLimitMinor: number | null;
  decisionReason: string | null;
  decidedAt: string | null;
  dischargeDate: string | null;
  invoiceAmountMinor: number | null;
  reconciledAmountMinor: number | null;
  sla: GopSla;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documents: GopDocument[];
  events: GopEvent[];
  synthetic: true;
  notAGuarantee: true;
};

export type GopList = { items: GopRequest[]; serverTime: string; synthetic: true };

/** What the traveller sees: status only, no medical category, amounts, documents or text. */
export type GopTravellerItem = {
  id: string;
  reference: string;
  facility: { nameEn: string; nameLo: string };
  admissionDate: string;
  dischargeDate: string | null;
  requestStatus: Exclude<GopRequestStatus, 'draft'>;
  outcome: 'pending' | 'approved' | 'declined';
  submittedAt: string;
  decidedAt: string | null;
  updatedAt: string;
};
export type GopTravellerList = { items: GopTravellerItem[]; synthetic: true; notAGuarantee: true };

/** SLA state at `now` (ms) for a request. */
export function gopSlaState(
  r: Pick<GopRequest, 'requestStatus' | 'decisionStatus'> & { dueAt: string | null },
  now: number,
): GopSla['state'] {
  if (r.decisionStatus !== 'pending') return 'decided';
  if (r.requestStatus === 'draft') return 'not_submitted';
  if (r.requestStatus === 'withdrawn' || r.requestStatus === 'closed') return 'stopped';
  if (r.requestStatus === 'info_requested') return 'waiting_hospital';
  return r.dueAt && Date.parse(r.dueAt) < now ? 'overdue' : 'running';
}

/**
 * Admission dates a guarantee request may use: within the API's past-days limit and inside
 * the checked trip, never before its first day or after its last (UX test 2026-12-06,
 * finding 3). Dates are Vientiane calendar days as YYYY-MM-DD, which compare as text.
 */
export function admissionWindow(
  trip: { startDate: string; endDate: string } | null,
  today: string,
  earliest: string,
) {
  const minAdmission = trip && trip.startDate > earliest ? trip.startDate : earliest;
  const maxAdmission = trip && trip.endDate < today ? trip.endDate : today;
  return { minAdmission, maxAdmission };
}
