import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { applicationSchema, type Application, type Context } from '../shared/contracts.js';
import {
  commentFieldPattern,
  stageClocks,
  teletourReadiness,
  type ReadinessItem,
  type RecentLicences,
  type ReturnComment,
  type ReviewPolicy,
  type ReviewStage,
  type StageOrder,
  type TeletourCase,
  type TeletourContract,
  type TeletourReadiness,
  type TeletourReviewInfo,
} from '../shared/teletour.js';
import { fail } from './auth.js';
import { destinationIds } from './references.js';
import { decrypt, validateSubmission } from './domain.js';
import { vientianeDate } from './support.js';

// TeleTour contract upgrade (ADR-036, migration 030). Helpers used by Platform for the
// flagged submit/decide paths and the agency's version-history view. Every outcome is a
// demonstration: no permit, ministry decision or insurance coverage is created.

const iso = (value: unknown) => new Date(value as string).toISOString();

export async function loadPolicy(db: PoolClient): Promise<ReviewPolicy> {
  const row = (
    await db.query(
      `SELECT id,stage_order AS "stageOrder",tourism_sla_hours AS "tourismSlaHours",
       security_sla_hours AS "securitySlaHours",passport_margin_days AS "passportMarginDays",
       insurance_gate AS "insuranceGate",decision_status AS "decisionStatus",
       require_meals AS "requireMeals",require_shopping AS "requireShopping"
       FROM teletour_review_policies WHERE id='default'`,
    )
  ).rows[0];
  if (!row) fail(503, 'TELETOUR_POLICY_MISSING', 'TeleTour review policy is not configured.');
  return row as ReviewPolicy;
}

async function insurancePaid(db: PoolClient, snapshotId: string | null) {
  if (!snapshotId) return false;
  return Boolean(
    (
      await db.query(
        "SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1 AND p.status='SIMULATED_SUCCEEDED'",
        [snapshotId],
      )
    ).rowCount,
  );
}

export function readinessFor(
  payload: Application,
  policy: ReviewPolicy,
  paid: boolean,
  passportValidityDeclared: boolean,
  now = new Date(),
): ReadinessItem[] {
  return teletourReadiness({
    payload,
    errors: validateSubmission(payload, policy),
    today: vientianeDate(now),
    insurancePaid: paid,
    passportValidityDeclared,
    policy,
  });
}

export const readinessBody = z
  .object({ payload: applicationSchema, passportValidityDeclared: z.boolean().default(false) })
  .strict();

/** Checklist preview for an unsaved TeleTour version; writes nothing. */
export async function previewReadiness(
  db: PoolClient,
  ctx: Context,
  caseId: string,
  input: unknown,
): Promise<TeletourReadiness> {
  if (!['preparer', 'submitter'].includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  z.uuid().parse(caseId);
  const body = readinessBody.parse(input);
  const row = (await db.query('SELECT kind,current_snapshot FROM cases WHERE id=$1', [caseId]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
  if (row.kind !== 'group') fail(409, 'GROUP_REQUIRED', 'TeleTour is available only for groups.');
  const policy = await loadPolicy(db);
  const items = readinessFor(
    body.payload,
    policy,
    await insurancePaid(db, row.current_snapshot),
    body.passportValidityDeclared,
  );
  return { items, ready: items.every((item) => item.state !== 'blocked'), policy };
}

/** Throws 422 TELETOUR_NOT_READY with one reason per blocked item. */
export async function assertReady(
  db: PoolClient,
  payload: Application,
  insuranceSnapshot: string | null,
  passportValidityDeclared: boolean,
) {
  const policy = await loadPolicy(db);
  const items = readinessFor(
    payload,
    policy,
    await insurancePaid(db, insuranceSnapshot),
    passportValidityDeclared,
  );
  const blocked = items.filter((item) => item.state === 'blocked');
  if (blocked.length)
    throw new (await import('@nestjs/common')).HttpException(
      {
        code: 'TELETOUR_NOT_READY',
        message: 'Complete the readiness checklist before submitting.',
        fields: blocked.flatMap((item) =>
          item.reasons.map((message) => ({ path: `readiness.${item.id}`, message })),
        ),
      },
      422,
    );
  return { policy, items };
}

/** Freezes the review policy and non-personal route facts for a submitted version. */
export async function recordSubmission(
  db: PoolClient,
  ctx: Context,
  input: {
    snapshotId: string;
    caseId: string;
    version: number;
    policy: ReviewPolicy;
    items: ReadinessItem[];
    payload: Application;
  },
) {
  await db.query(
    `INSERT INTO teletour_submissions(snapshot_id,tenant_id,case_id,version,policy_id,stage_order,
     tourism_sla_hours,security_sla_hours,readiness,start_date,end_date,entry_checkpoint,
     exit_checkpoint,submitted_by,province_id,district_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      input.snapshotId,
      ctx.tenantId,
      input.caseId,
      input.version,
      input.policy.id,
      input.policy.stageOrder,
      input.policy.tourismSlaHours,
      input.policy.securitySlaHours,
      JSON.stringify(input.items.map(({ id, state }) => ({ id, state }))),
      input.payload.startDate,
      input.payload.endDate,
      input.payload.entryBorder?.id ?? null,
      input.payload.exitBorder?.id ?? null,
      ctx.userId,
      // Catalog place ids only, for the government dashboard counts (migration 060).
      destinationIds(input.payload.destinationPlace)?.provinceId ?? null,
      destinationIds(input.payload.destinationPlace)?.districtId ?? null,
    ],
  );
}

export type SubmissionRow = {
  snapshot_id: string;
  stage_order: StageOrder;
  tourism_sla_hours: number;
  security_sla_hours: number;
  submitted_at: Date;
};
export async function submissionFor(db: PoolClient, snapshotId: string) {
  return ((await db.query('SELECT * FROM teletour_submissions WHERE snapshot_id=$1', [snapshotId]))
    .rows[0] ?? null) as SubmissionRow | null;
}

export async function commentsFor(db: PoolClient, snapshotId: string): Promise<ReturnComment[]> {
  return (
    await db.query(
      'SELECT stage,field,comment,created_at FROM teletour_return_comments WHERE snapshot_id=$1 ORDER BY created_at,field',
      [snapshotId],
    )
  ).rows.map((row) => ({
    stage: row.stage,
    field: row.field,
    comment: row.comment,
    createdAt: iso(row.created_at),
  }));
}

export async function reviewInfo(
  db: PoolClient,
  snapshotId: string,
  decisions: { stage: string; outcome: string; createdAt: unknown }[],
): Promise<TeletourReviewInfo | null> {
  const submission = await submissionFor(db, snapshotId);
  if (!submission) return null;
  return {
    order: submission.stage_order,
    submittedAt: iso(submission.submitted_at),
    clocks: stageClocks({
      order: submission.stage_order,
      submittedAt: iso(submission.submitted_at),
      tourismSlaHours: submission.tourism_sla_hours,
      securitySlaHours: submission.security_sla_hours,
      decisions: decisions.map((d) => ({ ...d, createdAt: iso(d.createdAt) })),
    }),
    comments: await commentsFor(db, snapshotId),
  };
}

export async function contractFor(
  db: PoolClient,
  snapshotId: string,
): Promise<TeletourContract | null> {
  const row = (
    await db.query(
      `SELECT contract_number,version,snapshot_hash,issued_at,to_char(valid_from,'YYYY-MM-DD') AS valid_from,
       to_char(valid_to,'YYYY-MM-DD') AS valid_to FROM teletour_contracts WHERE snapshot_id=$1`,
      [snapshotId],
    )
  ).rows[0];
  if (!row) return null;
  return {
    contractNumber: row.contract_number,
    version: Number(row.version),
    validFrom: row.valid_from,
    validTo: row.valid_to,
    snapshotHash: row.snapshot_hash,
    issuedAt: iso(row.issued_at),
    synthetic: true,
  };
}

export const fieldCommentsSchema = z
  .array(
    z
      .object({
        field: z.string().regex(commentFieldPattern),
        comment: z.string().trim().min(3).max(500),
      })
      .strict(),
  )
  .max(20);

/** Pins return comments to fields of one version, as the reviewer who returned it. */
export async function recordComments(
  db: PoolClient,
  ctx: Context,
  input: {
    snapshotId: string;
    tenantId: string;
    caseId: string;
    decisionId: string;
    stage: ReviewStage;
    comments: z.infer<typeof fieldCommentsSchema>;
  },
) {
  for (const item of input.comments)
    await db.query(
      'INSERT INTO teletour_return_comments(id,snapshot_id,tenant_id,case_id,decision_id,stage,field,comment,reviewer_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        randomUUID(),
        input.snapshotId,
        input.tenantId,
        input.caseId,
        input.decisionId,
        input.stage,
        item.field,
        item.comment,
        ctx.userId,
      ],
    );
}

export type TourStatusFn = (
  decisions: { stage: string; outcome: string }[],
  order?: StageOrder,
) => string;

/** The agency's TeleTour version history with comments, SLA clocks and any contract. */
export async function teletourCase(
  db: PoolClient,
  ctx: Context,
  caseId: string,
  tourStatus: TourStatusFn,
  key: string,
): Promise<TeletourCase> {
  if (!['preparer', 'submitter'].includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  z.uuid().parse(caseId);
  const row = (await db.query('SELECT id,reference,kind FROM cases WHERE id=$1', [caseId])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
  const snapshots = (
    await db.query(
      "SELECT id,version,snapshot_hash,roster_version,created_at FROM snapshots WHERE case_id=$1 AND purpose='teletour' ORDER BY version DESC",
      [caseId],
    )
  ).rows;
  const versions = [];
  for (const s of snapshots) {
    const decisions = (
      await db.query(
        'SELECT stage,outcome,reason,created_at FROM decisions WHERE snapshot_id=$1 ORDER BY created_at',
        [s.id],
      )
    ).rows.map((d) => ({
      stage: d.stage,
      outcome: d.outcome,
      reason: d.reason,
      createdAt: iso(d.created_at),
    }));
    const review = await reviewInfo(db, s.id, decisions);
    versions.push({
      version: Number(s.version),
      snapshotId: s.id,
      snapshotHash: s.snapshot_hash,
      submittedAt: review?.submittedAt ?? iso(s.created_at),
      status: tourStatus(decisions, review?.order),
      rosterVersion: s.roster_version === null ? null : Number(s.roster_version),
      decisions,
      review,
      contract: await contractFor(db, s.id),
    });
  }
  return {
    caseId,
    reference: row.reference,
    policy: await loadPolicy(db),
    versions,
    recentLicences: await recentLicences(db, ctx, key),
    synthetic: true,
  };
}

/**
 * The company and guide licences this agency declared on its latest TeleTour versions
 * (data-input review M3): the newest company licence, and each guide once with the newest
 * expiry seen. Read from the agency's own snapshots only (tenant filter on top of RLS);
 * declarations, never verification.
 */
export async function recentLicences(
  db: PoolClient,
  ctx: Context,
  key: string,
): Promise<RecentLicences> {
  const rows = (
    await db.query(
      "SELECT id,tenant_id,payload FROM snapshots WHERE tenant_id=$1 AND purpose='teletour' ORDER BY created_at DESC,id DESC LIMIT 50",
      [ctx.tenantId],
    )
  ).rows as { id: string; tenant_id: string; payload: string }[];
  let company: RecentLicences['company'] = null;
  const guides = new Map<string, { number: string; expiresOn: string }>();
  for (const row of rows) {
    const app = decrypt<{ application: Application }>(
      row.payload,
      `${row.tenant_id}:${row.id}`,
      key,
    ).application;
    if (!company && app.companyLicence)
      company = { number: app.companyLicence.number, expiresOn: app.companyLicence.expiresOn };
    const guide = app.guideLicence;
    if (!guide) continue;
    const id = guide.number.toUpperCase().replace(/\s/g, '');
    const seen = guides.get(id);
    if (!seen || seen.expiresOn < guide.expiresOn)
      guides.set(id, { number: guide.number, expiresOn: guide.expiresOn });
  }
  return { company, guides: [...guides.values()].slice(0, 20) };
}
