// Claims contract (ADR-041, migration 035). Types, constants and pure helpers only, so the
// lazy traveller and insurer claim chunks add no runtime dependencies beyond zod-free code.
// Everything here is SYNTHETIC: no claim terms are signed with the Ministry of Finance or any
// insurer, no payout rail exists and nothing pays a claim for real.

/** Feature flag for every claims route and screen (default off, ADR-021). */
export const claimsFlag = 'claims';

/**
 * Three separate tracks, as in every Phase 3 money flow: the traveller's request, the
 * insurer's decision and the (synthetic) money movement. The database trigger
 * `claim_guard` enforces the same moves and actors.
 */
export const claimRequestStatuses = [
  'draft',
  'submitted',
  'needs_info',
  'resubmitted',
  'closed',
  'withdrawn',
] as const;
export type ClaimRequestStatus = (typeof claimRequestStatuses)[number];
export const claimDecisionStatuses = [
  'pending',
  'approved',
  'partially_approved',
  'declined',
] as const;
export type ClaimDecisionStatus = (typeof claimDecisionStatuses)[number];
export const claimMoneyStatuses = [
  'not_started',
  'payout_queued_synthetic',
  'paid_synthetic',
  'failed_synthetic',
] as const;
export type ClaimMoneyStatus = (typeof claimMoneyStatuses)[number];
export const claimOutcomes = ['approved', 'partially_approved', 'declined'] as const;
export type ClaimOutcome = (typeof claimOutcomes)[number];
export const claimSources = ['traveller', 'hospital_billed'] as const;
export type ClaimSource = (typeof claimSources)[number];
/** Who decided: the insurer member's capability at the time (ADR-041). */
export const claimDeciderKinds = ['medical_reviewer', 'claims_handler'] as const;
export type ClaimDeciderKind = (typeof claimDeciderKinds)[number];

/** Money may move only after an approval (also a CHECK on `claims`). */
export const moneyMayMove = (decision: ClaimDecisionStatus) =>
  decision === 'approved' || decision === 'partially_approved';

/** A claim of this type carries medical detail and needs a medical reviewer's decision. */
export const medicalClaimTypes = ['medical'] as const;
export const isMedicalType = (code: string) =>
  (medicalClaimTypes as readonly string[]).includes(code);

export const claimTextMax = 1000;
export const claimPlaceMax = 60;

/** Insurer queue filters. `appeals` lists claims whose appeal awaits a second reviewer. */
export const claimQueues = ['open', 'needs_info', 'decided', 'appeals', 'all'] as const;
export type ClaimQueue = (typeof claimQueues)[number];

export type ClaimTypeOption = {
  code: string;
  label: string;
  requiredDocuments: string[];
  maxDaysToFile: number;
  medical: boolean;
};
export type ClaimOptions = {
  policies: {
    caseId: string;
    reference: string;
    destination: string;
    startDate: string;
    endDate: string;
    insurerName: string;
    currency: string;
    travellers: { index: number; name: string }[];
  }[];
  claimTypes: {
    source: 'approved' | 'synthetic_default';
    versionId: string | null;
    version: number | null;
    types: ClaimTypeOption[];
  };
  /** True when the ADR-023 upload boundary is on for this traveller; else metadata only. */
  uploads: boolean;
  synthetic: true;
};

export type ClaimDocument = {
  id: string;
  document: string;
  mediaType: string;
  byteSize: number;
  uploadId: string | null;
  createdAt: string;
};
export type ClaimMessage = {
  id: string;
  side: 'insurer' | 'traveller';
  kind: 'needs_info' | 'reply';
  body: string;
  createdAt: string;
};
export type ClaimEvent = {
  track: 'request' | 'decision' | 'money' | 'appeal' | 'document';
  status: string;
  createdAt: string;
};
export type ClaimDecision = {
  id: string;
  round: number;
  outcome: ClaimOutcome;
  approvedAmount: number | null;
  reason: string;
  deciderKind: ClaimDeciderKind;
  /** True when the reading insurer member made this decision. Travellers get null. */
  mine: boolean | null;
  createdAt: string;
};
export type ClaimSummary = {
  id: string;
  reference: string;
  caseReference: string;
  claimType: string;
  claimTypeLabel: string;
  insuredLabel: string;
  incidentDate: string;
  /**
   * Null for the traveller on a hospital-billed claim: like the GOP itself (ADR-042), billed
   * amounts are not shown to the traveller until the owner decides otherwise.
   */
  amountClaimed: number | null;
  currency: string;
  requestStatus: ClaimRequestStatus;
  decisionStatus: ClaimDecisionStatus;
  moneyStatus: ClaimMoneyStatus;
  medical: boolean;
  source: ClaimSource;
  /** The guarantee of payment of a hospital-billed claim; for the insurer only, else null. */
  gopReference: string | null;
  appealOpen: boolean;
  updatedAt: string;
};
export type ClaimDetail = ClaimSummary & {
  caseId: string | null;
  claimTypesVersionId: string | null;
  requiredDocuments: string[];
  missingDocuments: string[];
  incidentPlace: string;
  approvedAmount: number | null;
  payoutBank: string;
  payoutLast4: string;
  /**
   * Medical detail: the traveller's own text, or for an insurer medical reviewer. Null with
   * `medicalHidden: true` for a claims handler (ADR-041).
   */
  medicalSummary: string | null;
  medicalHidden: boolean;
  documents: ClaimDocument[];
  messages: ClaimMessage[];
  events: ClaimEvent[];
  decisions: ClaimDecision[];
  appeal: { reason: string; createdAt: string } | null;
  submittedAt: string | null;
  synthetic: true;
};
export type InsurerClaimQueue = {
  items: ClaimSummary[];
  viewer: { medicalReviewer: boolean };
  synthetic: true;
};

/**
 * Hospital-billed claims (migration 040): the GOP invoice satisfies the one required
 * document, and the (synthetic) payee is the hospital. The insert policy checks both values.
 */
export const gopInvoiceDocument = 'Hospital invoice (guarantee of payment)';
export const hospitalPayoutBank = 'Paid to the hospital (synthetic)';
export const hospitalPayoutLast4 = '0000';

/** What the hospital sees of the claim billed on its own GOP: status and decision only. */
export type GopBilledClaim = {
  reference: string;
  requestStatus: ClaimRequestStatus;
  decisionStatus: ClaimDecisionStatus;
  moneyStatus: ClaimMoneyStatus;
  amountClaimed: number;
  approvedAmount: number | null;
  currency: string;
  createdAt: string;
  updatedAt: string;
};
export type GopClaimView = {
  claim: GopBilledClaim | null;
  /** The GOP can be billed now: approved or partly approved, invoice uploaded, no claim yet. */
  canBill: boolean;
  /** The approved limit (minor units of `currency`) when the GOP can be billed. */
  maxAmountMinor: number | null;
  /** The GOP's currency: LAK for every GOP since ADR-071, USD on older ones. */
  currency: string;
  /** Suggested amount: the lower of the invoice and the approved limit. */
  suggestedAmountMinor: number | null;
  synthetic: true;
};

/** Required documents the claim does not yet hold (by label, case-sensitive). */
export function missingDocuments(required: readonly string[], held: readonly string[]) {
  const have = new Set(held);
  return required.filter((d) => !have.has(d));
}

/** First letter and asterisks: what an insurer sees of the insured person's name. */
export function maskName(name: string) {
  const first = name.trim().charAt(0).toUpperCase();
  return (first || '?') + '***';
}

/**
 * Target size of a camera photo before upload: the longest side at most `max` pixels,
 * keeping the aspect ratio; never enlarged. Pure, so it is unit-tested.
 */
export function fitWithin(width: number, height: number, max = 1600) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Bytes of a base64 data URL's payload (for the offline draft size check). */
export function dataUrlBytes(dataUrl: string) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const body = dataUrl.slice(comma + 1);
  const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
  return Math.floor((body.length * 3) / 4) - padding;
}
