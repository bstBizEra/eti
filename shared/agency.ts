import { z } from 'zod';
import { travellerSchema, type TravellerGender } from './contracts.js';

// Agency workspace (ADR-035, flag `agency.workspace`). Everything here is SYNTHETIC: a stage
// is a demonstration state, a commission figure is an estimate under a placeholder rate and
// no money moves, and a licence record is never ministry verification (ADR-005).

/** Placeholder commission rate in basis points. PENDING: real rates need an agency agreement. */
export const demoCommissionRateBps = 1000;

export const agencyStages = [
  'draft',
  'submitted',
  'awaiting_payment',
  'paid',
  'insurer_decision',
] as const;
export type AgencyStage = (typeof agencyStages)[number];

/**
 * Roster state of a group case:
 * editable (draft), locked (submitted version), endorsement_pending (a change awaits the
 * insurer), endorsement_ready (the insurer accepted a change; the agency can apply it),
 * review_needed (an applied change needs a new TeleTour version and review).
 */
export type RosterStatus =
  'editable' | 'locked' | 'endorsement_pending' | 'endorsement_ready' | 'review_needed';

export type AgencyCaseItem = {
  id: string;
  reference: string;
  kind: 'individual' | 'group';
  stage: AgencyStage;
  version: number;
  rosterVersion: number;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  /** Group cases only; null for an individual trip. */
  rosterStatus: RosterStatus | null;
  /** A paid insurer task exists for the current version, so a roster change can be asked. */
  insurerTask: boolean;
  updatedAt: string;
};

export type AgencyCommissionLine = {
  caseId: string;
  reference: string;
  paidAmountMinor: number;
  currency: string;
  estimateMinor: number;
};

export type AgencyLicence = {
  /** Never VERIFIED here: licence uploads and typed numbers are not ministry verification. */
  status: 'MISSING' | 'RECORDED_UNVERIFIED' | 'UPLOADED_UNVERIFIED';
  /** Last characters of the latest typed company licence number, if any. */
  companyLicenceEnding: string | null;
  companyLicenceExpiresOn: string | null;
  uploadedFiles: number;
};

export type AgencyWorkspace = {
  counts: Record<AgencyStage, number>;
  total: number;
  items: AgencyCaseItem[];
  commission: {
    rateBps: number;
    currency: string | null;
    totalEstimateMinor: number;
    lines: AgencyCommissionLine[];
    synthetic: true;
    noMoneyMoves: true;
  };
  licence: AgencyLicence;
  canSubmit: boolean;
};

export const agencyWorkspaceQuery = z
  .object({
    stage: z.enum(['all', ...agencyStages]).default('all'),
    kind: z.enum(['all', 'individual', 'group']).default('all'),
    q: z.string().trim().max(40).default(''),
  })
  .strict();

export type EndorsementRequestStatus =
  'pending' | 'referred' | 'accepted' | 'declined' | 'superseded' | 'applied';

export type AgencyEndorsement = {
  id: string;
  setVersion: number;
  travellerCount: number;
  previousTravellerCount: number;
  insuredHash: string;
  createdAt: string;
  status: EndorsementRequestStatus;
  /** The insurer's reason for a decline or referral; empty for an acceptance. */
  reason: string;
  decidedAt: string | null;
  /** Names added and removed compared with the case roster when it was read. */
  added: string[];
  removed: string[];
  appliedAt: string | null;
  canApply: boolean;
};

export type AgencyEndorsements = {
  caseId: string;
  reference: string;
  caseVersion: number;
  rosterVersion: number;
  travellers: {
    name: string;
    nationality: string;
    birthDate: string;
    documentNumber: string;
    gender?: TravellerGender;
  }[];
  /** Why a change cannot be asked now, or null when it can. */
  blocked: null | 'NOT_BOUND' | 'BIND_NOT_ACCEPTED' | 'ROLE';
  requests: AgencyEndorsement[];
  /** Applied changes, newest first. */
  applied: { endorsementId: string; toCaseVersion: number; appliedAt: string }[];
  reviewRequired: boolean;
};

export const agencyEndorsementInput = z
  .object({
    travellers: z.array(travellerSchema).min(1).max(1000),
    idempotencyKey: z.uuid(),
  })
  .strict();

export const agencyApplyInput = z
  .object({ expectedCaseVersion: z.number().int().positive(), idempotencyKey: z.uuid() })
  .strict();

export const agencyRosterCopyInput = z
  .object({
    sourceCaseId: z.uuid(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

export type AgencyApplyResult = {
  caseId: string;
  caseVersion: number;
  rosterVersion: number;
  snapshotId: string;
  insuredHash: string;
  reviewRequired: boolean;
  synthetic: true;
  noCoverage: true;
};

/** Estimate in minor units, rounded down. A demonstration figure, never a payout. */
export const commissionEstimate = (amountMinor: number, rateBps = demoCommissionRateBps) =>
  Math.floor((amountMinor * rateBps) / 10000);
