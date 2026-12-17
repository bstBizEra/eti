import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Application, Context, Traveller } from '../shared/contracts.js';
import {
  estimateRefund,
  parseRuleBody,
  syntheticRuleDefaults,
  type RefundTable,
} from '../shared/rules.js';
import {
  estimateReason,
  refundCreateInput,
  refundDecisionInput,
  refundMoneyInput,
  type RefundCaseView,
  type RefundEstimateRecord,
  type RefundItem,
  type RefundList,
  type RefundReasonCode,
} from '../shared/refunds.js';
import { fail } from './auth.js';
import { decrypt } from './domain.js';
import { proposeEndorsement } from './insurer.js';
import { activeRules } from './rules.js';
import { vientianeDate } from './support.js';

// Refund and cancel (ADR-040, migration 034). Three separate tracks: the requester's request,
// the insurer's decision and the synthetic money simulator run by operations. RLS and the
// refund_request_guard trigger repeat every role, tenant and transition check made here.
// Nothing here calls a payment provider, returns real money or cancels real cover.

const uuid = z.string().uuid();
/** Roles that open or follow a request for a case they can see. */
export const requesterRoles = ['customer', 'preparer', 'submitter'] as const;

type SnapshotPayload = { application: Application };
type Row = Record<string, unknown>;
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

export function assertRequester(ctx: Context) {
  if (!(requesterRoles as readonly string[]).includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot request a refund.');
}
export function assertInsurer(ctx: Context) {
  if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot decide refunds.');
}

const columns = `r.*, e.set_version AS endorsement_set_version`;
const from = `refund_requests r LEFT JOIN insurer_endorsements e ON e.id=r.endorsement_id`;

function view(row: Row, requester: boolean): RefundItem {
  return {
    id: String(row.id),
    reference: String(row.reference),
    caseReference: String(row.case_reference),
    caseKind: row.case_kind as RefundItem['caseKind'],
    openedVia: row.opened_via as RefundItem['openedVia'],
    scope: row.scope as RefundItem['scope'],
    travellerCount: Number(row.traveller_count),
    selectedCount: Number(row.selected_count),
    selectedPeople: requester ? (row.selected_people as string[]) : null,
    reason: row.reason as RefundReasonCode,
    proofKind: (row.proof_kind as RefundItem['proofKind']) ?? null,
    proofAttached: row.proof_upload_id !== null,
    ruleSource: row.rule_source as RefundItem['ruleSource'],
    ruleVersionId: (row.rule_version_id as string | null) ?? null,
    ruleVersion: row.rule_version === null ? null : Number(row.rule_version),
    estimate: row.estimate as RefundEstimateRecord,
    premiumMinor: Number(row.premium_minor),
    basisMinor: Number(row.basis_minor),
    estimatePercent: Number(row.estimate_percent),
    estimateMinor: Number(row.estimate_minor),
    currency: String(row.currency),
    endorsementSetVersion:
      row.endorsement_set_version === null || row.endorsement_set_version === undefined
        ? null
        : Number(row.endorsement_set_version),
    request: row.request_status as RefundItem['request'],
    decision: row.decision_status as RefundItem['decision'],
    decisionReason: (row.decision_reason as string | null) ?? null,
    approvedMinor: row.approved_minor === null ? null : Number(row.approved_minor),
    money: row.money_status as RefundItem['money'],
    moneyReference: (row.money_reference as string | null) ?? null,
    createdAt: iso(row.created_at)!,
    submittedAt: iso(row.submitted_at),
    decidedAt: iso(row.decided_at),
    moneyAt: iso(row.money_at),
    synthetic: true,
  };
}

async function one(db: PoolClient, id: string, requester: boolean) {
  const row = (await db.query(`SELECT ${columns} FROM ${from} WHERE r.id=$1`, [id])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Refund request was not found.');
  return view(row, requester);
}

const caseAudit = (db: PoolClient, ctx: Context, row: Row, action: string) =>
  db.query(
    'INSERT INTO audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action) VALUES($1,$2,$3,$4,$5,$6)',
    [randomUUID(), row.tenant_id, row.case_id, row.snapshot_id, ctx.userId, action],
  );

/** The case (case RLS) and, when paid, its current insurance version's paid policy. */
async function policyFor(db: PoolClient, key: string, caseId: string, lock = false) {
  uuid.parse(caseId);
  const c = (
    await db.query(
      `SELECT id,tenant_id,owner_id,reference,kind,current_snapshot FROM cases WHERE id=$1${lock ? ' FOR UPDATE' : ''}`,
      [caseId],
    )
  ).rows[0];
  if (!c) fail(404, 'NOT_FOUND', 'Application was not found.');
  const paid = c.current_snapshot
    ? (
        await db.query(
          `SELECT q.id AS quote_id,q.snapshot_id,q.insurer_id,p.id AS payment_id,p.amount_minor,p.currency
           FROM quotes q JOIN payments p ON p.quote_id=q.id
           WHERE q.case_id=$1 AND q.snapshot_id=$2 AND p.status='SIMULATED_SUCCEEDED' LIMIT 1`,
          [caseId, c.current_snapshot],
        )
      ).rows[0]
    : undefined;
  if (!paid) return { c, paid: null, application: null };
  const snapshot = (await db.query('SELECT payload FROM snapshots WHERE id=$1', [paid.snapshot_id]))
    .rows[0];
  const application = decrypt<SnapshotPayload>(
    snapshot.payload,
    `${c.tenant_id}:${paid.snapshot_id}`,
    key,
  ).application;
  return { c, paid, application };
}

/** The active approved refund table for the actor, or the labelled synthetic default. */
async function refundTable(db: PoolClient, ctx: Context) {
  const item = (await activeRules(db, ctx, { kind: 'refund_table' })).items[0];
  return {
    table: item.body as RefundTable,
    source: item.source,
    versionId: item.versionId,
    version: item.version,
  };
}

/** estimateRefund on the premium share of the selected people, with its inputs recorded. */
export function estimateFor(
  table: RefundTable,
  input: {
    premium: number;
    travelStart: string;
    cancelledOn: string;
    reason: RefundReasonCode;
    travellers: number;
    selected: number;
  },
): RefundEstimateRecord {
  const basis =
    input.selected >= input.travellers
      ? input.premium
      : Math.floor((input.premium * input.selected) / input.travellers);
  const reason = estimateReason(input.reason);
  return {
    ...estimateRefund(table, {
      premium: basis,
      travelStart: input.travelStart,
      cancelledOn: input.cancelledOn,
      reason,
    }),
    cancelledOn: input.cancelledOn,
    travelStart: input.travelStart,
    reason,
    basis: { premium: input.premium, travellers: input.travellers, selected: input.selected },
    table,
  };
}

/**
 * A stable id per insured person of the paid version: the group membership id, or for an
 * individual policy (no memberships) an opaque id derived from the immutable snapshot and
 * the traveller's position in it. Never derived from a name or document number.
 */
/** The refund id of a traveller saved before trip memberships existed (by snapshot and row). */
export const legacyPersonId = (snapshotId: string, index: number) => {
  const h = createHash('sha256').update(`refund-person:${snapshotId}:${index}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const personId = (snapshotId: string, index: number, row: Traveller) =>
  row.membershipId ?? legacyPersonId(snapshotId, index);
const people = (snapshotId: string, application: Application) =>
  application.travellers.map((row, index) => ({
    membershipId: personId(snapshotId, index, row),
    name: row.name,
  }));

/** Whole trip or people an approved refund already covers (retest R5: no second refund). */
async function refunded(db: PoolClient, caseId: string) {
  const rows = (
    await db.query(
      `SELECT scope,selected_people FROM refund_requests WHERE case_id=$1
         AND decision_status IN ('approved','partially_approved')`,
      [caseId],
    )
  ).rows as { scope: string; selected_people: string[] }[];
  return {
    trip: rows.some((r) => r.scope === 'trip'),
    people: new Set(rows.flatMap((r) => r.selected_people)),
  };
}

export async function caseRefunds(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
  uploadsEnabled: boolean,
): Promise<RefundCaseView> {
  assertRequester(ctx);
  const { c, paid, application } = await policyFor(db, key, caseId);
  const rule = await refundTable(db, ctx);
  const rows = (
    await db.query(`SELECT ${columns} FROM ${from} WHERE r.case_id=$1 ORDER BY r.created_at DESC`, [
      caseId,
    ])
  ).rows;
  const items = rows.map((row) => view(row, true));
  const open = items.some((i) => i.request === 'draft' || i.request === 'submitted');
  const done = await refunded(db, caseId);
  const roster = paid && application ? people(paid.snapshot_id, application) : [];
  return {
    caseId,
    caseReference: c.reference,
    caseKind: c.kind,
    policy:
      paid && application
        ? {
            premiumMinor: Number(paid.amount_minor),
            currency: paid.currency,
            startDate: application.startDate,
            endDate: application.endDate,
            insurerId: paid.insurer_id,
            travellers: people(paid.snapshot_id, application),
          }
        : null,
    rule: { source: rule.source, versionId: rule.versionId, version: rule.version },
    blocked: !paid
      ? 'NOT_PAID'
      : ctx.role === 'preparer' || (ctx.role === 'submitter' && c.kind !== 'group')
        ? 'ROLE'
        : open
          ? 'OPEN_REQUEST'
          : done.trip || roster.every((p) => done.people.has(p.membershipId))
            ? 'REFUNDED'
            : null,
    uploadsEnabled,
    items,
    synthetic: true,
    noRealPayment: true,
  };
}

/** The estimate before confirm: a draft that records the rule version and estimate shown. */
export async function createRefund(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
  input: unknown,
  insurerTenants: Record<string, string>,
  uploadsEnabled: boolean,
) {
  assertRequester(ctx);
  if (ctx.role === 'preparer')
    fail(403, 'ROLE_DENIED', 'Only a submitter in this agency can request a refund.');
  const body = refundCreateInput.parse(input);
  const prior = (
    await db.query('SELECT id FROM refund_requests WHERE tenant_id=$1 AND idempotency_key=$2', [
      ctx.tenantId,
      body.idempotencyKey,
    ])
  ).rows[0];
  if (prior) return one(db, prior.id, true);
  const { c, paid, application } = await policyFor(db, key, caseId, true);
  if (ctx.role === 'submitter' && c.kind !== 'group')
    fail(404, 'NOT_FOUND', 'Application was not found.');
  if (!paid || !application)
    fail(409, 'NOT_PAID', 'Only a policy with a successful demonstration payment can be refunded.');
  const insurerTenant = insurerTenants[paid.insurer_id];
  if (!insurerTenant) fail(409, 'NO_INSURER', 'This policy has no insurer workspace to decide.');
  const roster = people(paid.snapshot_id, application!);
  const selected = [...new Set(body.people)];
  if (body.scope === 'trip' && selected.length)
    fail(422, 'PEOPLE_NOT_ALLOWED', 'A whole-trip request names no people.');
  if (body.scope === 'people') {
    // Decision D-A (Vily, 15 Dec 2026, option A; test finding N3): an individual trip has no
    // insurer roster to endorse, so a removed person would stay insured. Cancel the whole trip.
    if (c.kind !== 'group')
      fail(
        422,
        'WHOLE_TRIP_ONLY',
        'An individual trip is cancelled as a whole. Cancel the whole trip instead.',
      );
    if (!selected.length) fail(422, 'PEOPLE_REQUIRED', 'Choose at least one insured person.');
    if (selected.some((id) => !roster.some((p) => p.membershipId === id)))
      fail(422, 'PERSON_NOT_INSURED', 'Choose people insured on this policy.');
    if (selected.length >= roster.length)
      fail(422, 'USE_WHOLE_TRIP', 'Every insured person is selected: cancel the whole trip.');
  }
  if (body.proofUploadId) {
    if (!uploadsEnabled) fail(422, 'UPLOADS_OFF', 'File uploads are not available here.');
    const upload = (
      await db.query('SELECT 1 FROM uploads WHERE id=$1 AND case_id=$2 AND deleted_at IS NULL', [
        body.proofUploadId,
        caseId,
      ])
    ).rowCount;
    if (!upload) fail(422, 'PROOF_NOT_FOUND', 'Upload the proof to this trip first.');
  }
  const open = (
    await db.query(
      "SELECT 1 FROM refund_requests WHERE case_id=$1 AND request_status IN ('draft','submitted')",
      [caseId],
    )
  ).rowCount;
  if (open) fail(409, 'OPEN_REQUEST', 'This trip already has an open refund request.');
  const done = await refunded(db, caseId);
  if (done.trip || roster.every((p) => done.people.has(p.membershipId)))
    fail(409, 'ALREADY_REFUNDED', 'This trip was already refunded.');
  if (body.scope === 'trip' && done.people.size)
    fail(
      409,
      'PEOPLE_ALREADY_REFUNDED',
      'Some travellers were already refunded. Choose the people still insured.',
    );
  if (selected.some((id) => done.people.has(id)))
    fail(409, 'PEOPLE_ALREADY_REFUNDED', 'Some chosen people were already refunded.');
  const rule = await refundTable(db, ctx);
  const travellers = application!.travellers.length;
  const count = body.scope === 'trip' ? travellers : selected.length;
  const estimate = estimateFor(rule.table, {
    premium: Number(paid.amount_minor),
    travelStart: application!.startDate,
    cancelledOn: vientianeDate(new Date()),
    reason: body.reason,
    travellers,
    selected: count,
  });
  const id = randomUUID();
  const row = {
    id,
    tenant_id: c.tenant_id,
    case_id: caseId,
    snapshot_id: paid.snapshot_id,
  };
  await db.query(
    `INSERT INTO refund_requests(id,reference,case_id,tenant_id,case_reference,case_kind,snapshot_id,
      quote_id,payment_id,insurer_id,insurer_tenant_id,opened_via,requested_by,scope,selected_people,
      traveller_count,selected_count,reason,proof_kind,proof_upload_id,rule_source,rule_version_id,
      rule_version,estimate,premium_minor,basis_minor,estimate_percent,estimate_minor,currency,
      idempotency_key)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,
      $25,$26,$27,$28,$29,$30)`,
    [
      id,
      'RFD-' + randomBytes(4).toString('hex').toUpperCase(),
      caseId,
      c.tenant_id,
      c.reference,
      c.kind,
      paid.snapshot_id,
      paid.quote_id,
      paid.payment_id,
      paid.insurer_id,
      insurerTenant,
      ctx.role === 'customer' ? 'traveller' : 'agency',
      ctx.userId,
      body.scope,
      body.scope === 'people' ? selected : [],
      travellers,
      count,
      body.reason,
      body.proofKind,
      body.proofUploadId,
      rule.source,
      rule.versionId,
      rule.version,
      JSON.stringify(estimate),
      Number(paid.amount_minor),
      estimate.premium,
      estimate.percent,
      estimate.amount,
      paid.currency,
      body.idempotencyKey,
    ],
  );
  await caseAudit(db, ctx, row, 'refund.estimated.demo');
  return one(db, id, true);
}

async function lockedForRequester(db: PoolClient, ctx: Context, id: string) {
  assertRequester(ctx);
  uuid.parse(id);
  const row = (
    await db.query(
      'SELECT r.* FROM refund_requests r WHERE r.id=$1 AND EXISTS(SELECT 1 FROM cases c WHERE c.id=r.case_id) FOR UPDATE OF r',
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Refund request was not found.');
  if (ctx.role === 'preparer')
    fail(403, 'ROLE_DENIED', 'Only a submitter in this agency can change a refund request.');
  return row as Row;
}

/**
 * Confirm: the draft becomes a submitted request for the insurer. A partial roster
 * cancellation on a group also asks the insurer to endorse the remaining roster (ADR-034).
 */
export async function submitRefund(db: PoolClient, ctx: Context, key: string, id: string) {
  const row = await lockedForRequester(db, ctx, id);
  if (row.request_status === 'submitted' && row.requested_by === ctx.userId)
    return one(db, id, true);
  if (row.request_status !== 'draft')
    fail(409, 'NOT_DRAFT', 'Only a draft refund request can be confirmed.');
  if (row.requested_by !== ctx.userId)
    fail(403, 'REQUESTER_ONLY', 'Only the person who prepared this estimate can confirm it.');
  const estimate = row.estimate as RefundEstimateRecord;
  if (estimate.cancelledOn !== vientianeDate(new Date()))
    fail(
      409,
      'ESTIMATE_STALE',
      'This estimate is from an earlier day. Discard it and estimate again.',
    );
  let endorsementId: string | null = null;
  if (row.scope === 'people' && row.case_kind === 'group') {
    const { paid, application } = await policyFor(db, key, String(row.case_id), true);
    if (!paid || paid.snapshot_id !== row.snapshot_id)
      fail(
        409,
        'POLICY_CHANGED',
        'This trip changed since the estimate. Discard it and estimate again.',
      );
    const cancelled = new Set(row.selected_people as string[]);
    const snapshotId = String(row.snapshot_id);
    const remaining = application!.travellers.filter(
      (t, i) => !cancelled.has(personId(snapshotId, i, t)),
    );
    endorsementId = (
      await proposeEndorsement(db, ctx, key, String(row.case_id), remaining, String(row.id))
    ).id;
  }
  await db.query(
    "UPDATE refund_requests SET request_status='submitted',endorsement_id=$2 WHERE id=$1",
    [id, endorsementId],
  );
  await caseAudit(db, ctx, row, 'refund.submitted.demo');
  await notifyEvent(db, 'refund.submitted', id);
  return one(db, id, true);
}

export async function withdrawRefund(db: PoolClient, ctx: Context, id: string) {
  const row = await lockedForRequester(db, ctx, id);
  if (!['draft', 'submitted'].includes(String(row.request_status)))
    fail(409, 'NOT_OPEN', 'This refund request is no longer open.');
  if (row.decision_status !== 'pending')
    fail(409, 'ALREADY_DECIDED', 'The insurer already decided this request.');
  await db.query("UPDATE refund_requests SET request_status='withdrawn' WHERE id=$1", [id]);
  await caseAudit(db, ctx, row, 'refund.withdrawn.demo');
  return one(db, id, true);
}

/** The insurer's refund queue: submitted requests on its own policies (RLS repeats it). */
export async function insurerRefunds(db: PoolClient, ctx: Context): Promise<RefundList> {
  assertInsurer(ctx);
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE r.insurer_tenant_id=$1 AND r.request_status<>'draft'
       ORDER BY (r.decision_status='pending') DESC, r.submitted_at DESC NULLS LAST, r.id LIMIT 200`,
      [ctx.tenantId],
    )
  ).rows;
  return { items: rows.map((row) => view(row, false)), synthetic: true, noRealPayment: true };
}

export async function insurerDecide(db: PoolClient, ctx: Context, id: string, input: unknown) {
  assertInsurer(ctx);
  uuid.parse(id);
  const body = refundDecisionInput.parse(input);
  const row = (
    await db.query(
      'SELECT * FROM refund_requests WHERE id=$1 AND insurer_tenant_id=$2 FOR UPDATE',
      [id, ctx.tenantId],
    )
  ).rows[0];
  if (!row || row.request_status === 'draft')
    fail(404, 'NOT_FOUND', 'Refund request was not found.');
  if (row.decision_status !== 'pending')
    fail(409, 'ALREADY_DECIDED', 'This refund request already has a decision.');
  if (row.request_status !== 'submitted')
    fail(409, 'NOT_SUBMITTED', 'This refund request was withdrawn or closed.');
  const estimate = Number(row.estimate_minor);
  let status: string,
    amount: number | null = null;
  if (body.outcome === 'approve') {
    status = 'approved';
    amount = estimate;
  } else if (body.outcome === 'partial') {
    if (!body.reason) fail(422, 'REASON_REQUIRED', 'Give a reason for a partial approval.');
    if (!body.amountMinor || body.amountMinor >= estimate)
      fail(
        422,
        'AMOUNT_INVALID',
        'A partial approval is more than zero and less than the estimate.',
      );
    status = 'partially_approved';
    amount = body.amountMinor!;
  } else {
    if (!body.reason) fail(422, 'REASON_REQUIRED', 'Give a reason to decline.');
    status = 'declined';
  }
  const close = status === 'declined' || amount === 0;
  await db.query(
    `UPDATE refund_requests SET decision_status=$2,decision_reason=$3,approved_minor=$4,decided_by=$5,
      request_status=CASE WHEN $6 THEN 'closed' ELSE request_status END WHERE id=$1`,
    [id, status, body.reason ?? null, amount, ctx.userId, close],
  );
  // A cancelled whole trip leaves the border list (ADR-081, owner decision D2). The function
  // checks the fact itself (a trip-scope refund now approved) and does nothing otherwise.
  if (status !== 'declined') await db.query('SELECT border_feed_withdraw($1)', [row.case_id]);
  await notifyEvent(db, 'refund.decided', id);
  return one(db, id, false);
}

/** Operations view of the money track: every submitted request with its three statuses. */
export async function moneyTrack(db: PoolClient): Promise<RefundList> {
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE r.request_status<>'draft'
       ORDER BY r.submitted_at DESC NULLS LAST, r.id LIMIT 300`,
    )
  ).rows;
  return { items: rows.map((row) => view(row, false)), synthetic: true, noRealPayment: true };
}

/**
 * The synthetic money simulator (finance or staff). Never calls a payment provider: it only
 * moves the labelled simulator status. Refused before an insurer approval of a positive amount.
 */
export async function moneyAction(db: PoolClient, ctx: Context, id: string, input: unknown) {
  if (ctx.role !== 'finance' && ctx.role !== 'staff')
    fail(403, 'ROLE_DENIED', 'Only operations finance or staff run the refund simulator.');
  uuid.parse(id);
  const { action } = refundMoneyInput.parse(input);
  const row = (await db.query('SELECT * FROM refund_requests WHERE id=$1 FOR UPDATE', [id]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Refund request was not found.');
  const approved =
    ['approved', 'partially_approved'].includes(row.decision_status) &&
    Number(row.approved_minor) > 0;
  if (!approved || row.request_status !== 'submitted')
    fail(409, 'NOT_APPROVED', 'Money cannot move before the insurer approves a refund amount.');
  const from = String(row.money_status);
  const to =
    action === 'queue' && (from === 'not_started' || from === 'failed_synthetic')
      ? 'refund_queued_synthetic'
      : action === 'succeed' && from === 'refund_queued_synthetic'
        ? 'refunded_synthetic'
        : action === 'fail' && from === 'refund_queued_synthetic'
          ? 'failed_synthetic'
          : null;
  if (!to) fail(409, 'INVALID_TRANSITION', 'This simulator step does not apply now.');
  await db.query(
    `UPDATE refund_requests SET money_status=$2,money_by=$3,money_reference=coalesce(money_reference,$4),
      request_status=CASE WHEN $2='refunded_synthetic' THEN 'closed' ELSE request_status END
     WHERE id=$1`,
    [id, to, ctx.userId, 'SIM-RFD-' + randomBytes(4).toString('hex').toUpperCase()],
  );
  if (to === 'refunded_synthetic') await notifyEvent(db, 'refund.paid', id);
  return one(db, id, false);
}

/**
 * Permit rejection hook (called in the reviewer's decision transaction): when a TeleTour
 * version of a paid group case is rejected and `refund.cancel` is on for the agency, opens a
 * whole-trip refund assessment for the insurer. The database functions check the reviewer's
 * grant, the rejection, the flag and the payment; this computes the estimate.
 */
export async function openPermitAssessment(
  db: PoolClient,
  snapshotId: string,
  application: Application,
  insurerTenants: Record<string, string>,
) {
  const facts = (await db.query('SELECT * FROM refund_permit_facts($1)', [snapshotId])).rows[0];
  if (!facts) return null;
  const insurerTenant = insurerTenants[facts.insurer_id];
  if (!insurerTenant) return null;
  const table = facts.rule_body
    ? parseRuleBody('refund_table', facts.rule_body)
    : syntheticRuleDefaults.refund_table;
  const travellers = Math.max(1, application.travellers.length);
  const estimate = estimateFor(table, {
    premium: Number(facts.premium_minor),
    travelStart: application.startDate,
    cancelledOn: vientianeDate(new Date()),
    reason: 'permit_rejected',
    travellers,
    selected: travellers,
  });
  const id = randomUUID();
  return (
    await db.query('SELECT refund_open_permit_assessment($1,$2,$3,$4,$5,$6,$7,$8) AS id', [
      snapshotId,
      id,
      'RFD-' + randomBytes(4).toString('hex').toUpperCase(),
      insurerTenant,
      travellers,
      JSON.stringify(estimate),
      estimate.percent,
      estimate.amount,
    ])
  ).rows[0].id as string | null;
}
