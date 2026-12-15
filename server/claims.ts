import { randomBytes, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Application, Context } from '../shared/contracts.js';
import { gopLimits } from '../shared/gop.js';
import { noteProblem } from '../shared/hospital.js';
import { claimTypesSchema, syntheticRuleDefaults, type ClaimTypes } from '../shared/rules.js';
import {
  claimOutcomes,
  claimPlaceMax,
  claimQueues,
  claimTextMax,
  gopInvoiceDocument,
  hospitalPayoutBank,
  hospitalPayoutLast4,
  isMedicalType,
  maskName,
  missingDocuments,
  moneyMayMove,
  type ClaimDecision,
  type ClaimDetail,
  type ClaimOptions,
  type ClaimSummary,
  type GopClaimView,
  type InsurerClaimQueue,
} from '../shared/claims.js';
import { fail } from './auth.js';
import { decrypt, encrypt } from './domain.js';
import { insurerDirectory, insurerName } from './insurerDirectory.js';
import { vientianeDate } from './support.js';

// Claims (ADR-041, migration 035). Every function runs in a runtime-role transaction for the
// actor; RLS and the `claim_guard` / `claim_decision_guard` triggers repeat the role, owner,
// transition and reviewer checks made here. Medical text and message bodies are sealed with
// AES-256-GCM and never written to claim events, audit rows or logs. All outcomes and money
// movements are synthetic: no claim terms are signed and no payout rail exists.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const createBody = z
  .object({
    caseId: uuid,
    travellerIndex: z.number().int().min(0).max(499),
    claimType: z.string().regex(/^[a-z][a-z_]{1,39}$/),
    incidentDate: day,
    incidentPlace: text(2, claimPlaceMax),
    amountClaimed: z.number().int().min(1).max(100_000_000_000),
    payoutBank: text(2, 80),
    payoutLast4: z.string().regex(/^\d{4}$/),
    medicalSummary: text(1, claimTextMax).optional(),
  })
  .strict();
const documentBody = z
  .object({
    document: text(2, 120),
    uploadId: uuid.optional(),
    mediaType: z.enum(['application/pdf', 'image/jpeg', 'image/png']).optional(),
    byteSize: z
      .number()
      .int()
      .min(1)
      .max(10 * 1024 * 1024)
      .optional(),
  })
  .strict();
const replyBody = z
  .object({ message: text(2, claimTextMax), medicalSummary: text(1, claimTextMax).optional() })
  .strict();
const appealBody = z.object({ reason: text(10, claimTextMax) }).strict();
const needsInfoBody = z.object({ message: text(5, claimTextMax) }).strict();
const decisionBody = z
  .object({
    outcome: z.enum(claimOutcomes),
    approvedAmount: z.number().int().min(1).optional(),
    reason: text(5, 500),
  })
  .strict();
const payoutBody = z.object({ action: z.enum(['queue', 'paid', 'failed']) }).strict();
const queueQuery = z
  .object({
    queue: z.enum(claimQueues).default('open'),
    type: z
      .string()
      .regex(/^[a-z][a-z_]{1,39}$/)
      .optional(),
    q: z.string().trim().max(40).optional(),
  })
  .strict();

export function assertClaimTraveller(ctx: Context) {
  if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Only a traveller files claims here.');
}
export function assertClaimInsurer(ctx: Context) {
  if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Only an insurer reviews claims.');
}

/** Free text a claims handler or the traveller reads: no identity data, no clinical detail. */
function plainText(value: string, field: string) {
  const problem = noteProblem(value);
  if (problem === 'NOTE_IDENTITY')
    fail(
      422,
      'TEXT_IDENTITY',
      `Remove document numbers, dates of birth and contact details from the ${field}.`,
    );
  if (problem === 'NOTE_MEDICAL')
    fail(
      422,
      'TEXT_MEDICAL',
      `Keep medical detail out of the ${field}; it belongs in the medical section only.`,
    );
}
function noIdentity(value: string, field: string) {
  if (noteProblem(value) === 'NOTE_IDENTITY')
    fail(
      422,
      'TEXT_IDENTITY',
      `Remove document numbers, dates of birth and contact details from the ${field}.`,
    );
}

const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);
const ymd = (v: Date | string) =>
  typeof v === 'string'
    ? v.slice(0, 10)
    : new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

type ClaimRow = Record<string, any>;

async function activeClaimTypes(db: PoolClient) {
  const row = (
    await db.query(
      "SELECT id,version,body FROM rules_active_for_actor() WHERE kind='claim_types' LIMIT 1",
    )
  ).rows[0];
  const body: ClaimTypes = row
    ? claimTypesSchema.parse(row.body)
    : syntheticRuleDefaults.claim_types;
  return {
    source: row ? ('approved' as const) : ('synthetic_default' as const),
    versionId: (row?.id as string | undefined) ?? null,
    version: (row?.version as number | undefined) ?? null,
    types: body.types.map((t) => ({ ...t, medical: isMedicalType(t.code) })),
  };
}

/** Cases of the traveller whose current version has a successful (synthetic) payment. */
async function paidCases(db: PoolClient, key: string, caseId?: string) {
  const rows = (
    await db.query(
      `SELECT c.id,c.tenant_id,c.reference,c.payload,q.insurer_id,p.currency
       FROM cases c JOIN payments p ON p.snapshot_id=c.current_snapshot
       JOIN quotes q ON q.id=p.quote_id
       WHERE p.status='SIMULATED_SUCCEEDED' AND ($1::uuid IS NULL OR c.id=$1)
       ORDER BY c.updated_at DESC LIMIT 50`,
      [caseId ?? null],
    )
  ).rows;
  return rows.map((r) => ({
    ...r,
    app: decrypt<Application>(r.payload, `${r.tenant_id}:${r.id}`, key),
  }));
}

export async function claimOptions(
  db: PoolClient,
  key: string,
  uploads: boolean,
): Promise<ClaimOptions> {
  const cases = await paidCases(db, key);
  const types = await activeClaimTypes(db);
  const directory = await insurerDirectory(db);
  return {
    policies: cases
      .filter((c) => directory.tenants[c.insurer_id])
      .map((c) => ({
        caseId: c.id,
        reference: c.reference,
        destination: c.app.destination,
        startDate: c.app.startDate,
        endDate: c.app.endDate,
        insurerName: insurerName(directory, c.insurer_id),
        currency: c.currency,
        travellers: c.app.travellers.map((t: { name: string }, index: number) => ({
          index,
          name: t.name,
        })),
      })),
    claimTypes: types,
    uploads,
    synthetic: true,
  };
}

type Side = 'traveller' | 'insurer';
/** Billed amounts of a hospital-billed claim are not shown to the traveller (as ADR-042). */
const hideAmounts = (r: ClaimRow, side: Side) =>
  side === 'traveller' && r.source === 'hospital_billed';

function summary(r: ClaimRow, side: Side): ClaimSummary {
  return {
    id: r.id,
    reference: r.reference,
    caseReference: r.case_reference,
    claimType: r.claim_type,
    claimTypeLabel: r.claim_type_label,
    insuredLabel: r.insured_label,
    incidentDate: ymd(r.incident_date),
    amountClaimed: hideAmounts(r, side) ? null : Number(r.amount_claimed_minor),
    currency: r.currency,
    requestStatus: r.request_status,
    decisionStatus: r.decision_status,
    moneyStatus: r.money_status,
    medical: r.medical,
    source: r.source,
    gopReference: side === 'insurer' ? (r.gop_reference ?? null) : null,
    appealOpen: r.appeal_open === true,
    updatedAt: iso(r.updated_at)!,
  };
}
const appealOpen = `EXISTS(SELECT 1 FROM claim_appeals a JOIN claim_decisions d ON d.id=a.decision_id
  WHERE a.claim_id=claims.id AND NOT EXISTS(SELECT 1 FROM claim_decisions d2
   WHERE d2.claim_id=claims.id AND d2.round>d.round)) AS appeal_open,
  (SELECT g.reference FROM gop_requests g WHERE g.id=claims.gop_id) AS gop_reference`;

async function row(db: PoolClient, id: string, lock = false): Promise<ClaimRow> {
  uuid.parse(id);
  const r = (await db.query(`SELECT claims.*,${appealOpen} FROM claims WHERE id=$1`, [id])).rows[0];
  if (!r) fail(404, 'NOT_FOUND', 'Claim was not found.');
  if (lock) await db.query('SELECT id FROM claims WHERE id=$1 FOR UPDATE', [id]);
  return lock
    ? (await db.query(`SELECT claims.*,${appealOpen} FROM claims WHERE id=$1`, [id])).rows[0]
    : r;
}

async function detail(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  side: Side,
): Promise<ClaimDetail> {
  const r = await row(db, id);
  const documents = (
    await db.query(
      'SELECT id,document,media_type,byte_size,upload_id,created_at FROM claim_documents WHERE claim_id=$1 ORDER BY created_at,id',
      [id],
    )
  ).rows;
  const messages = (
    await db.query(
      'SELECT id,side,kind,body_cipher,created_at FROM claim_messages WHERE claim_id=$1 ORDER BY created_at,id',
      [id],
    )
  ).rows;
  const events = (
    await db.query(
      'SELECT track,status,created_at FROM claim_events WHERE claim_id=$1 ORDER BY created_at,id',
      [id],
    )
  ).rows;
  const decisions = (
    await db.query(
      'SELECT id,round,outcome,approved_amount_minor,reason,decider_kind,decided_by,created_at FROM claim_decisions WHERE claim_id=$1 ORDER BY round',
      [id],
    )
  ).rows;
  const appeal = (
    await db.query(
      'SELECT reason,created_at FROM claim_appeals WHERE claim_id=$1 ORDER BY created_at DESC LIMIT 1',
      [id],
    )
  ).rows[0];
  // RLS returns the row only to the filing traveller and the insurer's medical reviewers.
  const medical = (
    await db.query('SELECT summary_cipher FROM claim_medical WHERE claim_id=$1', [id])
  ).rows[0];
  const reviewer =
    side === 'insurer' &&
    (await db.query('SELECT actor_is_medical_reviewer($1) AS ok', [r.insurer_tenant_id])).rows[0]
      .ok === true;
  const canSeeMedical = side === 'traveller' || reviewer;
  const required = r.required_documents as string[];
  const hidden = hideAmounts(r, side);
  // A hospital-billed claim's one required document is the GOP invoice (migration 040 policy).
  const billed = r.source === 'hospital_billed';
  return {
    ...summary(r, side),
    caseId: side === 'traveller' ? r.case_id : null,
    claimTypesVersionId: r.claim_types_version_id,
    requiredDocuments: required,
    missingDocuments: billed
      ? []
      : missingDocuments(
          required,
          documents.map((d) => d.document),
        ),
    incidentPlace: r.incident_place,
    approvedAmount:
      hidden || r.approved_amount_minor === null ? null : Number(r.approved_amount_minor),
    payoutBank: r.payout_bank,
    payoutLast4: r.payout_last4,
    medicalSummary:
      canSeeMedical && medical
        ? decrypt<string>(medical.summary_cipher, `claim:${id}:medical`, key)
        : null,
    medicalHidden: !canSeeMedical && r.medical,
    documents: documents.map((d) => ({
      id: d.id,
      document: d.document,
      mediaType: d.media_type,
      byteSize: d.byte_size,
      uploadId: d.upload_id,
      createdAt: iso(d.created_at)!,
    })),
    messages: messages.map((m) => ({
      id: m.id,
      side: m.side,
      kind: m.kind,
      body: decrypt<string>(m.body_cipher, `claim:${id}:${m.id}`, key),
      createdAt: iso(m.created_at)!,
    })),
    events: events.map((e) => ({
      track: e.track,
      status: e.status,
      createdAt: iso(e.created_at)!,
    })),
    decisions: decisions.map((d): ClaimDecision => ({
      id: d.id,
      round: d.round,
      outcome: d.outcome,
      approvedAmount:
        hidden || d.approved_amount_minor === null ? null : Number(d.approved_amount_minor),
      reason: d.reason,
      deciderKind: d.decider_kind,
      mine: side === 'insurer' ? d.decided_by === ctx.userId : null,
      createdAt: iso(d.created_at)!,
    })),
    appeal: appeal ? { reason: appeal.reason, createdAt: iso(appeal.created_at)! } : null,
    submittedAt: iso(r.submitted_at),
    synthetic: true,
  };
}

// ---- Traveller ---------------------------------------------------------------------------

export async function myClaims(db: PoolClient) {
  const rows = (
    await db.query(
      `SELECT claims.*,${appealOpen} FROM claims WHERE owner_id::text=current_setting('app.user_id',true)
       ORDER BY updated_at DESC LIMIT 100`,
    )
  ).rows;
  return { items: rows.map((r) => summary(r, 'traveller')), synthetic: true as const };
}

export const travellerClaim = (db: PoolClient, ctx: Context, key: string, id: string) =>
  detail(db, ctx, key, id, 'traveller');

async function ownClaim(db: PoolClient, ctx: Context, id: string) {
  const r = await row(db, id, true);
  if (r.owner_id !== ctx.userId) fail(404, 'NOT_FOUND', 'Claim was not found.');
  if (r.source === 'hospital_billed')
    fail(
      409,
      'HOSPITAL_BILLED',
      'The hospital billed this claim on its guarantee of payment; the insurer handles it.',
    );
  return r;
}
const invalid = (message = 'The claim is not in a state that allows this.') =>
  fail(409, 'INVALID_TRANSITION', message);

export async function createClaim(db: PoolClient, ctx: Context, key: string, input: unknown) {
  const body = createBody.parse(input);
  const [policy] = await paidCases(db, key, body.caseId);
  if (!policy) fail(404, 'NOT_FOUND', 'No paid (synthetic) trip of yours matches this claim.');
  const insurerTenant = (await insurerDirectory(db)).tenants[policy.insurer_id];
  if (!insurerTenant) fail(422, 'INSURER_UNKNOWN', 'This trip has no claims insurer.');
  const traveller = policy.app.travellers[body.travellerIndex];
  if (!traveller) fail(422, 'TRAVELLER_UNKNOWN', 'Choose a traveller on this trip.');
  const types = await activeClaimTypes(db);
  const type = types.types.find((t) => t.code === body.claimType);
  if (!type) fail(422, 'CLAIM_TYPE_UNKNOWN', 'Choose a claim type from the current list.');
  if (body.incidentDate < policy.app.startDate || body.incidentDate > policy.app.endDate)
    fail(422, 'INCIDENT_OUTSIDE_TRIP', 'The incident date must fall within the trip dates.');
  const today = vientianeDate(new Date());
  // Test finding 10 (15 Dec 2026): an incident cannot have happened yet.
  if (body.incidentDate > today)
    fail(422, 'INCIDENT_IN_FUTURE', 'The incident date cannot be after today.');
  const since = Math.floor((Date.parse(today) - Date.parse(body.incidentDate)) / 86_400_000);
  if (since > type!.maxDaysToFile)
    fail(
      422,
      'FILING_WINDOW_PASSED',
      `Claims of this type are filed within ${type!.maxDaysToFile} days of the incident.`,
    );
  noIdentity(body.incidentPlace, 'incident place');
  noIdentity(body.payoutBank, 'bank name');
  if (body.medicalSummary !== undefined) {
    if (!type!.medical)
      fail(422, 'MEDICAL_NOT_EXPECTED', 'Medical detail belongs to a medical claim only.');
    noIdentity(body.medicalSummary, 'medical summary');
  }
  const id = randomUUID();
  const reference = 'CLM-' + randomBytes(4).toString('hex').toUpperCase();
  await db.query(
    `INSERT INTO claims(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,
      insurer_tenant_id,insurer_id,case_reference,claim_type,claim_type_label,claim_types_version_id,
      required_documents,medical,incident_date,incident_place,amount_claimed_minor,currency,
      payout_bank,payout_last4)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
    [
      id,
      reference,
      ctx.tenantId,
      policy.id,
      ctx.userId,
      body.travellerIndex,
      maskName(traveller.name),
      insurerTenant,
      policy.insurer_id,
      policy.reference,
      type!.code,
      type!.label,
      types.versionId,
      JSON.stringify(type!.requiredDocuments),
      type!.medical,
      body.incidentDate,
      body.incidentPlace,
      body.amountClaimed,
      policy.currency,
      body.payoutBank,
      body.payoutLast4,
    ],
  );
  if (body.medicalSummary)
    await db.query('INSERT INTO claim_medical(claim_id,summary_cipher) VALUES($1,$2)', [
      id,
      encrypt(body.medicalSummary, `claim:${id}:medical`, key),
    ]);
  return travellerClaim(db, ctx, key, id);
}

export async function addDocument(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  uploads: boolean,
) {
  const body = documentBody.parse(input);
  const r = await ownClaim(db, ctx, id);
  if (!['draft', 'needs_info'].includes(r.request_status))
    invalid('Documents are added to a draft or when the insurer asks for more information.');
  if (!(r.required_documents as string[]).includes(body.document))
    fail(422, 'DOCUMENT_UNKNOWN', 'Choose one of the documents this claim type needs.');
  let mediaType = body.mediaType,
    byteSize = body.byteSize;
  if (body.uploadId) {
    if (!uploads) fail(422, 'UPLOADS_OFF', 'File uploads are not available; add details only.');
    const u = (
      await db.query(
        'SELECT media_type,byte_size,case_id,deleted_at,uploaded_by FROM uploads WHERE id=$1',
        [body.uploadId],
      )
    ).rows[0];
    if (!u || u.deleted_at || u.uploaded_by !== ctx.userId || u.case_id !== r.case_id)
      fail(422, 'UPLOAD_UNKNOWN', 'Upload the file for this trip first.');
    mediaType = u.media_type;
    byteSize = u.byte_size;
  } else if (!mediaType || !byteSize)
    fail(422, 'DOCUMENT_METADATA', 'Give the file type and size of the document.');
  await db.query(
    'INSERT INTO claim_documents(id,claim_id,document,upload_id,media_type,byte_size,added_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [randomUUID(), id, body.document, body.uploadId ?? null, mediaType, byteSize, ctx.userId],
  );
  return travellerClaim(db, ctx, key, id);
}

async function assertDocuments(db: PoolClient, r: ClaimRow) {
  const held = (
    await db.query('SELECT document FROM claim_documents WHERE claim_id=$1', [r.id])
  ).rows.map((d) => d.document as string);
  const missing = missingDocuments(r.required_documents as string[], held);
  if (missing.length)
    fail(422, 'DOCUMENTS_MISSING', 'Add every required document before sending the claim.');
}

export async function submitClaim(db: PoolClient, ctx: Context, key: string, id: string) {
  const r = await ownClaim(db, ctx, id);
  if (r.request_status !== 'draft') invalid('This claim was already sent.');
  await assertDocuments(db, r);
  await db.query("UPDATE claims SET request_status='submitted' WHERE id=$1", [id]);
  await notifyEvent(db, 'claim.submitted', id);
  return travellerClaim(db, ctx, key, id);
}

export async function replyToClaim(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const body = replyBody.parse(input);
  const r = await ownClaim(db, ctx, id);
  if (r.request_status !== 'needs_info') invalid('The insurer has not asked for information.');
  plainText(body.message, 'reply');
  if (body.medicalSummary !== undefined) {
    if (!r.medical)
      fail(422, 'MEDICAL_NOT_EXPECTED', 'Medical detail belongs to a medical claim only.');
    noIdentity(body.medicalSummary, 'medical summary');
    await db.query(
      `INSERT INTO claim_medical(claim_id,summary_cipher) VALUES($1,$2)
       ON CONFLICT(claim_id) DO UPDATE SET summary_cipher=EXCLUDED.summary_cipher,updated_at=now()`,
      [id, encrypt(body.medicalSummary, `claim:${id}:medical`, key)],
    );
  }
  await assertDocuments(db, r);
  const messageId = randomUUID();
  await db.query(
    "INSERT INTO claim_messages(id,claim_id,side,kind,body_cipher,author_id) VALUES($1,$2,'traveller','reply',$3,$4)",
    [messageId, id, encrypt(body.message, `claim:${id}:${messageId}`, key), ctx.userId],
  );
  await db.query("UPDATE claims SET request_status='resubmitted' WHERE id=$1", [id]);
  return travellerClaim(db, ctx, key, id);
}

export async function withdrawClaim(db: PoolClient, ctx: Context, key: string, id: string) {
  const r = await ownClaim(db, ctx, id);
  if (
    !['submitted', 'needs_info', 'resubmitted'].includes(r.request_status) ||
    r.decision_status !== 'pending'
  )
    invalid('Only a sent claim awaiting a decision can be withdrawn.');
  await db.query("UPDATE claims SET request_status='withdrawn' WHERE id=$1", [id]);
  return travellerClaim(db, ctx, key, id);
}

export async function appealClaim(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { reason } = appealBody.parse(input);
  const r = await ownClaim(db, ctx, id);
  plainText(reason, 'appeal reason');
  const decision = (
    await db.query(
      'SELECT id,round,outcome FROM claim_decisions WHERE claim_id=$1 ORDER BY round DESC LIMIT 1',
      [id],
    )
  ).rows[0];
  if (!decision) invalid('There is no decision to appeal yet.');
  if (decision.round !== 1) fail(409, 'APPEAL_USED', 'This decision was already appealed.');
  if (!['declined', 'partially_approved'].includes(decision.outcome))
    invalid('Only a declined or partly approved decision can be appealed.');
  if (r.money_status !== 'not_started')
    invalid('A decision cannot be appealed after the payout started.');
  if ((await db.query('SELECT 1 FROM claim_appeals WHERE decision_id=$1', [decision.id])).rowCount)
    fail(409, 'APPEAL_USED', 'This decision was already appealed.');
  await db.query(
    'INSERT INTO claim_appeals(id,claim_id,decision_id,reason,filed_by) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), id, decision.id, reason, ctx.userId],
  );
  await db.query(
    "UPDATE claims SET decision_status='pending',approved_amount_minor=NULL,request_status='resubmitted' WHERE id=$1",
    [id],
  );
  return travellerClaim(db, ctx, key, id);
}

// ---- Insurer -----------------------------------------------------------------------------

export async function insurerQueue(db: PoolClient, ctx: Context, input: unknown) {
  const { queue, type, q } = queueQuery.parse(input);
  const where = ["insurer_tenant_id::text=current_setting('app.tenant_id',true)"];
  const values: unknown[] = [];
  if (queue === 'open') where.push("request_status IN ('submitted','resubmitted')");
  if (queue === 'needs_info') where.push("request_status='needs_info'");
  if (queue === 'decided') where.push("decision_status<>'pending'");
  if (type) {
    values.push(type);
    where.push(`claim_type=$${values.length}`);
  }
  if (q) {
    values.push(q.toLowerCase());
    where.push(
      `(position($${values.length} in lower(reference))>0 OR position($${values.length} in lower(case_reference))>0)`,
    );
  }
  const rows = (
    await db.query(
      `SELECT * FROM (SELECT claims.*,${appealOpen} FROM claims WHERE ${where.join(' AND ')}) x
       ${queue === 'appeals' ? "WHERE appeal_open AND decision_status='pending'" : ''}
       ORDER BY (request_status IN ('submitted','resubmitted')) DESC,updated_at LIMIT 200`,
      values,
    )
  ).rows;
  const reviewer = (
    await db.query('SELECT actor_is_medical_reviewer($1::uuid) AS ok', [ctx.tenantId])
  ).rows[0].ok;
  return {
    items: rows.map((r) => summary(r, 'insurer')),
    viewer: { medicalReviewer: reviewer === true },
    synthetic: true,
  } satisfies InsurerClaimQueue;
}

async function insurerClaim(db: PoolClient, ctx: Context, id: string) {
  const r = await row(db, id, true);
  if (r.insurer_tenant_id !== ctx.tenantId) fail(404, 'NOT_FOUND', 'Claim was not found.');
  return r;
}

export const insurerClaimDetail = (db: PoolClient, ctx: Context, key: string, id: string) =>
  insurerClaim(db, ctx, id).then(() => detail(db, ctx, key, id, 'insurer'));

export async function requestInformation(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { message } = needsInfoBody.parse(input);
  const r = await insurerClaim(db, ctx, id);
  if (!['submitted', 'resubmitted'].includes(r.request_status) || r.decision_status !== 'pending')
    invalid('Information can be requested only on a claim awaiting a decision.');
  if (r.source === 'hospital_billed')
    fail(
      409,
      'HOSPITAL_BILLED',
      'This claim was billed by the hospital; information requests to hospitals are not available yet.',
    );
  plainText(message, 'message');
  const messageId = randomUUID();
  await db.query(
    "INSERT INTO claim_messages(id,claim_id,side,kind,body_cipher,author_id) VALUES($1,$2,'insurer','needs_info',$3,$4)",
    [messageId, id, encrypt(message, `claim:${id}:${messageId}`, key), ctx.userId],
  );
  await db.query("UPDATE claims SET request_status='needs_info' WHERE id=$1", [id]);
  await notifyEvent(db, 'claim.info.requested', id, messageId);
  return detail(db, ctx, key, id, 'insurer');
}

export async function decideClaim(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const body = decisionBody.parse(input);
  const r = await insurerClaim(db, ctx, id);
  if (!['submitted', 'resubmitted'].includes(r.request_status) || r.decision_status !== 'pending')
    invalid('This claim is not awaiting a decision.');
  plainText(body.reason, 'decision reason');
  const reviewer =
    (await db.query('SELECT actor_is_medical_reviewer($1) AS ok', [r.insurer_tenant_id])).rows[0]
      .ok === true;
  if (r.medical && !reviewer)
    fail(403, 'MEDICAL_REVIEWER_REQUIRED', 'A medical claim is decided by a medical reviewer.');
  const claimed = Number(r.amount_claimed_minor);
  let approved: number | null = null;
  if (body.outcome === 'approved') approved = claimed;
  else if (body.outcome === 'partially_approved') {
    if (!body.approvedAmount || body.approvedAmount >= claimed)
      fail(
        422,
        'AMOUNT_INVALID',
        'A partial approval is more than zero and less than the amount claimed.',
      );
    approved = body.approvedAmount!;
  } else if (body.approvedAmount !== undefined)
    fail(422, 'AMOUNT_INVALID', 'A declined claim has no approved amount.');
  const earlier = (
    await db.query(
      'SELECT round,decided_by FROM claim_decisions WHERE claim_id=$1 ORDER BY round',
      [id],
    )
  ).rows;
  const round = earlier.length + 1;
  if (round > 2) invalid('This claim was already decided on appeal.');
  if (round === 2) {
    if (!r.appeal_open) invalid('This claim was already decided.');
    if (earlier[0].decided_by === ctx.userId)
      fail(
        403,
        'DIFFERENT_REVIEWER_REQUIRED',
        'An appeal is decided by a different reviewer from the first decision.',
      );
  }
  const decisionId = randomUUID();
  await db.query(
    'INSERT INTO claim_decisions(id,claim_id,insurer_tenant_id,round,outcome,approved_amount_minor,reason,decider_kind,decided_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      decisionId,
      id,
      r.insurer_tenant_id,
      round,
      body.outcome,
      approved,
      body.reason,
      reviewer ? 'medical_reviewer' : 'claims_handler',
      ctx.userId,
    ],
  );
  await db.query(
    `UPDATE claims SET decision_status=$2,approved_amount_minor=$3,
      request_status=CASE WHEN $2='declined' THEN 'closed' ELSE request_status END WHERE id=$1`,
    [id, body.outcome, approved],
  );
  await notifyEvent(db, 'claim.decided', id, decisionId);
  return detail(db, ctx, key, id, 'insurer');
}

/** Synthetic money track: no payout rail exists; nothing is paid for real. */
export async function moveMoney(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { action } = payoutBody.parse(input);
  const r = await insurerClaim(db, ctx, id);
  if (!moneyMayMove(r.decision_status))
    fail(409, 'NOT_APPROVED', 'Money cannot move before the claim is approved.');
  const next = {
    queue: 'payout_queued_synthetic',
    paid: 'paid_synthetic',
    failed: 'failed_synthetic',
  }[action];
  const allowed: Record<string, string[]> = {
    not_started: ['payout_queued_synthetic'],
    payout_queued_synthetic: ['paid_synthetic', 'failed_synthetic'],
    failed_synthetic: ['payout_queued_synthetic'],
    paid_synthetic: [],
  };
  if (!allowed[r.money_status].includes(next)) invalid('This payout step is not available now.');
  await db.query(
    `UPDATE claims SET money_status=$2,
      request_status=CASE WHEN $2='paid_synthetic' THEN 'closed' ELSE request_status END WHERE id=$1`,
    [id, next],
  );
  if (next === 'paid_synthetic') await notifyEvent(db, 'claim.paid', id);
  return detail(db, ctx, key, id, 'insurer');
}

// ---- Hospital: bill an approved guarantee of payment as a claim (migration 040) -----------

const billBody = z
  .object({ amountMinor: z.number().int().min(1).max(gopLimits.maxMinor) })
  .strict();

/** The GOP's billed claim (status and decision only) and whether it can be billed now. */
export async function hospitalGopClaim(db: PoolClient, gopId: string): Promise<GopClaimView> {
  uuid.parse(gopId);
  const own = (
    await db.query<{ currency: string }>(
      'SELECT g.currency FROM gop_requests g WHERE g.id=$1 AND actor_gop_hospital(g.tenant_id,g.facility_id)',
      [gopId],
    )
  ).rows[0];
  if (!own) fail(404, 'NOT_FOUND', 'Guarantee of payment request was not found.');
  const c = (await db.query('SELECT * FROM gop_claim_for_hospital($1)', [gopId])).rows[0];
  const basis = c
    ? null
    : (
        await db.query(
          'SELECT approved_limit_minor,invoice_amount_minor FROM gop_claim_basis($1)',
          [gopId],
        )
      ).rows[0];
  const limit = basis ? Number(basis.approved_limit_minor) : null;
  return {
    claim: c
      ? {
          reference: c.reference,
          requestStatus: c.request_status,
          decisionStatus: c.decision_status,
          moneyStatus: c.money_status,
          amountClaimed: Number(c.amount_claimed_minor),
          approvedAmount: c.approved_amount_minor === null ? null : Number(c.approved_amount_minor),
          currency: c.currency,
          createdAt: iso(c.created_at)!,
          updatedAt: iso(c.updated_at)!,
        }
      : null,
    canBill: !!basis,
    maxAmountMinor: limit,
    currency: own!.currency,
    suggestedAmountMinor: basis
      ? Math.min(limit!, Number(basis.invoice_amount_minor ?? limit))
      : null,
    synthetic: true,
  };
}

/**
 * Creates the one hospital-billed medical claim for the hospital's own approved GOP with an
 * uploaded invoice. Insured person, policy, insurer, date and place come from the GOP
 * (gop_claim_basis); the hospital gives only the amount, at most the approved limit.
 */
export async function billGop(
  db: PoolClient,
  ctx: Context,
  key: string,
  gopId: string,
  input: unknown,
): Promise<GopClaimView> {
  const { amountMinor } = billBody.parse(input);
  uuid.parse(gopId);
  const own = (
    await db.query<{ currency: string }>(
      'SELECT g.currency FROM gop_requests g WHERE g.id=$1 AND actor_gop_hospital(g.tenant_id,g.facility_id) FOR UPDATE',
      [gopId],
    )
  ).rows[0];
  if (!own) fail(404, 'NOT_FOUND', 'Guarantee of payment request was not found.');
  if ((await db.query('SELECT 1 FROM gop_claim_for_hospital($1)', [gopId])).rowCount)
    fail(409, 'CLAIM_EXISTS', 'This guarantee was already billed as a claim.');
  const b = (
    await db.query(
      "SELECT *,to_char(admission_date,'YYYY-MM-DD') AS admission_day FROM gop_claim_basis($1)",
      [gopId],
    )
  ).rows[0];
  if (!b)
    fail(
      409,
      'GOP_NOT_BILLABLE',
      'Bill a guarantee only after it is approved and its invoice is uploaded.',
    );
  if (amountMinor > Number(b.approved_limit_minor))
    fail(422, 'AMOUNT_OVER_LIMIT', 'The amount billed cannot exceed the approved limit.');
  const types = await activeClaimTypes(db);
  const type = types.types.find((t) => t.code === 'medical');
  if (!type) fail(422, 'CLAIM_TYPE_UNKNOWN', 'The current claim types have no medical type.');
  const app = decrypt<Application>(b.payload, `${b.case_tenant_id}:${b.case_id}`, key);
  const traveller = app.travellers[Number(b.traveller_index)];
  try {
    await db.query(
      `INSERT INTO claims(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,
        insurer_tenant_id,insurer_id,case_reference,claim_type,claim_type_label,claim_types_version_id,
        required_documents,medical,incident_date,incident_place,amount_claimed_minor,currency,
        payout_bank,payout_last4,source,gop_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'medical',$11,$12,$13,true,$14,$15,$16,$20,$17,$18,
        'hospital_billed',$19)`,
      [
        randomUUID(),
        'CLM-' + randomBytes(4).toString('hex').toUpperCase(),
        b.case_tenant_id,
        b.case_id,
        b.owner_id,
        b.traveller_index,
        maskName(traveller?.name ?? '?'),
        b.insurer_tenant_id,
        b.insurer_id,
        b.case_reference,
        type!.label,
        types.versionId,
        JSON.stringify([gopInvoiceDocument]),
        b.admission_day,
        b.place,
        amountMinor,
        hospitalPayoutBank,
        hospitalPayoutLast4,
        gopId,
        own!.currency,
      ],
    );
  } catch (error) {
    if ((error as { constraint?: string }).constraint === 'claims_one_per_gop')
      fail(409, 'CLAIM_EXISTS', 'This guarantee was already billed as a claim.');
    throw error;
  }
  return hospitalGopClaim(db, gopId);
}
