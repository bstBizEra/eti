import { randomBytes, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { noteProblem } from '../shared/hospital.js';
import {
  canMove,
  sosAreaIds,
  sosAreas,
  sosCategories,
  sosDeskRoles,
  sosNoteMax,
  sosPriorities,
  sosStatuses,
  type SosArea,
  type SosCaseDetail,
  type SosMyCase,
  type SosQueue,
  type SosStatus,
} from '../shared/sos.js';
import { fail } from './auth.js';
import { decrypt, encrypt } from './domain.js';

// SOS desk console (ADR-043, migration 037). Every function runs in a runtime-role
// transaction for the actor; RLS (`actor_sos_desk()`, own operations tenant) and the
// `sos_case_guard` trigger repeat the checks made here. Location and note text never go to
// the audit trail or logs: audit rows carry the action and the SOS reference only.

const uuid = z.string().uuid();
const noteText = z.string().trim().min(1).max(sosNoteMax);
const queueQuery = z
  .object({
    status: z.enum(['active', 'all', ...sosStatuses]).default('active'),
    priority: z.enum(sosPriorities).optional(),
  })
  .strict();
const drillBody = z
  .object({
    category: z.enum(sosCategories),
    priority: z.enum(sosPriorities),
    area: z.enum(sosAreaIds as [SosArea, ...SosArea[]]),
    caseReference: z.string().trim().min(3).max(40).optional(),
  })
  .strict();
const noteBody = z.object({ note: noteText }).strict();
const assignBody = z.object({ responderId: uuid }).strict();
const escalateBody = z.object({ reason: z.string().trim().min(10).max(sosNoteMax) }).strict();
const resolveBody = z.object({ note: noteText.optional() }).strict();

export function assertDeskRole(ctx: Context) {
  if (!(sosDeskRoles as readonly string[]).includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot use the SOS desk.');
}

/** Refuses note text that looks like identity data (names stay in the case, not the log). */
function checkNote(note: string) {
  if (noteProblem(note) === 'NOTE_IDENTITY')
    fail(
      422,
      'NOTE_IDENTITY',
      'Remove document numbers, dates of birth and contact details from the note.',
    );
}

async function audit(db: PoolClient, ctx: Context, action: string, reference: string) {
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,case_reference) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), ctx.tenantId, ctx.userId, action, reference],
  );
}

async function log(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
  kind: string,
  extra: { note?: string; responderId?: string } = {},
) {
  const id = randomUUID();
  await db.query(
    'INSERT INTO sos_case_log(id,sos_case_id,tenant_id,actor_id,kind,note_cipher,responder_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [
      id,
      caseId,
      ctx.tenantId,
      ctx.userId,
      kind,
      extra.note ? encrypt(extra.note, `${ctx.tenantId}:${id}`, key) : null,
      extra.responderId ?? null,
    ],
  );
}

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);
const queueColumns = `id,reference,drill,status,priority,category,area,case_reference AS "caseReference",
  opened_at AS "openedAt",updated_at AS "updatedAt"`;
const priorityRank = `CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END`;

export async function deskQueue(db: PoolClient, input: unknown): Promise<SosQueue> {
  const { status, priority } = queueQuery.parse(input);
  const where: string[] = [];
  const values: unknown[] = [];
  if (status === 'active') where.push("status<>'resolved'");
  else if (status !== 'all') {
    values.push(status);
    where.push(`status=$${values.length}`);
  }
  if (priority) {
    values.push(priority);
    where.push(`priority=$${values.length}`);
  }
  // RLS: desk staff of the selected operations tenant only.
  const rows = (
    await db.query(
      `SELECT ${queueColumns} FROM sos_desk_cases ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY (status='resolved'),${priorityRank},opened_at LIMIT 200`,
      values,
    )
  ).rows;
  return {
    items: rows.map((r) => ({ ...r, openedAt: iso(r.openedAt)!, updatedAt: iso(r.updatedAt)! })),
    liveAlerts: false,
    synthetic: true,
  };
}

async function lockCase(db: PoolClient, id: string) {
  uuid.parse(id);
  const row = (await db.query('SELECT * FROM sos_desk_cases WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'SOS case was not found.');
  return row as { id: string; reference: string; status: SosStatus };
}

function assertMove(from: SosStatus, to: SosStatus) {
  if (!canMove(from, to))
    fail(409, 'INVALID_TRANSITION', `An SOS case cannot move from ${from} to ${to}.`);
}

export async function deskCase(db: PoolClient, key: string, id: string): Promise<SosCaseDetail> {
  uuid.parse(id);
  const row = (
    await db.query(
      `SELECT ${queueColumns},traveller_user_id IS NOT NULL AS "travellerLinked",location_lat,location_lng,
        acknowledged_at,escalated_at,resolved_at,tenant_id FROM sos_desk_cases WHERE id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'SOS case was not found.');
  const responders = (
    await db.query(
      'SELECT id,name,kind,area FROM sos_responders WHERE active ORDER BY area,kind,name',
    )
  ).rows;
  const current = (
    await db.query(
      `SELECT r.id,r.name,r.kind,r.area FROM sos_assignments a JOIN sos_responders r ON r.id=a.responder_id
       WHERE a.sos_case_id=$1 ORDER BY a.created_at DESC,a.id DESC LIMIT 1`,
      [id],
    )
  ).rows[0];
  const entries = (
    await db.query(
      `SELECT l.id,l.kind,u.name AS actor,l.note_cipher,r.name AS responder,l.created_at
       FROM sos_case_log l JOIN users u ON u.id=l.actor_id LEFT JOIN sos_responders r ON r.id=l.responder_id
       WHERE l.sos_case_id=$1 ORDER BY l.created_at DESC,l.id DESC LIMIT 200`,
      [id],
    )
  ).rows;
  return {
    id: row.id,
    reference: row.reference,
    drill: row.drill,
    status: row.status,
    priority: row.priority,
    category: row.category,
    area: row.area,
    caseReference: row.caseReference,
    openedAt: iso(row.openedAt)!,
    updatedAt: iso(row.updatedAt)!,
    travellerLinked: row.travellerLinked,
    location:
      row.location_lat === null
        ? null
        : {
            latitude: Number(row.location_lat),
            longitude: Number(row.location_lng),
            coarse: true,
            synthetic: true,
          },
    acknowledgedAt: iso(row.acknowledged_at),
    escalatedAt: iso(row.escalated_at),
    resolvedAt: iso(row.resolved_at),
    responder: current ?? null,
    log: entries.map((e) => ({
      id: e.id,
      kind: e.kind,
      actor: e.actor,
      note: e.note_cipher ? decrypt<string>(e.note_cipher, `${row.tenant_id}:${e.id}`, key) : null,
      responder: e.responder,
      createdAt: iso(e.created_at)!,
    })),
    responders,
    synthetic: true,
  };
}

/** Opens a synthetic drill. Returns the new case id. */
export async function openDrill(db: PoolClient, ctx: Context, key: string, input: unknown) {
  const body = drillBody.parse(input);
  const id = randomUUID();
  const reference = 'DRILL-' + randomBytes(4).toString('hex').toUpperCase();
  const point = sosAreas[body.area];
  const opened = (
    await db.query('SELECT sos_open_drill($1,$2,$3,$4,$5,$6,$7,$8) AS ok', [
      id,
      reference,
      body.caseReference ?? null,
      body.category,
      body.priority,
      body.area,
      point.latitude,
      point.longitude,
    ])
  ).rows[0].ok;
  if (!opened) fail(404, 'CASE_NOT_FOUND', 'No eTravel case has that reference.');
  await log(db, ctx, key, id, 'opened');
  await audit(db, ctx, 'sos.drill_opened', reference);
  return { id, reference };
}

async function move(db: PoolClient, id: string, to: SosStatus) {
  await db.query('UPDATE sos_desk_cases SET status=$2 WHERE id=$1', [id, to]);
}

export async function acknowledge(db: PoolClient, ctx: Context, key: string, id: string) {
  const c = await lockCase(db, id);
  assertMove(c.status, 'acknowledged');
  await move(db, id, 'acknowledged');
  await log(db, ctx, key, id, 'acknowledged');
  await audit(db, ctx, 'sos.acknowledged', c.reference);
  await notifyEvent(db, 'sos.acknowledged', id);
}

export async function addNote(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { note } = noteBody.parse(input);
  checkNote(note);
  const c = await lockCase(db, id);
  if (c.status === 'resolved') fail(409, 'CASE_CLOSED', 'This SOS case is resolved.');
  await log(db, ctx, key, id, 'note', { note });
  await move(db, id, c.status); // stamps updated_at
  await audit(db, ctx, 'sos.note_added', c.reference);
}

export async function assignResponder(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { responderId } = assignBody.parse(input);
  const c = await lockCase(db, id);
  assertMove(c.status, 'responder_assigned');
  // RLS: only responders of the actor's own operations tenant are visible.
  const responder = (
    await db.query('SELECT id FROM sos_responders WHERE id=$1 AND active', [responderId])
  ).rows[0];
  if (!responder) fail(404, 'RESPONDER_NOT_FOUND', 'Responder was not found.');
  await db.query(
    'INSERT INTO sos_assignments(id,sos_case_id,tenant_id,responder_id,assigned_by) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), id, ctx.tenantId, responderId, ctx.userId],
  );
  await move(db, id, 'responder_assigned');
  await log(db, ctx, key, id, 'responder_assigned', { responderId });
  await audit(db, ctx, 'sos.responder_assigned', c.reference);
}

export async function escalate(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { reason } = escalateBody.parse(input);
  checkNote(reason);
  const c = await lockCase(db, id);
  assertMove(c.status, 'escalated');
  await move(db, id, 'escalated');
  await log(db, ctx, key, id, 'escalated', { note: reason });
  await audit(db, ctx, 'sos.escalated', c.reference);
}

export async function resolve(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { note } = resolveBody.parse(input);
  if (note) checkNote(note);
  const c = await lockCase(db, id);
  assertMove(c.status, 'resolved');
  await move(db, id, 'resolved');
  await log(db, ctx, key, id, 'resolved', { note });
  await audit(db, ctx, 'sos.resolved', c.reference);
  await notifyEvent(db, 'sos.resolved', id);
}

/** A traveller's own SOS cases, status only (SECURITY DEFINER `sos_my_cases`). */
export async function myCases(db: PoolClient): Promise<{ items: SosMyCase[] }> {
  const rows = (
    await db.query(
      'SELECT reference,drill,status,opened_at AS "openedAt",updated_at AS "updatedAt" FROM sos_my_cases()',
    )
  ).rows;
  return {
    items: rows.map((r) => ({ ...r, openedAt: iso(r.openedAt)!, updatedAt: iso(r.updatedAt)! })),
  };
}
