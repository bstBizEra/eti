// Rules as configuration (ADR-039, migration 033). Contracts, synthetic defaults and pure
// helpers that later Phase 3 steps (refund/cancel, claims, guarantee of payment) import.
// Every value here is a SYNTHETIC PLACEHOLDER, not terms signed with the Ministry of
// Finance or any insurer. Nothing here moves money, pays a claim or approves a GOP.
import { z } from 'zod';
import type { Role } from './contracts.js';

/** Feature flag for the Rules screen and every rules endpoint (default off, ADR-021). */
export const rulesFlag = 'rules.config';

export const ruleKinds = ['refund_table', 'claim_types', 'gop_thresholds'] as const;
export type RuleKind = (typeof ruleKinds)[number];
export const ruleStatuses = ['draft', 'submitted', 'approved', 'rejected', 'retired'] as const;
export type RuleStatus = (typeof ruleStatuses)[number];

/** Operations roles that write and submit drafts. */
export const ruleAuthorRoles = ['admin', 'staff'] as const;
/** Operations roles that approve or reject a submitted version (never its author). */
export const ruleApproverRoles = ['admin', 'finance'] as const;

/**
 * Rule kinds each role may read through GET /rules/active: only what its screens need.
 * Mirrors `rule_kinds_for_role` in migration 033 (tests compare the two).
 */
export const ruleReaders: Record<Role, readonly RuleKind[]> = {
  admin: ruleKinds,
  staff: ruleKinds,
  finance: ruleKinds,
  insurer: ruleKinds,
  customer: ['refund_table', 'claim_types'],
  preparer: ['refund_table'],
  submitter: ['refund_table'],
  hospital: ['claim_types', 'gop_thresholds'],
  tourism: [],
  security: [],
  gov_ministry: [],
  gov_department: [],
  gov_province: [],
  gov_district: [],
  border: [],
};

const label = z.string().trim().min(2).max(120);
const percent = z.number().int().min(0).max(100);

/**
 * Refund table, as a percentage of the premium paid. A band applies when the traveller
 * cancels at least `minDaysBefore` whole days before the travel start date; the lowest
 * band must start at 1 day. On or after the start date `afterStartPercent` applies,
 * except a permit (TeleTour / entry) rejection, which refunds `permitRejectionPercent`.
 */
export const refundTableSchema = z
  .object({
    bands: z
      .array(z.object({ minDaysBefore: z.number().int().min(1).max(365), percent }).strict())
      .min(1)
      .max(10),
    afterStartPercent: percent,
    permitRejectionPercent: percent,
  })
  .strict()
  .superRefine((table, ctx) => {
    const days = table.bands.map((b) => b.minDaysBefore);
    for (let i = 1; i < days.length; i++)
      if (days[i] >= days[i - 1])
        ctx.addIssue({
          code: 'custom',
          path: ['bands', i, 'minDaysBefore'],
          message: 'Bands go from the most days before travel to the fewest, without repeats.',
        });
    if (days[days.length - 1] !== 1)
      ctx.addIssue({
        code: 'custom',
        path: ['bands', days.length - 1, 'minDaysBefore'],
        message: 'The last band starts at 1 day before travel.',
      });
  });
export type RefundTable = z.infer<typeof refundTableSchema>;

/** Claim types and the documents a claim of that type needs. */
export const claimTypesSchema = z
  .object({
    types: z
      .array(
        z
          .object({
            code: z.string().regex(/^[a-z][a-z_]{1,39}$/),
            label,
            requiredDocuments: z.array(label).min(1).max(20),
            maxDaysToFile: z.number().int().min(1).max(730),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.types.forEach((type, i) => {
      if (seen.has(type.code))
        ctx.addIssue({
          code: 'custom',
          path: ['types', i, 'code'],
          message: 'Each claim type code is used once.',
        });
      seen.add(type.code);
    });
  });
export type ClaimTypes = z.infer<typeof claimTypesSchema>;

/**
 * Guarantee-of-payment thresholds. A request under `autoReviewBelow` goes to the standard
 * queue; one at or above `seniorReviewAbove` needs a senior reviewer. The SLA hours are
 * targets for an insurer decision, not a staffed-desk promise.
 */
export const gopThresholdsSchema = z
  .object({
    /** LAK (ADR-071). USD only in versions approved before it; read, never written. */
    currency: z.enum(['LAK', 'USD']),
    autoReviewBelow: z.number().int().min(0).max(10_000_000_000),
    seniorReviewAbove: z.number().int().min(1).max(10_000_000_000),
    decisionSlaHours: z.number().int().min(1).max(168),
    emergencySlaHours: z.number().int().min(1).max(48),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.seniorReviewAbove <= value.autoReviewBelow)
      ctx.addIssue({
        code: 'custom',
        path: ['seniorReviewAbove'],
        message: 'Senior review starts above the standard-queue amount.',
      });
    if (value.emergencySlaHours > value.decisionSlaHours)
      ctx.addIssue({
        code: 'custom',
        path: ['emergencySlaHours'],
        message: 'The emergency target is no longer than the standard one.',
      });
  });
export type GopThresholds = z.infer<typeof gopThresholdsSchema>;

export type RuleBodies = {
  refund_table: RefundTable;
  claim_types: ClaimTypes;
  gop_thresholds: GopThresholds;
};
export type RuleBody = RuleBodies[RuleKind];

export const ruleBodySchemas = {
  refund_table: refundTableSchema,
  claim_types: claimTypesSchema,
  gop_thresholds: gopThresholdsSchema,
} as const;

/** Validates a body for its kind; throws a ZodError (400 VALIDATION_ERROR at the API). */
export function parseRuleBody<K extends RuleKind>(kind: K, body: unknown): RuleBodies[K] {
  return ruleBodySchemas[kind].parse(body) as RuleBodies[K];
}

/** Synthetic placeholder values for version 1 of each kind. Not signed terms. */
export const syntheticRuleDefaults: RuleBodies = {
  refund_table: {
    bands: [
      { minDaysBefore: 31, percent: 90 },
      { minDaysBefore: 8, percent: 50 },
      { minDaysBefore: 1, percent: 0 },
    ],
    afterStartPercent: 0,
    permitRejectionPercent: 100,
  },
  claim_types: {
    types: [
      {
        code: 'medical',
        label: 'Medical treatment',
        requiredDocuments: [
          'Claim form',
          'Hospital or clinic invoice',
          'Medical report from the treating doctor',
          'Proof of payment',
        ],
        maxDaysToFile: 90,
      },
      {
        code: 'trip_delay',
        label: 'Trip delay',
        requiredDocuments: ['Claim form', 'Carrier delay letter', 'Receipts for extra costs'],
        maxDaysToFile: 30,
      },
      {
        code: 'baggage',
        label: 'Lost or damaged baggage',
        requiredDocuments: [
          'Claim form',
          'Carrier property irregularity report',
          'Receipts or proof of value',
        ],
        maxDaysToFile: 30,
      },
      {
        code: 'cancellation',
        label: 'Trip cancellation',
        requiredDocuments: [
          'Claim form',
          'Booking confirmation',
          'Evidence of the reason for cancelling',
          'Supplier refund statement',
        ],
        maxDaysToFile: 60,
      },
    ],
  },
  gop_thresholds: {
    currency: 'LAK',
    autoReviewBelow: 10_000_000,
    seniorReviewAbove: 100_000_000,
    decisionSlaHours: 24,
    emergencySlaHours: 4,
  },
};

/** One version as the console shows it. */
export type RuleVersion = {
  id: string;
  kind: RuleKind;
  version: number;
  status: RuleStatus;
  body: RuleBody;
  note: string | null;
  revision: number;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  retiredAt: string | null;
  synthetic: true;
};
export type RuleVersionList = { items: RuleVersion[]; synthetic: true };

export type RuleChange = { path: string; before: unknown; after: unknown };
export type RuleDiff = {
  from: Pick<RuleVersion, 'id' | 'kind' | 'version' | 'status'>;
  to: Pick<RuleVersion, 'id' | 'kind' | 'version' | 'status'>;
  changes: RuleChange[];
};

/**
 * Active rule per kind for a reader. `approved` comes from an approved version;
 * `synthetic_default` means none is approved yet and the placeholder applies.
 */
export type ActiveRule = {
  kind: RuleKind;
  source: 'approved' | 'synthetic_default';
  versionId: string | null;
  version: number | null;
  approvedAt: string | null;
  body: RuleBody;
};
export type ActiveRules = { items: ActiveRule[]; synthetic: true; notSignedTerms: true };

function flatten(value: unknown, path: string, out: Map<string, unknown>) {
  if (Array.isArray(value)) {
    if (!value.length) out.set(path, []);
    value.forEach((v, i) => flatten(v, `${path}[${i}]`, out));
  } else if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    if (!entries.length) out.set(path, {});
    for (const [k, v] of entries) flatten(v, path ? `${path}.${k}` : k, out);
  } else out.set(path, value);
}

/** Leaf-by-leaf differences between two bodies, in a stable path order. */
export function diffRuleBodies(before: unknown, after: unknown): RuleChange[] {
  const a = new Map<string, unknown>(),
    b = new Map<string, unknown>();
  flatten(before, '', a);
  flatten(after, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])];
  return paths
    .filter((p) => JSON.stringify(a.get(p)) !== JSON.stringify(b.get(p)))
    .map((path) => ({
      path,
      before: a.has(path) ? a.get(path) : null,
      after: b.has(path) ? b.get(path) : null,
    }));
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
function dayNumber(date: string) {
  if (!isoDate.test(date)) throw new RangeError(`Expected a YYYY-MM-DD date, got ${date}`);
  const ms = Date.parse(date + 'T00:00:00Z');
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
    throw new RangeError(`Invalid date ${date}`);
  return Math.round(ms / 86_400_000);
}

export type RefundReason = 'traveller_cancel' | 'permit_rejected';
export type RefundEstimate = {
  /** Whole days from the cancellation date to the travel start date (negative after). */
  daysBefore: number;
  rule: 'permit_rejected' | 'after_start' | 'band';
  /** The band's `minDaysBefore` when `rule` is `band`. */
  bandMinDaysBefore: number | null;
  percent: number;
  /** Premium in integer minor units; the estimate is rounded down to a whole unit. */
  premium: number;
  amount: number;
  /** An estimate from placeholder rules: never a refund decision or a payment. */
  synthetic: true;
};

/**
 * Refund estimate from a refund table. `premium` is in integer minor units; dates are
 * YYYY-MM-DD in the travel's calendar. A permit rejection uses its own percentage at any
 * time; otherwise cancelling on or after the start date uses `afterStartPercent`.
 */
export function estimateRefund(
  table: RefundTable,
  input: { premium: number; travelStart: string; cancelledOn: string; reason: RefundReason },
): RefundEstimate {
  if (!Number.isSafeInteger(input.premium) || input.premium < 0)
    throw new RangeError('Premium is a non-negative integer in minor units.');
  const parsed = refundTableSchema.parse(table);
  const daysBefore = dayNumber(input.travelStart) - dayNumber(input.cancelledOn);
  let rule: RefundEstimate['rule'],
    percent: number,
    bandMinDaysBefore: number | null = null;
  if (input.reason === 'permit_rejected') {
    rule = 'permit_rejected';
    percent = parsed.permitRejectionPercent;
  } else if (daysBefore <= 0) {
    rule = 'after_start';
    percent = parsed.afterStartPercent;
  } else {
    // The lowest band starts at 1 day, so a band always matches before travel.
    const band = parsed.bands.find((b) => daysBefore >= b.minDaysBefore)!;
    rule = 'band';
    percent = band.percent;
    bandMinDaysBefore = band.minDaysBefore;
  }
  return {
    daysBefore,
    rule,
    bandMinDaysBefore,
    percent,
    premium: input.premium,
    amount: Math.floor((input.premium * percent) / 100),
    synthetic: true,
  };
}

/** Documents a claim of `code` needs, or null when the claim type is not configured. */
export function requiredDocuments(types: ClaimTypes, code: string): string[] | null {
  return types.types.find((t) => t.code === code)?.requiredDocuments.slice() ?? null;
}
