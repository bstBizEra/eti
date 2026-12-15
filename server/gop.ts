import { randomBytes, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import {
  gopCategories,
  gopDecisionStatuses,
  gopDocumentKinds,
  gopLimits,
  gopReviewTier,
  gopSlaHours,
  gopSlaState,
  gopUrgencies,
  type GopDocument,
  type GopEvent,
  type GopList,
  type GopRequest,
  type GopTravellerItem,
  type GopTravellerList,
} from '../shared/gop.js';
import { noteProblem } from '../shared/hospital.js';
import type { GopThresholds } from '../shared/rules.js';
import { fail } from './auth.js';
import { contentHash, decrypt, encrypt } from './domain.js';
import { activeRules } from './rules.js';
import { publishedExchangeRates } from './catalog.js';
import { vientianeDate } from './support.js';

export { gopFlag } from '../shared/gop.js';

// Hospital guarantee of payment (ADR-042, migration 036). SYNTHETIC: an approval is never a
// real guarantee or payment promise, and nothing here moves money. Every function runs in a
// runtime-role transaction for the actor; RLS and gop_request_guard repeat each check.

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-05.');
const minor = z.number().int().min(gopLimits.minMinor).max(gopLimits.maxMinor);
const label = z.string().trim().min(2).max(gopLimits.labelMax);
const documentInput = z
  .object({
    kind: z.enum(gopDocumentKinds),
    uploadId: uuid.optional(),
    referenceLabel: label.optional(),
  })
  .strict()
  .refine((d) => d.uploadId || d.referenceLabel, 'Attach a file or give the document reference.');
const message = z.string().trim().min(2).max(gopLimits.messageMax);

export const gopCreateInput = z
  .object({
    checkId: uuid,
    admissionDate: isoDate,
    urgency: z.enum(gopUrgencies),
    category: z.enum(gopCategories),
    estimatedCostMinor: minor,
    documents: z.array(documentInput).max(gopLimits.documentsMax).default([]),
    submit: z.boolean().default(false),
    idempotencyKey: uuid,
  })
  .strict();
const replyInput = z
  .object({ message, documents: z.array(documentInput).max(gopLimits.documentsMax).default([]) })
  .strict();
const withdrawInput = z.object({ message: message.optional() }).strict();
const invoiceInput = z
  .object({ dischargeDate: isoDate, invoiceAmountMinor: minor, document: documentInput })
  .strict();
const decisionInput = z
  .object({
    outcome: z.enum(gopDecisionStatuses).exclude(['pending']),
    approvedLimitMinor: minor.optional(),
    reason: z.string().trim().min(5).max(gopLimits.reasonMax).optional(),
  })
  .strict();
const infoInput = z.object({ message }).strict();

export function assertGopInsurer(ctx: Pick<Context, 'role'>) {
  if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

function refuseText(text: string, medicalToo: boolean) {
  const problem = noteProblem(text);
  if (problem === 'NOTE_IDENTITY')
    fail(
      400,
      problem,
      'Remove names, document numbers, dates of birth and contact details from the text.',
    );
  if (problem === 'NOTE_MEDICAL' && medicalToo)
    fail(400, problem, 'Remove medical details. Use the category and attached documents instead.');
}

/** Maps a guard refusal (RAISE 'GOP_*') to a 409 the client can show. */
async function guarded<T>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (error) {
    const text = (error as { message?: string })?.message ?? '';
    if (/^GOP_[A-Z_]+$/.test(text))
      fail(409, text, 'This change is not allowed in the request’s current state.');
    throw error;
  }
}

type Row = Record<string, any>;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const columns = `g.*,to_char(g.admission_date,'YYYY-MM-DD') AS admission_day,
 to_char(g.discharge_date,'YYYY-MM-DD') AS discharge_day,
 f.name_en AS facility_en,f.name_lo AS facility_lo`;
const from = 'gop_requests g JOIN facilities f ON f.id=g.facility_id';

async function shape(db: PoolClient, row: Row, key: string, now: Date): Promise<GopRequest> {
  const documents: GopDocument[] = (
    await db.query(
      `SELECT id,kind,upload_id,reference_label,media_type,byte_size,created_at FROM gop_documents
        WHERE gop_id=$1 ORDER BY created_at,id`,
      [row.id],
    )
  ).rows.map((d) => ({
    id: d.id,
    kind: d.kind,
    uploadId: d.upload_id,
    referenceLabel: d.reference_label,
    mediaType: d.media_type,
    byteSize: d.byte_size,
    createdAt: iso(d.created_at)!,
  }));
  const events: GopEvent[] = (
    await db.query(
      'SELECT id,kind,side,note_cipher,created_at FROM gop_events WHERE gop_id=$1 ORDER BY created_at,id',
      [row.id],
    )
  ).rows.map((e) => ({
    id: e.id,
    kind: e.kind,
    side: e.side,
    message: e.note_cipher ? decrypt<string>(e.note_cipher, `${row.id}:${e.id}`, key) : null,
    createdAt: iso(e.created_at)!,
  }));
  const dueAt = iso(row.decision_due_at);
  return {
    id: row.id,
    reference: row.reference,
    facility: { id: row.facility_id, nameEn: row.facility_en, nameLo: row.facility_lo },
    admissionDate: row.admission_day,
    urgency: row.urgency,
    category: row.diagnosis_category,
    estimatedCostMinor: Number(row.estimated_cost_minor),
    currency: row.currency,
    requestStatus: row.request_status,
    decisionStatus: row.decision_status,
    invoiceStatus: row.invoice_status,
    reviewTier: row.review_tier,
    approvedLimitMinor: row.approved_limit_minor === null ? null : Number(row.approved_limit_minor),
    decisionReason: row.decision_reason,
    decidedAt: iso(row.decided_at),
    dischargeDate: row.discharge_day,
    invoiceAmountMinor: row.invoice_amount_minor === null ? null : Number(row.invoice_amount_minor),
    reconciledAmountMinor:
      row.reconciled_amount_minor === null ? null : Number(row.reconciled_amount_minor),
    sla: {
      state: gopSlaState(
        { requestStatus: row.request_status, decisionStatus: row.decision_status, dueAt },
        now.getTime(),
      ),
      dueAt,
      hours: row.sla_hours,
      ruleSource: row.rule_source,
      ruleVersionId: row.rule_version_id,
      ruleVersion: row.rule_version,
    },
    submittedAt: iso(row.submitted_at),
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
    documents,
    events,
    synthetic: true,
    notAGuarantee: true,
  };
}

/** One request the actor may see (RLS), or 404. `lock` takes a row lock. */
async function load(db: PoolClient, id: string, lock = false): Promise<Row> {
  uuid.parse(id);
  const row = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE g.id=$1${lock ? ' FOR UPDATE OF g' : ''}`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Guarantee of payment request was not found.');
  return row;
}

async function view(db: PoolClient, id: string, key: string, now: Date) {
  return shape(db, await load(db, id), key, now);
}

async function addDocuments(
  db: PoolClient,
  ctx: Context,
  gopId: string,
  docs: z.infer<typeof documentInput>[],
) {
  for (const doc of docs) {
    if (doc.referenceLabel) refuseText(doc.referenceLabel, true);
    await guarded(
      db.query(
        'INSERT INTO gop_documents(id,gop_id,tenant_id,kind,upload_id,reference_label,added_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          randomUUID(),
          gopId,
          ctx.tenantId,
          doc.kind,
          doc.uploadId ?? null,
          doc.referenceLabel ?? null,
          ctx.userId,
        ],
      ),
    );
  }
}

async function addMessage(
  db: PoolClient,
  ctx: Context,
  key: string,
  gopId: string,
  side: 'hospital' | 'insurer',
  text: string,
) {
  const id = randomUUID();
  await db.query(
    "INSERT INTO gop_events(id,gop_id,actor_id,side,kind,note_cipher) VALUES($1,$2,$3,$4,'message',$5)",
    [id, gopId, ctx.userId, side, encrypt(text, `${gopId}:${id}`, key)],
  );
}

/** The active gop_thresholds rule the hospital reads (approved version or synthetic default). */
async function thresholds(db: PoolClient, ctx: Context) {
  const rule = (await activeRules(db, ctx, { kind: 'gop_thresholds' })).items[0];
  return { ...rule, body: rule.body as GopThresholds };
}

async function submitRow(db: PoolClient, ctx: Context, row: Row) {
  const rule = await thresholds(db, ctx);
  const usd =
    rule.body.currency === row.currency ? null : (await publishedExchangeRates(db)).rates.USD;
  await guarded(
    db.query(
      `UPDATE gop_requests SET request_status='submitted',rule_source=$2,rule_version_id=$3,
        rule_version=$4,sla_hours=$5,review_tier=$6 WHERE id=$1`,
      [
        row.id,
        rule.source,
        rule.versionId,
        rule.version,
        gopSlaHours(rule.body, row.urgency),
        gopReviewTier(rule.body, Number(row.estimated_cost_minor), row.currency, usd),
      ],
    ),
  );
}

const addDays = (day: string, days: number) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// ---- Hospital side ----------------------------------------------------------------------

export async function hospitalGopList(db: PoolClient, key: string, now: Date): Promise<GopList> {
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from}
        WHERE g.tenant_id::text=current_setting('app.tenant_id',true)
          AND g.facility_id IN (SELECT actor_facility_ids())
        ORDER BY g.created_at DESC,g.id LIMIT 50`,
    )
  ).rows;
  const items = [];
  for (const row of rows) items.push(await shape(db, row, key, now));
  return { items, serverTime: now.toISOString(), synthetic: true };
}

/**
 * Creates a request for a traveller the actor's own recent lookup found, optionally
 * submitting it at once. Idempotent per author and key: the same input returns the first
 * request; different input is a conflict.
 */
export async function createGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: unknown,
  now: Date,
): Promise<{ gop: GopRequest; created: boolean }> {
  const body = gopCreateInput.parse(input);
  const today = vientianeDate(now);
  if (
    body.admissionDate > today ||
    body.admissionDate < addDays(today, -gopLimits.admissionPastDays)
  )
    fail(
      400,
      'ADMISSION_DATE',
      'Choose an admission date from the last 30 days, not in the future.',
    );
  for (const doc of body.documents) if (doc.referenceLabel) refuseText(doc.referenceLabel, true);
  const requestHash = contentHash({ ...body, idempotencyKey: undefined });
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,36))', [
    `gop:${ctx.tenantId}:${ctx.userId}:${body.idempotencyKey}`,
  ]);
  const prior = (
    await db.query(
      'SELECT id,request_hash FROM gop_requests WHERE tenant_id=$1 AND created_by=$2 AND idempotency_key=$3',
      [ctx.tenantId, ctx.userId, body.idempotencyKey],
    )
  ).rows[0];
  if (prior) {
    if (prior.request_hash !== requestHash)
      fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
    return { gop: await view(db, prior.id, key, now), created: false };
  }
  const check = (
    await db.query(
      `SELECT k.id,k.facility_id,k.case_id,k.case_tenant_id,k.membership_id FROM hospital_cover_checks k
        WHERE k.id=$1 AND k.actor_id=$2 AND k.outcome='FOUND'
          AND k.created_at > now()-interval '30 minutes'`,
      [body.checkId, ctx.userId],
    )
  ).rows[0];
  if (!check)
    fail(
      409,
      'CHECK_REQUIRED',
      'Check the traveller QR again before requesting a guarantee (a check is valid for 30 minutes).',
    );
  // The admission must fall inside the trip the check found (migration 046). A found check
  // without trip dates cannot be held to them, so it must be repeated.
  const trip = (
    await db.query<{ start_date: string; end_date: string; in_network: boolean | null }>(
      `SELECT to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date,
              in_network
         FROM hospital_cover_check_trips WHERE check_id=$1`,
      [check.id],
    )
  ).rows[0];
  if (!trip)
    fail(
      409,
      'CHECK_REQUIRED',
      'Check the traveller QR again before requesting a guarantee (a check is valid for 30 minutes).',
    );
  // Guarantee of payment only at a hospital in the trip insurer's network (migration 058);
  // elsewhere the traveller pays the hospital and claims later.
  if (trip.in_network !== true)
    fail(
      409,
      'NOT_IN_NETWORK',
      "This hospital is not in the trip insurer's network. The traveller pays the hospital and claims later.",
    );
  if (body.admissionDate < trip.start_date || body.admissionDate > trip.end_date)
    fail(
      400,
      'ADMISSION_OUTSIDE_TRIP',
      `Choose an admission date inside the trip dates (${trip.start_date} to ${trip.end_date}).`,
    );
  const facility = (
    await db.query(
      'SELECT 1 FROM facilities f WHERE f.id=$1 AND f.id IN (SELECT actor_facility_ids())',
      [check.facility_id],
    )
  ).rowCount;
  if (!facility) fail(403, 'FACILITY_DENIED', 'Your account does not act for this facility.');
  const insurer = (await db.query('SELECT gop_route($1) AS tenant', [check.id])).rows[0].tenant;
  if (!insurer)
    fail(
      409,
      'NO_INSURER_ROUTE',
      'No insurer accepts guarantee requests for this trip in the demonstration.',
    );
  // One live guarantee per traveller and admission date (test finding 6, 15 Dec 2026). The
  // transaction lock makes two concurrent requests for the same admission queue, not both pass.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `gop:${check.membership_id}:${body.admissionDate}`,
  ]);
  const open = (
    await db.query<{ reference: string }>(
      `SELECT reference FROM gop_requests
        WHERE membership_id=$1 AND admission_date=$2
          AND request_status NOT IN ('closed','withdrawn') AND decision_status<>'declined'
        LIMIT 1`,
      [check.membership_id, body.admissionDate],
    )
  ).rows[0];
  if (open)
    fail(
      409,
      'GOP_ALREADY_OPEN',
      `${open.reference} is already open for this traveller and admission date. Add to that request instead.`,
    );
  const id = randomUUID();
  await db.query(
    `INSERT INTO gop_requests(id,reference,tenant_id,facility_id,created_by,check_id,case_id,
      case_tenant_id,membership_id,insurer_tenant_id,admission_date,urgency,diagnosis_category,
      estimated_cost_minor,idempotency_key,request_hash,currency)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'LAK')`,
    [
      id,
      'GOP-' + randomBytes(4).toString('hex').toUpperCase(),
      ctx.tenantId,
      check.facility_id,
      ctx.userId,
      check.id,
      check.case_id,
      check.case_tenant_id,
      check.membership_id,
      insurer,
      body.admissionDate,
      body.urgency,
      body.category,
      body.estimatedCostMinor,
      body.idempotencyKey,
      requestHash,
    ],
  );
  await addDocuments(db, ctx, id, body.documents);
  if (body.submit) await submitRow(db, ctx, await load(db, id, true));
  return { gop: await view(db, id, key, now), created: true };
}

async function hospitalRow(db: PoolClient, id: string) {
  const row = await load(db, id, true);
  const own = (
    await db.query('SELECT actor_gop_hospital($1,$2) AS ok', [row.tenant_id, row.facility_id])
  ).rows[0].ok;
  if (!own) fail(404, 'NOT_FOUND', 'Guarantee of payment request was not found.');
  return row;
}

export async function submitGop(db: PoolClient, ctx: Context, key: string, id: string, now: Date) {
  const row = await hospitalRow(db, id);
  if (row.request_status !== 'draft') fail(409, 'NOT_DRAFT', 'This request was already submitted.');
  await submitRow(db, ctx, row);
  await notifyEvent(db, 'gop.submitted', id);
  return view(db, id, key, now);
}

export async function replyGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  now: Date,
) {
  const body = replyInput.parse(input);
  refuseText(body.message, false);
  const row = await hospitalRow(db, id);
  if (row.request_status !== 'info_requested')
    fail(409, 'NO_INFO_REQUESTED', 'The insurer has not asked for more information.');
  await addMessage(db, ctx, key, id, 'hospital', body.message);
  await addDocuments(db, ctx, id, body.documents);
  await guarded(db.query("UPDATE gop_requests SET request_status='resubmitted' WHERE id=$1", [id]));
  return view(db, id, key, now);
}

export async function withdrawGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  now: Date,
) {
  const body = withdrawInput.parse(input);
  if (body.message) refuseText(body.message, true);
  const row = await hospitalRow(db, id);
  if (row.decision_status !== 'pending' || ['closed', 'withdrawn'].includes(row.request_status))
    fail(409, 'NOT_WITHDRAWABLE', 'Only an open, undecided request can be withdrawn.');
  if (body.message) await addMessage(db, ctx, key, id, 'hospital', body.message);
  await guarded(db.query("UPDATE gop_requests SET request_status='withdrawn' WHERE id=$1", [id]));
  return view(db, id, key, now);
}

export async function closeGop(db: PoolClient, key: string, id: string, now: Date) {
  const row = await hospitalRow(db, id);
  if (
    row.decision_status === 'pending' ||
    row.invoice_status === 'invoice_uploaded' ||
    !['submitted', 'resubmitted'].includes(row.request_status)
  )
    fail(409, 'NOT_CLOSABLE', 'Close a decided request that is not awaiting reconciliation.');
  await guarded(db.query("UPDATE gop_requests SET request_status='closed' WHERE id=$1", [id]));
  return view(db, id, key, now);
}

/** Post-discharge invoice: only after an approved or partly approved decision. */
export async function invoiceGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  now: Date,
) {
  const body = invoiceInput.parse(input);
  if (body.document.kind !== 'invoice')
    fail(400, 'INVOICE_DOCUMENT', 'Attach the invoice as an invoice document.');
  const row = await hospitalRow(db, id);
  if (!['approved', 'partially_approved'].includes(row.decision_status))
    fail(409, 'APPROVAL_REQUIRED', 'An invoice can follow only an approved guarantee.');
  if (row.invoice_status !== 'none') fail(409, 'INVOICE_EXISTS', 'An invoice was already sent.');
  if (!['submitted', 'resubmitted'].includes(row.request_status))
    fail(409, 'NOT_OPEN', 'This request is closed.');
  if (body.dischargeDate > vientianeDate(now) || body.dischargeDate < row.admission_day)
    fail(400, 'DISCHARGE_DATE', 'The discharge date is between admission and today.');
  await addDocuments(db, ctx, id, [body.document]);
  await guarded(
    db.query(
      "UPDATE gop_requests SET invoice_status='invoice_uploaded',discharge_date=$2,invoice_amount_minor=$3 WHERE id=$1",
      [id, body.dischargeDate, body.invoiceAmountMinor],
    ),
  );
  return view(db, id, key, now);
}

// ---- Insurer side -----------------------------------------------------------------------

export async function insurerGopList(db: PoolClient, key: string, now: Date): Promise<GopList> {
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from}
        WHERE g.submitted_at IS NOT NULL AND actor_is_insurer_of(g.insurer_tenant_id)
        ORDER BY (g.decision_status='pending' AND g.request_status IN ('submitted','resubmitted')) DESC,
          g.decision_due_at NULLS LAST,g.id LIMIT 100`,
    )
  ).rows;
  const items = [];
  for (const row of rows) items.push(await shape(db, row, key, now));
  return { items, serverTime: now.toISOString(), synthetic: true };
}

async function insurerRow(db: PoolClient, id: string) {
  const row = await load(db, id, true);
  const own = (await db.query('SELECT actor_is_insurer_of($1) AS ok', [row.insurer_tenant_id]))
    .rows[0].ok;
  if (!own) fail(404, 'NOT_FOUND', 'Guarantee of payment request was not found.');
  return row;
}

export const insurerGop = async (db: PoolClient, key: string, id: string, now: Date) => {
  await insurerRow(db, id);
  return view(db, id, key, now);
};

export async function decideGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  now: Date,
) {
  const body = decisionInput.parse(input);
  if (body.reason) refuseText(body.reason, true);
  const row = await insurerRow(db, id);
  if (row.request_status === 'withdrawn')
    fail(409, 'WITHDRAWN', 'The hospital withdrew this request.');
  if (row.decision_status !== 'pending') fail(409, 'ALREADY_DECIDED', 'This request is decided.');
  if (!['submitted', 'resubmitted'].includes(row.request_status))
    fail(409, 'AWAITING_HOSPITAL', 'Wait for the hospital’s reply before deciding.');
  const estimate = Number(row.estimated_cost_minor);
  let limit: number | null = null;
  if (body.outcome === 'declined') {
    if (!body.reason) fail(422, 'REASON_REQUIRED', 'Give a reason to decline.');
  } else {
    const given = body.approvedLimitMinor ?? (body.outcome === 'approved' ? estimate : null);
    if (given === null) return fail(422, 'LIMIT_REQUIRED', 'Give the approved limit.');
    limit = given;
    if (body.outcome === 'approved' && limit < estimate)
      fail(
        422,
        'LIMIT_TOO_LOW',
        'A full approval covers at least the estimate. Use partial approval.',
      );
    if (body.outcome === 'partially_approved') {
      if (limit >= estimate)
        fail(422, 'LIMIT_NOT_PARTIAL', 'A partial approval is below the estimate.');
      if (!body.reason) fail(422, 'REASON_REQUIRED', 'Give a reason for a partial approval.');
    }
  }
  await guarded(
    db.query(
      'UPDATE gop_requests SET decision_status=$2,approved_limit_minor=$3,decision_reason=$4,decided_by=$5 WHERE id=$1',
      [id, body.outcome, limit, body.reason ?? null, ctx.userId],
    ),
  );
  await notifyEvent(db, 'gop.decided', id);
  return view(db, id, key, now);
}

export async function requestInfoGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  now: Date,
) {
  const body = infoInput.parse(input);
  refuseText(body.message, false);
  const row = await insurerRow(db, id);
  if (
    row.decision_status !== 'pending' ||
    !['submitted', 'resubmitted'].includes(row.request_status)
  )
    fail(409, 'NOT_AWAITING_DECISION', 'Ask for information only on an undecided, open request.');
  await addMessage(db, ctx, key, id, 'insurer', body.message);
  await guarded(
    db.query("UPDATE gop_requests SET request_status='info_requested' WHERE id=$1", [id]),
  );
  // Each request for information is its own event (a guarantee can be asked more than once).
  await notifyEvent(db, 'gop.info.requested', id, randomUUID());
  return view(db, id, key, now);
}

export async function reconcileGop(db: PoolClient, key: string, id: string, now: Date) {
  const row = await insurerRow(db, id);
  if (row.invoice_status !== 'invoice_uploaded')
    fail(409, 'NO_INVOICE', 'There is no invoice awaiting reconciliation.');
  await guarded(
    db.query(
      "UPDATE gop_requests SET invoice_status='reconciled_synthetic',request_status='closed' WHERE id=$1",
      [id],
    ),
  );
  return view(db, id, key, now);
}

// ---- Traveller side ---------------------------------------------------------------------

/** Status-only view for the case owner (gop_for_case_owner decides who that is). */
export async function travellerGop(db: PoolClient, caseId: string): Promise<GopTravellerList> {
  uuid.parse(caseId);
  const rows = (
    await db.query(
      `SELECT id,reference,facility_name_en,facility_name_lo,
        to_char(admission_date,'YYYY-MM-DD') AS admission_day,
        to_char(discharge_date,'YYYY-MM-DD') AS discharge_day,request_status,outcome,
        submitted_at,decided_at,updated_at FROM gop_for_case_owner($1)`,
      [caseId],
    )
  ).rows;
  const items: GopTravellerItem[] = rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    facility: { nameEn: r.facility_name_en, nameLo: r.facility_name_lo },
    admissionDate: r.admission_day,
    dischargeDate: r.discharge_day,
    requestStatus: r.request_status,
    outcome: r.outcome,
    submittedAt: iso(r.submitted_at)!,
    decidedAt: iso(r.decided_at),
    updatedAt: iso(r.updated_at)!,
  }));
  return { items, synthetic: true, notAGuarantee: true };
}
