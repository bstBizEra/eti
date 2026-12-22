import { z } from 'zod';
import type { InsuranceStage } from './insuranceStage.js';
import type { AuditEvent } from './audit.js';
import type { DelegatedReview, EPolicyStatus } from './insurerStatus.js';

export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Use a valid calendar date');
export const travellerGenders = ['M', 'F', 'X'] as const;
export type TravellerGender = (typeof travellerGenders)[number];
export const travellerSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    nationality: z
      .string()
      .trim()
      .regex(/^[a-zA-Z]{2}$/, 'Use a two-letter nationality code')
      .transform((v) => v.toUpperCase()),
    birthDate: date,
    documentNumber: z.string().trim().min(3).max(40),
    /** As on the travel document: M, F or X. Optional for older drafts; group payment needs it. */
    gender: z.enum(travellerGenders).optional(),
    membershipId: z.uuid().optional(),
  })
  .strict();
const licence = z.object({ number: z.string().trim().min(2).max(80), expiresOn: date }).strict();
const vehicle = licence.extend({
  capacity: z.number().int().min(1).max(1000),
  travellerIds: z.array(z.uuid()).min(1).max(1000),
});
const referenceLabel = z
  .object({ id: z.string().min(1).max(40), lo: z.string().max(160), en: z.string().max(160) })
  .strict();
const placeReference = z
  .object({
    catalogVersion: z.string().min(1).max(80),
    province: referenceLabel,
    district: referenceLabel,
    village: referenceLabel,
  })
  .strict();
// The trip destination is chosen at province and district level; older drafts may carry a village.
const destinationPlaceReference = z
  .object({
    catalogVersion: z.string().min(1).max(80),
    province: referenceLabel,
    district: referenceLabel,
    village: referenceLabel.optional(),
  })
  .strict();
const borderReference = z
  .object({
    catalogVersion: z.string().min(1).max(80),
    id: z.string().min(1).max(40),
    lo: z.string().max(160),
    en: z.string().max(160),
    crossingType: z.string().max(40),
    province: z.string().max(160),
  })
  .strict();
export const applicationSchema = z
  .object({
    kind: z.enum(['individual', 'group']),
    startDate: date,
    endDate: date,
    destination: z
      .string()
      .trim()
      .min(2, 'Enter the destination (at least 2 characters).')
      .max(160),
    destinationPlace: destinationPlaceReference.optional(),
    entryPoint: z.string().trim().min(2).max(160).optional(),
    exitPoint: z.string().trim().min(2).max(160).optional(),
    entryBorder: borderReference.optional(),
    exitBorder: borderReference.optional(),
    travellers: z.array(travellerSchema).max(1000),
    companyLicence: licence.optional(),
    guideLicence: licence.optional(),
    vehicleLicence: licence.extend({ capacity: z.number().int().min(1).max(1000) }).optional(),
    vehicles: z.array(vehicle).min(1).max(1000).optional(),
    itinerary: z
      .array(
        z
          .object({
            date,
            route: z.string().trim().max(300),
            meals: z.string().trim().max(300),
            stay: z.string().trim().max(300),
            stayPlace: placeReference.optional(),
            shopping: z.string().trim().max(300),
          })
          .strict(),
      )
      .max(90),
  })
  .strict();
export type Application = z.infer<typeof applicationSchema>;
export type PlaceReference = z.infer<typeof placeReference>;
export type DestinationPlace = z.infer<typeof destinationPlaceReference>;
export type BorderReference = z.infer<typeof borderReference>;
export type Traveller = z.infer<typeof travellerSchema>;
export type FieldError = { path: string; message: string };
export type Role =
  | 'customer'
  | 'preparer'
  | 'submitter'
  | 'tourism'
  | 'security'
  | 'insurer'
  // Planned portals (Phase 0, migration 014). No case access is granted to these yet.
  | 'admin'
  | 'staff'
  | 'finance'
  | 'hospital'
  | 'gov_ministry'
  | 'gov_department'
  | 'gov_province'
  | 'gov_district'
  | 'border';
export type JurisdictionScope = 'national' | 'province' | 'district' | 'checkpoint';
export type Jurisdiction = {
  scope: JurisdictionScope;
  code: string;
  label: string;
  catalogVersion: string;
};
/** Effective server-side feature flags for the signed-in actor (ADR-021). */
export type FeatureFlags = Record<string, boolean>;
export type Context = { userId: string; tenantId: string; role: Role; name: string };
export const personalProfileSchema = z
  .object({
    displayName: z.string().trim().min(2).max(160),
    contactEmail: z.email().max(254).or(z.literal('')),
    contactPhone: z.string().trim().max(40),
    nationality: z.string().trim().length(2).or(z.literal('')),
  })
  .strict();
export const companyProfileSchema = z
  .object({
    legalName: z.string().trim().min(2).max(160),
    contactEmail: z.email().max(254).or(z.literal('')),
    contactPhone: z.string().trim().max(40),
    registrationReference: z.string().trim().max(80),
  })
  .strict();
export type Profile = {
  kind: 'personal' | 'company';
  version: number;
  details: z.infer<typeof personalProfileSchema> | z.infer<typeof companyProfileSchema> | null;
  updatedAt: string | null;
};
export type CaseSummary = {
  id: string;
  reference: string;
  kind: Application['kind'];
  status: string;
  version: number;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  updatedAt: string;
  /** Insurance progress of the current version; status alone stays READY_FOR_QUOTE until bind. */
  insuranceStage: InsuranceStage;
  /** Place-catalog province id of the destination, when one was chosen (hospital finder default). */
  destinationProvinceId?: string;
};
export type DoubleCover = {
  caseId: string;
  reference: string;
  startDate: string;
  endDate: string;
  /** Traveller names on this trip that the other trip already covers. */
  people: string[];
};
export type CaseDetail = CaseSummary & {
  payload: Application;
  rosterVersion: number;
  /**
   * Version as the traveller reads it: 1 for the first submitted insurance snapshot, counting
   * up with each revision. A draft carries the number it takes when submitted. `version` is
   * the optimistic-locking counter and grows with every saved edit.
   */
  submissionNumber: number;
  snapshotId: string | null;
  snapshotHash: string | null;
  demoBindReady: boolean;
  decisions: { stage: string; outcome: string; reason: string; createdAt: string }[];
  tour: {
    snapshotId: string;
    snapshotHash: string;
    version: number;
    rosterVersion: number | null;
    status: string;
    payload: Application;
    decisions: { stage: string; outcome: string; reason: string; createdAt: string }[];
  } | null;
  insuranceEntry: Pick<Application, 'entryPoint' | 'entryBorder'> | null;
  verification: { token: string; travellerIndex: number; membershipId: string }[];
  quotes: Quote[];
  payments: Payment[];
  /** Insurer and package picked before the quote; a preference, re-checked by the quote. */
  coverChoice: { insurerId: string; productId: string } | null;
  /**
   * `authority` is `delegated_demo` when the demo ePolicy was issued right after payment under
   * delegated insurer authority (`bind.delegated`, migration 059), else `simulated`.
   */
  bind: {
    status: string;
    authority: 'simulated' | 'delegated_demo';
    /** The insurer's review of a delegated issue (D1, 12 Dec 2026); null when not delegated. */
    review: DelegatedReview | null;
  } | null;
  provisional: { status: string; createdAt: string } | null;
  /**
   * The group case's insurer task (migration 011) with the insurer's own answer on the bind
   * version when the insurer workspace (ADR-034) recorded one. `insurerDecides` is true while
   * `insurer.workspace` is on for both the agency and the case's insurer: the agency then
   * cannot pick an outcome
   * itself and only records the insurer's final answer on the case (ADR-034 amendment).
   */
  insurerTask: {
    status: 'PRE_REVIEW_DEMO' | InsurerDecisionOutcome;
    insurerDecides: boolean;
    decidedAt: string | null;
    reason: string | null;
  } | null;
  /**
   * An applied endorsement (ADR-035) changed the roster after the latest TeleTour version,
   * so that approval no longer applies and a new TeleTour version needs review.
   */
  tourNeedsResubmission: boolean;
  /**
   * An open change of this paid individual trip's ePolicy (ADR-103). The paid version stays
   * in force until the new version is paid. `namesOnly`: the trip has started, so only
   * traveller names may change.
   */
  replacement: { namesOnly: boolean } | null;
  /**
   * Premium already held on the trip from earlier paid versions, while the current version
   * is unpaid: the next payment charges only the difference or refunds it (ADR-103).
   */
  credit: { heldMinor: number; currency: string } | null;
  /** Earlier paid versions of this trip whose ePolicy was replaced. */
  replacedVersions: number;
  /**
   * Audit G5: other paid trips that already cover some of these travellers (same nationality,
   * birth date and document number) on overlapping dates. Empty once this version is paid.
   * Advice only: a second cover is allowed.
   */
  doubleCover: DoubleCover[];
  /** First page of the audit trail; GET /cases/:id/audit continues from auditNextCursor. */
  audit: AuditEvent[];
  auditNextCursor: string | null;
  errors: FieldError[];
  imports: ImportBatch[];
  importsNextCursor: string | null;
};
export type ImportBatch = {
  id: string;
  sourceKind: string;
  acceptedCount: number;
  errorCount: number;
  appliedVersion: number | null;
  selectedSourceRows: number[] | null;
  createdAt: string;
};
export type ImportPage = { items: ImportBatch[]; nextCursor: string | null };
export type Quote = {
  id: string;
  insurerId: string;
  productId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  acceptedAt: string | null;
  termsVersion: string;
  synthetic: boolean;
};
export type Payment = {
  id: string;
  quoteId: string;
  status: string;
  /** `credit`: fully paid by the premium the trip already held (ADR-103); no attempt. */
  method: 'card' | 'lao_qr' | 'legacy_demo' | 'credit';
  /** Premium of the version this payment pays. */
  amountMinor: number;
  /** Premium already held from earlier versions, applied as credit (ADR-103). */
  creditMinor: number;
  /** Charged after credit: what attempts collect. */
  chargeMinor: number;
  /** Credit beyond the premium, refunded at settlement (synthetic). */
  refundMinor: number;
  currency: string;
  synthetic: boolean;
  /** Synthetic attempts against this intent (ADR-027), newest first. */
  attempts: PaymentAttempt[];
};
/**
 * One synthetic attempt to pay a payment intent (ADR-027): a LaoQR code or a card
 * authorisation. EXPIRED and FAILED attempts can be followed by a new one; at most one
 * attempt per payment ever succeeds. `qrPayload` is a placeholder no bank app can pay, or
 * the test gateway's QR; null there until the gateway has answered.
 */
export type PaymentAttemptStatus = 'PENDING' | 'EXPIRED' | 'FAILED' | 'SUCCEEDED';
export const paymentAttemptTerminal: readonly PaymentAttemptStatus[] = [
  'EXPIRED',
  'FAILED',
  'SUCCEEDED',
];
export type PaymentAttempt = {
  id: string;
  paymentId: string;
  attemptNo: number;
  method: 'card' | 'lao_qr';
  /** The simulator, or the EASYPOS test gateway (ADR-106). Neither moves money. */
  provider: 'demo-simulator' | 'easypos-sandbox';
  reference: string;
  qrPayload: string | null;
  amountMinor: number;
  currency: string;
  status: PaymentAttemptStatus;
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  /** Server clock when this view was read, so the countdown ignores phone clock skew. */
  serverTime: string;
  /**
   * Money for this payment reached the gateway but could not be used, for example after the
   * code ended (ADR-109): finance is checking it, or has chosen to return it.
   */
  moneyInReview: 'checking' | 'refund' | null;
  synthetic: true;
};
export type InsurerTask = {
  id: string;
  caseReference: string;
  insurerId: string;
  productName: string;
  travellerCount: number;
  amountMinor: number;
  currency: string;
  status: 'PRE_REVIEW_DEMO';
  createdAt: string;
};
/**
 * Insurer workspace (ADR-034, flag `insurer.workspace`). One work item is one insured-set
 * version of a paid group case assigned to this insurer: version 1 is the bind after the
 * synthetic payment, versions 2+ are endorsement requests (for example a roster change).
 * Every decision is a SYNTHETIC demonstration: it binds no cover and issues no ePolicy.
 * Items carry counts and hashes only, never traveller names or document numbers.
 */
export const insurerOutcomes = ['accept', 'decline', 'refer'] as const;
export type InsurerOutcome = (typeof insurerOutcomes)[number];
export type InsurerDecisionOutcome = 'ACCEPTED_DEMO' | 'DECLINED_DEMO' | 'REFERRED_DEMO';
export type InsurerDecision = {
  id: string;
  outcome: InsurerDecisionOutcome;
  reason: string;
  setVersion: number;
  insuredHash: string;
  decidedAt: string;
  synthetic: true;
};
export type InsurerTeletourState =
  'NOT_SUBMITTED' | 'IN_REVIEW' | 'RETURNED' | 'REJECTED' | 'APPROVED';
/** Traveller counts by age on the trip start date; no names or birth dates. */
export type InsurerAgeBands = { under18: number; adult: number; over64: number; unknown: number };
export type InsurerTripFacts = {
  startDate: string;
  endDate: string;
  destination: string;
  ageBands: InsurerAgeBands;
};
export type InsurerWorkItem = {
  /** The task id for a bind, the endorsement id for an endorsement. */
  id: string;
  taskId: string;
  kind: 'bind' | 'endorse';
  caseReference: string;
  insurerId: string;
  productName: string;
  travellerCount: number;
  /** Traveller count of the version before this endorsement; null for a bind. */
  previousTravellerCount: number | null;
  amountMinor: number;
  currency: string;
  setVersion: number;
  /**
   * Which paid ePolicy of the trip this task reviews: 1 for the first, 2 after one replacement
   * (ADR-103). A changed trip stays with its insurer, so the insurer counts its own tasks.
   */
  policyVersion: number;
  insuredHash: string;
  /** When this version reached the insurer. */
  receivedAt: string;
  /**
   * When the response clock starts: for a bind, once TeleTour has approved the trip (the
   * insurer confirms after that approval), else null; for an endorsement, receivedAt.
   */
  clockStartsAt: string | null;
  /** Trip facts copied when the task was queued; null for tasks queued before migration 047. */
  trip: InsurerTripFacts | null;
  /** TeleTour review state of the case's latest TeleTour version (counts and words only). */
  /** An individual trip has no TeleTour; its review is decidable on arrival (migration 084). */
  tripKind: 'group' | 'individual';
  teletour: { state: InsurerTeletourState; version: number | null; approvedAt: string | null };
  /**
   * True for a bind whose demo ePolicy was already issued under delegated insurer authority
   * (`bind.delegated`, migration 059): the insurer reviews after issue, and a decline is an
   * exception (cancel and refund), not a gate. Always false for an endorsement.
   */
  delegatedIssue: boolean;
  /** False once a newer version of the same task exists: it can no longer be decided. */
  current: boolean;
  /** Final decision, else the latest referral, else null. */
  decision: InsurerDecision | null;
  /** Every decision on this version, oldest first. */
  history: InsurerDecision[];
};
/**
 * The insurer's own portfolio at a glance (audit G7): its bind tasks, decisions, premium of
 * accepted cover, claims and refunds. Aggregates only, inside the insurer's tenant; LAK.
 */
export type InsurerPortfolio = {
  binds: { total: number; accepted: number; declined: number; waiting: number };
  /** Premium of accepted binds, all time and in the current Vientiane month. */
  premiumMinor: number;
  premiumMonthMinor: number;
  insuredTravellers: number;
  /** Median minutes from receipt to the first final decision; null before any decision. */
  medianDecisionMinutes: number | null;
  claims: { open: number; approvedMinor: number; paidMinor: number };
  refunds: { awaitingDecision: number; approvedMinor: number };
  /** Claims paid over premium of accepted binds, in percent; null without premium. */
  lossRatioPercent: number | null;
  currency: 'LAK';
  computedAt: string;
  synthetic: true;
};
export type InsurerWorkspace = {
  /** Configurable synthetic response target in minutes (INSURER_SLA_MINUTES). */
  slaMinutes: number;
  serverTime: string;
  items: InsurerWorkItem[];
};
export const insurerDecisionInput = z
  .object({
    taskId: z.string().uuid(),
    setVersion: z.number().int().min(1),
    insuredHash: z.string().min(1).max(128),
    outcome: z.enum(insurerOutcomes),
    reason: z.string().trim().max(500).default(''),
    idempotencyKey: z.string().uuid(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.outcome !== 'accept' && value.reason.length < 5)
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Give a reason of at least 5 characters to decline or refer.',
      });
  });
export type InsurerNetworkFacility = {
  facilityId: string;
  nameEn: string;
  nameLo: string;
  kind: FacilityKind;
  province: FacilityPlace;
  district: FacilityPlace;
  inNetwork: boolean;
};
export type InsurerNetwork = { insurerId: string; items: InsurerNetworkFacility[] };
/**
 * In-app notifications (ADR-022). Informational only: a notification never approves,
 * pays for, binds or confirms anything. Text is chosen by `titleKey` on the client;
 * `params` carries display values only (the case reference), never personal data.
 */
export const notificationKinds = [
  'application.submitted',
  'quote.offered',
  'insurer.prereview.queued',
  // A hospital recorded a synthetic visit notice (ADR-038). Never a claim or guarantee.
  'hospital.notice.recorded',
  // TeleTour upgrade (ADR-036, migration 030); written by database functions only.
  'teletour.returned',
  'teletour.rejected',
  'teletour.approved',
  // The insurer's members learn of a new pre-review task (ADR-092, migration 076).
  'insurer.prereview.assigned',
  // Core state changes (ADR-094, migration 077), written by notify_event only.
  'claim.submitted',
  'claim.info.requested',
  'claim.decided',
  'claim.paid',
  'gop.submitted',
  'gop.info.requested',
  'gop.decided',
  'refund.submitted',
  'refund.decided',
  'refund.paid',
  'support.replied',
  'support.status',
  'sos.acknowledged',
  'sos.resolved',
  'policy.issued',
  'bind.accepted',
  'bind.declined',
  'approval.setting.pending',
  'approval.admin.pending',
  // Contacts were published by one admin alone (ADR-060); the other admins are told (ADR-097).
  'setting.contacts.published',
  // The purchaser learns a synthetic payment succeeded or an attempt was declined (G8, ADR-104).
  'payment.succeeded',
  'payment.failed',
  // Operations admins learn that a background job failed (ADR-098, migration 080). Staff only:
  // written by ops_job_failed, never to a traveller, so the native app does not list them.
  'ops.job.failed.rollup',
  'ops.job.failed.delivery',
  'ops.delivery.exhausted',
] as const;
export type NotificationKind = (typeof notificationKinds)[number];
export type NotificationItem = {
  id: string;
  kind: NotificationKind;
  titleKey: `notifications.${NotificationKind}`;
  params: { reference?: string };
  caseId: string | null;
  createdAt: string;
  readAt: string | null;
};
export type NotificationPage = {
  items: NotificationItem[];
  nextCursor: string | null;
  unread: number;
};
/**
 * Upload storage boundary (ADR-023). Files are private: the API stores them under a random
 * key, never under the client's file name, and serves them only to actors that row-level
 * security lets see the row, only after the scanner marks them CLEAN.
 */
export const uploadPurposes = ['licence', 'supporting_document'] as const;
export type UploadPurpose = (typeof uploadPurposes)[number];
export const uploadMediaTypes = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type UploadMediaType = (typeof uploadMediaTypes)[number];
/** 10 MiB. Repeated by a CHECK in migration 017. */
export const uploadMaxBytes = 10 * 1024 * 1024;
export type UploadScanStatus = 'PENDING' | 'CLEAN' | 'REJECTED';
export type UploadItem = {
  id: string;
  purpose: UploadPurpose;
  mediaType: UploadMediaType;
  byteSize: number;
  sha256: string;
  scanStatus: UploadScanStatus;
  caseId: string | null;
  uploadedByMe: boolean;
  createdAt: string;
};
/**
 * Family and friends profiles, "My people" (ADR-026, migration 020). A saved person is an
 * insured candidate kept by the signed-in purchaser; the purchaser is always the signed-in
 * account. Copying a person into a draft copies the details: the draft stays the source of
 * truth for the case. Age is derived from the birth date, never stored.
 */
export const personRelationships = [
  'self',
  'spouse_partner',
  'child',
  'parent',
  'sibling',
  'friend',
  'other',
] as const;
export type PersonRelationship = (typeof personRelationships)[number];
/** Saved people per purchaser and workspace. */
export const savedPeopleLimit = 50;
/** Claim links: adults only, single use, short lived. */
export const adultAge = 18;
export const claimLinkHours = 72;
/** Whole years on `today` (both YYYY-MM-DD), or null for an invalid date. */
export function ageOn(birthDate: string, today: string): number | null {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate),
    n = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!b || !n) return null;
  const [by, bm, bd] = b.slice(1).map(Number),
    [ny, nm, nd] = n.slice(1).map(Number);
  const age = ny - by - (nm < bm || (nm === bm && nd < bd) ? 1 : 0);
  return age >= 0 ? age : null;
}
/** Counts of travellers by age on `day` (the trip start): no names or birth dates leave. */
export function ageBandsOn(travellers: { birthDate: string }[], day: string): InsurerAgeBands {
  const bands: InsurerAgeBands = { under18: 0, adult: 0, over64: 0, unknown: 0 };
  for (const { birthDate } of travellers) {
    const age = ageOn(birthDate, day);
    if (age === null) bands.unknown += 1;
    else if (age < 18) bands.under18 += 1;
    else if (age > 64) bands.over64 += 1;
    else bands.adult += 1;
  }
  return bands;
}
export const personDetailsSchema = z
  .object({
    relationship: z.enum(personRelationships),
    name: travellerSchema.shape.name,
    nationality: travellerSchema.shape.nationality,
    birthDate: date.refine(
      (value) => value >= '1900-01-01' && value <= new Date().toISOString().slice(0, 10),
      'Use a birth date that is not in the future',
    ),
    documentNumber: travellerSchema.shape.documentNumber,
    /** As on the travel document, so a copy into a trip needs no second choice (H5). */
    gender: travellerSchema.shape.gender,
  })
  .strict();
export const personCreateSchema = personDetailsSchema;
/** An edit leaves the stored document number unchanged when `documentNumber` is omitted. */
export const personUpdateSchema = personDetailsSchema
  .extend({
    documentNumber: travellerSchema.shape.documentNumber.optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export const personCopySchema = z
  .object({ ids: z.array(z.uuid()).min(1).max(savedPeopleLimit) })
  .strict();
export const personClaimSchema = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Use the full claim link') })
  .strict();
export type PersonClaimState =
  | { status: 'none' }
  | { status: 'link_active'; expiresAt: string }
  | { status: 'claimed'; claimedAt: string };
/** What the list and edit screens need. The document number is masked to its last 3 characters. */
export type SavedPerson = {
  id: string;
  relationship: PersonRelationship;
  name: string;
  nationality: string;
  birthDate: string;
  gender?: TravellerGender;
  age: number | null;
  documentHint: string;
  version: number;
  updatedAt: string;
  claim: PersonClaimState;
};
export type SavedPeoplePage = { items: SavedPerson[]; limit: number };
/** Shown once to the purchaser; only the token's hash is stored. */
export type PersonClaimLink = { token: string; expiresAt: string };
/** Redemption records intent only: no policy or case access is granted (ADR-012 PENDING). */
export type PersonClaimResult = { status: 'CLAIM_RECORDED'; accessGranted: false };
/**
 * Hospital finder directory (ADR-029, migration 021). Reference data, not tenant data.
 * `insurerNetworks` is a placeholder with no verified meaning: a listing never says a
 * facility is covered or in a network. `verifiedOn` null means the row is unverified.
 */
export const facilityKinds = ['hospital', 'clinic'] as const;
export type FacilityKind = (typeof facilityKinds)[number];
export const facilityInput = z
  .object({
    nameEn: z.string().trim().min(1).max(160),
    nameLo: z.string().trim().min(1).max(160),
    kind: z.enum(facilityKinds),
    provinceId: z.string().regex(/^\d{1,4}$/),
    districtId: z.string().regex(/^\d{1,6}$/),
    address: z.string().trim().max(300).default(''),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9 ()-]{2,23}$/, 'Use digits, spaces and + - ( ) only.')
      .nullable()
      .default(null),
    openingHours: z.string().trim().max(200).default(''),
    /** The same hours in Lao (ADR-086); empty shows the English line. */
    openingHoursLo: z.string().trim().max(200).default(''),
    emergency24h: z.boolean().default(false),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    insurerNetworks: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    source: z.string().trim().min(1).max(200),
    verifiedOn: z.iso.date().nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict()
  .refine((v) => (v.latitude === null) === (v.longitude === null), {
    path: ['latitude'],
    message: 'Give both latitude and longitude, or neither.',
  });
export type FacilityInput = z.input<typeof facilityInput>;
export type FacilityPlace = { id: string; en: string; lo: string };
export type Facility = {
  id: string;
  nameEn: string;
  nameLo: string;
  kind: FacilityKind;
  province: FacilityPlace;
  district: FacilityPlace;
  address: string;
  phone: string | null;
  openingHours: string;
  openingHoursLo: string;
  emergency24h: boolean;
  latitude: number | null;
  longitude: number | null;
  insurerNetworks: string[];
  /**
   * Insurer workspace only (ADR-034, flag `insurer.workspace`): names of the actor's trip
   * insurers that marked this facility in their demonstration network. Not verified cover.
   */
  demoNetworks?: string[];
  source: string;
  verifiedOn: string | null;
  active: boolean;
  updatedAt: string;
};
export type FacilityDirectory = {
  catalogVersion: string;
  provinces: FacilityPlace[];
  province: string | null;
  items: Facility[];
};
/**
 * Offline policy wallet (ADR-028). One card per case that reached a demonstration payment or
 * insurer outcome. Deliberately minimal: traveller names only, never document numbers or
 * birth dates, so the client can keep a copy on the phone for offline use.
 */
export type WalletCard = {
  caseId: string;
  reference: string;
  /** Individual trip or group tour: picks the delegated-issue wording (after payment / after TeleTour approval). */
  kind: 'individual' | 'group';
  destination: string;
  startDate: string;
  endDate: string;
  /**
   * Traveller names with their verification QR token (existing verification handle), if
   * prepared. A traveller an approved refund removed is `cancelled` and has no token.
   */
  travellers: { name: string; verificationToken: string | null; cancelled: boolean }[];
  /** An approved refund cancelled the whole trip: no QR is shown (retest R1, 16 Dec 2026). */
  cancelled: boolean;
  packageName: string | null;
  insurerName: string | null;
  /** Payment status as recorded (e.g. SIMULATED_SUCCEEDED), or null when none. */
  paymentStatus: string | null;
  /** Demonstration insurer outcome (bind status), or null while awaiting it. */
  insurerStatus: string | null;
  /**
   * Who recorded the bind: `delegated_demo` when the demo ePolicy was issued under delegated
   * insurer authority (migration 059), `simulated` for the simulator, null while awaiting it.
   * Decides which demonstration wording the wallet shows; never coverage.
   */
  bindAuthority: 'simulated' | 'delegated_demo' | null;
  /**
   * The insurer's review of a delegated issue (D1, 12 Dec 2026): PENDING until it accepts or
   * declines; null when the bind was not delegated. Shown through `insurerStatusCode`.
   */
  insurerReview: DelegatedReview | null;
  /**
   * eTravel ePolicy status: EPOLICY_ISSUED_DEMO under delegated authority (cancelled on an
   * insurer decline), else NOT_ISSUED. Always a demonstration record, never coverage (ADR-011).
   */
  ePolicyStatus: EPolicyStatus;
  /** Insurer emergency hotline; null until an insurer contract provides one. */
  insurerHotline: string | null;
  /** True for every card while the runtime is synthetic: no coverage exists. */
  synthetic: true;
};
export type WalletPayload = { generatedAt: string; cards: WalletCard[] };
