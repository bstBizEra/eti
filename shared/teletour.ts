import type { Application, FieldError } from './contracts.js';

// TeleTour contract upgrade (ADR-036, flag `teletour.v2`). Shared by API and client.
// Everything here is a demonstration: no stage, contract or QR is a government permit.

export const teletourFlag = 'teletour.v2';

export const stageOrders = ['tourism_then_security', 'security_then_tourism', 'parallel'] as const;
export type StageOrder = (typeof stageOrders)[number];
export const stageOrderNames: Record<StageOrder, string> = {
  tourism_then_security: 'Tourism first, then Public security',
  security_then_tourism: 'Public security first, then Tourism',
  parallel: 'Tourism and Public security in parallel',
};
export const insuranceGates = ['advisory', 'paid_before_submit'] as const;
export const insuranceGateNames: Record<(typeof insuranceGates)[number], string> = {
  advisory: 'Advisory: reviewers see whether the group insurance is paid',
  paid_before_submit:
    'Paid first: TeleTour can be submitted only after the group insurance is paid',
};
export type ReviewStage = 'tourism' | 'security';

/** Review configuration. Real values await ADR-004 (order, SLA) and ADR-017 (insurance gate). */
export type ReviewPolicy = {
  id: string;
  stageOrder: StageOrder;
  tourismSlaHours: number;
  securitySlaHours: number;
  passportMarginDays: number;
  insuranceGate: 'advisory' | 'paid_before_submit';
  decisionStatus: 'PENDING_ADR_004' | 'ACCEPTED';
  /** ADR-100: whether every plan day needs meals and shopping (route and stay always do). */
  requireMeals: boolean;
  requireShopping: boolean;
};

/** The daily-plan fields a TeleTour submission needs under a policy (ADR-100). */
export type DayFieldRule = Pick<ReviewPolicy, 'requireMeals' | 'requireShopping'>;
/** Route and accommodation only: the rule every version already sent satisfies. */
export const baseDayFieldRule: DayFieldRule = { requireMeals: false, requireShopping: false };

/**
 * Licences this agency declared on its earlier TeleTour versions, newest first (M3), so a
 * new tour starts from them instead of retyping. Declarations only, never verified.
 */
export type RecentLicences = {
  company: { number: string; expiresOn: string } | null;
  guides: { number: string; expiresOn: string }[];
};

/** Fields a reviewer may pin a return comment to, optionally with a row index (itinerary.2). */
export const commentFields = [
  'startDate',
  'endDate',
  'destination',
  'travellers',
  'entryPoint',
  'exitPoint',
  'companyLicence',
  'guideLicence',
  'vehicles',
  'itinerary',
] as const;
export type CommentField = (typeof commentFields)[number];
export const commentFieldPattern =
  /^(startDate|endDate|destination|travellers|entryPoint|exitPoint|companyLicence|guideLicence|vehicles|itinerary)(\.[0-9]{1,3})?$/;
export const commentFieldLabels: Record<CommentField, string> = {
  startDate: 'Start date',
  endDate: 'End date',
  destination: 'Destination',
  travellers: 'Traveller roster',
  entryPoint: 'Entry checkpoint',
  exitPoint: 'Exit checkpoint',
  companyLicence: 'Company licence',
  guideLicence: 'Guide licence',
  vehicles: 'Vehicles and assignments',
  itinerary: 'Daily travel plan',
};
export const commentFieldLabel = (field: string) => {
  const [base, index] = field.split('.');
  const label = commentFieldLabels[base as CommentField] ?? field;
  return index === undefined ? label : `${label} · ${Number(index) + 1}`;
};

export type ReadinessId =
  | 'roster'
  | 'tripDates'
  | 'route'
  | 'licences'
  | 'vehicles'
  | 'itinerary'
  | 'passportValidity'
  | 'insurance';
export type ReadinessItem = {
  id: ReadinessId;
  /** ready: satisfied; blocked: stops submit; advisory: shown, does not stop submit. */
  state: 'ready' | 'blocked' | 'advisory';
  /** English reasons (translated on the client); never field values or identity data. */
  reasons: string[];
};
export const readinessLabels: Record<ReadinessId, string> = {
  roster: 'Traveller roster complete',
  tripDates: 'Trip dates valid',
  route: 'Entry and exit checkpoints declared',
  licences: 'Company and guide licences declared',
  vehicles: 'Vehicles declared and every traveller assigned',
  itinerary: 'Itinerary complete for every day',
  passportValidity: 'Passports valid beyond the trip',
  insurance: 'Group insurance paid (demonstration)',
};

const bucket = (path: string): ReadinessId => {
  const head = path.split('.')[0];
  if (head === 'travellers') return 'roster';
  if (['entryPoint', 'exitPoint', 'entryBorder', 'exitBorder'].includes(head)) return 'route';
  if (['companyLicence', 'guideLicence'].includes(head)) return 'licences';
  if (['vehicles', 'vehicleLicence'].includes(head)) return 'vehicles';
  if (head === 'itinerary') return 'itinerary';
  return 'tripDates';
};

/**
 * The readiness checklist for one TeleTour version. `errors` are the submission checks
 * (validateSubmission) for the same payload, so the checklist and the submit guard agree.
 * Passport expiry is not stored in the roster (identity data minimisation), so passport
 * validity is a declaration by the agency against the policy margin.
 */
export function teletourReadiness(input: {
  payload: Application;
  errors: FieldError[];
  today: string;
  insurancePaid: boolean;
  passportValidityDeclared: boolean;
  policy: Pick<ReviewPolicy, 'passportMarginDays' | 'insuranceGate'>;
}): ReadinessItem[] {
  const { payload: p } = input;
  const reasons: Record<ReadinessId, string[]> = {
    roster: [],
    tripDates: [],
    route: [],
    licences: [],
    vehicles: [],
    itinerary: [],
    passportValidity: [],
    insurance: [],
  };
  for (const error of input.errors) {
    const list = reasons[bucket(error.path)];
    if (!list.includes(error.message)) list.push(error.message);
  }
  if (p.startDate < input.today) reasons.tripDates.push('The trip must start today or later.');
  if (!input.passportValidityDeclared)
    reasons.passportValidity.push(
      `Confirm every passport is valid at least ${input.policy.passportMarginDays} days after the trip ends.`,
    );
  const insuranceReasons = input.insurancePaid ? [] : ['Group insurance is not paid yet.'];
  const items = (Object.keys(reasons) as ReadinessId[])
    .filter((id) => id !== 'insurance')
    .map<ReadinessItem>((id) => ({
      id,
      state: reasons[id].length ? 'blocked' : 'ready',
      reasons: reasons[id],
    }));
  items.push({
    id: 'insurance',
    state: input.insurancePaid
      ? 'ready'
      : input.policy.insuranceGate === 'paid_before_submit'
        ? 'blocked'
        : 'advisory',
    reasons: insuranceReasons,
  });
  return items;
}

export type StageSla = {
  stage: ReviewStage;
  /** When this stage's clock started; null while it waits for an earlier stage. */
  openedAt: string | null;
  dueAt: string | null;
  decidedAt: string | null;
  slaHours: number;
};

/** SLA clocks for one version under its frozen order. */
export function stageClocks(input: {
  order: StageOrder;
  submittedAt: string;
  tourismSlaHours: number;
  securitySlaHours: number;
  decisions: { stage: string; outcome: string; createdAt: string }[];
}): StageSla[] {
  const decided = (stage: ReviewStage) => input.decisions.find((d) => d.stage === stage);
  const approvedAt = (stage: ReviewStage) => {
    const d = decided(stage);
    return d && d.outcome === 'DEMO_APPROVED' ? d.createdAt : null;
  };
  const opened: Record<ReviewStage, string | null> = {
    tourism: input.order === 'security_then_tourism' ? approvedAt('security') : input.submittedAt,
    security: input.order === 'tourism_then_security' ? approvedAt('tourism') : input.submittedAt,
  };
  return (['tourism', 'security'] as const).map((stage) => {
    const hours = stage === 'tourism' ? input.tourismSlaHours : input.securitySlaHours;
    const openedAt = opened[stage];
    return {
      stage,
      openedAt,
      dueAt: openedAt ? new Date(Date.parse(openedAt) + hours * 3600000).toISOString() : null,
      decidedAt: decided(stage)?.createdAt ?? null,
      slaHours: hours,
    };
  });
}

/** Whether `stage` may decide now, given the other stage's decision, under `order`. */
export function stageOpen(
  order: StageOrder,
  stage: ReviewStage,
  decisions: { stage: string; outcome: string }[],
) {
  const prior =
    order === 'tourism_then_security' && stage === 'security'
      ? 'tourism'
      : order === 'security_then_tourism' && stage === 'tourism'
        ? 'security'
        : null;
  return !prior || decisions.some((d) => d.stage === prior && d.outcome === 'DEMO_APPROVED');
}

export type ReturnComment = {
  stage: ReviewStage;
  field: string;
  comment: string;
  createdAt: string;
};

export type TeletourReviewInfo = {
  order: StageOrder;
  submittedAt: string;
  clocks: StageSla[];
  comments: ReturnComment[];
};

export type TeletourContract = {
  contractNumber: string;
  version: number;
  validFrom: string;
  validTo: string;
  snapshotHash: string;
  issuedAt: string;
  synthetic: true;
};

export type TeletourVersion = {
  version: number;
  snapshotId: string;
  snapshotHash: string;
  submittedAt: string;
  status: string;
  rosterVersion: number | null;
  decisions: { stage: string; outcome: string; reason: string; createdAt: string }[];
  /** Null for versions submitted before or without `teletour.v2`. */
  review: TeletourReviewInfo | null;
  contract: TeletourContract | null;
};

export type TeletourCase = {
  caseId: string;
  reference: string;
  policy: ReviewPolicy;
  versions: TeletourVersion[];
  /** Empty for a new agency; filled from the agency's own submitted versions (M3). */
  recentLicences: RecentLicences;
  synthetic: true;
};

export type TeletourReadiness = { items: ReadinessItem[]; ready: boolean; policy: ReviewPolicy };
