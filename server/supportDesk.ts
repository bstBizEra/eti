import { randomBytes, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { noteProblem } from '../shared/hospital.js';
import { serviceTimes } from './catalog.js';
import {
  canMoveTicket,
  supportDeskRoles,
  supportRequesterRoles,
  supportSla,
  ticketCategories,
  ticketLimits,
  ticketSla,
  ticketStatuses,
  type DeskQueue,
  type DeskTicket,
  type DeskTicketDetail,
  type FormalPath,
  type InsurerComplaint,
  type LinkOption,
  type TicketCategory,
  type TicketDetail,
  type TicketEvent,
  type TicketKind,
  type TicketLinkKind,
  type TicketMessage,
  type TicketStatus,
  type TicketSummary,
} from '../shared/support.js';
import { fail } from './auth.js';
import { decrypt, encrypt } from './domain.js';

// Disputes and support (ADR-045, migration 039). Every function runs in a runtime-role
// transaction for the actor; RLS (requester side, desk, no insurer rows), the link check in
// the insert policy and `support_ticket_guard` repeat the checks made here. Message text is
// sealed before it reaches the database and never goes to audit rows or logs; audit rows carry
// the action and the ticket reference only. A ticket never changes a refund, claim or GOP.

const uuid = z.string().uuid();
const messageText = z.string().trim().min(ticketLimits.messageMin).max(ticketLimits.messageMax);
const openBody = z
  .object({
    category: z.enum(ticketCategories),
    message: messageText,
    link: z
      .object({ kind: z.enum(['case', 'refund', 'claim', 'gop']), id: uuid })
      .strict()
      .optional(),
    uploadId: uuid.optional(),
  })
  .strict();
const reviewBody = z.object({ refundId: uuid, message: messageText }).strict();
const replyBody = z.object({ message: messageText, uploadId: uuid.optional() }).strict();
const deskReplyBody = z
  .object({ message: messageText, waitOnRequester: z.boolean().default(false) })
  .strict();
const noteBody = z.object({ note: messageText }).strict();
const statusBody = z
  .object({ status: z.enum(['open', 'waiting_on_requester', 'resolved', 'closed']) })
  .strict();
const queueQuery = z
  .object({
    status: z.enum(['active', 'all', ...ticketStatuses]).default('active'),
    category: z.enum(ticketCategories).optional(),
    routed: z.enum(['etravel', 'insurer']).optional(),
    mine: z.enum(['true', 'false']).optional(),
  })
  .strict();

export function assertTicketRequester(ctx: Context) {
  if (!(supportRequesterRoles as readonly string[]).includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Only a traveller or an agency member opens support tickets.');
}
export function assertSupportDesk(ctx: Context) {
  if (!(supportDeskRoles as readonly string[]).includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot use the support desk.');
}

/** Refuses identity-shaped and clinical text: medical detail belongs in the claim itself. */
function checkText(text: string) {
  const problem = noteProblem(text);
  if (problem === 'NOTE_IDENTITY')
    fail(
      422,
      'MESSAGE_IDENTITY',
      'Remove document numbers, dates of birth and contact details from the message.',
    );
  if (problem === 'NOTE_MEDICAL')
    fail(
      422,
      'MESSAGE_MEDICAL',
      'Remove medical details from the message. Medical information belongs in your claim.',
    );
}

async function audit(db: PoolClient, ctx: Context, action: string, reference: string) {
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,case_reference) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), ctx.tenantId, ctx.userId, action, reference],
  );
}

type TicketRow = {
  id: string;
  reference: string;
  tenant_id: string;
  requester_id: string;
  requester_side: 'traveller' | 'agency';
  category: TicketCategory;
  kind: TicketKind;
  link_kind: TicketLinkKind | null;
  link_reference: string | null;
  case_reference: string | null;
  routed_to: 'etravel' | 'insurer';
  formal_path: FormalPath;
  status: TicketStatus;
  assignee_id: string | null;
  assignee_name: string | null;
  sla_version: string;
  first_response_hours: number;
  resolution_hours: number;
  reopen_days: number;
  first_responded_at: Date | null;
  resolved_at: Date | null;
  closed_at: Date | null;
  created_at: Date;
  updated_at: Date;
};
const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);
const ticketColumns = `t.*,a.name AS assignee_name`;
const ticketFrom = `support_tickets t LEFT JOIN users a ON a.id=t.assignee_id`;

function summary(row: TicketRow): TicketSummary {
  const resolvedAt = iso(row.resolved_at);
  return {
    id: row.id,
    reference: row.reference,
    category: row.category,
    kind: row.kind,
    status: row.status,
    link: row.link_kind
      ? {
          kind: row.link_kind,
          reference: row.link_reference!,
          caseReference: row.case_reference,
        }
      : null,
    routedTo: row.routed_to,
    formalPath: row.formal_path,
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
    resolvedAt,
    reopenableUntil:
      row.status === 'resolved' && resolvedAt
        ? new Date(Date.parse(resolvedAt) + row.reopen_days * 86_400_000).toISOString()
        : null,
  };
}

function deskView(row: TicketRow, ctx: Context, now = Date.now()): DeskTicket {
  return {
    ...summary(row),
    requesterSide: row.requester_side,
    assignee: row.assignee_id ? { id: row.assignee_id, name: row.assignee_name ?? '' } : null,
    assignedToMe: row.assignee_id === ctx.userId,
    firstRespondedAt: iso(row.first_responded_at),
    sla: ticketSla(
      {
        createdAt: iso(row.created_at)!,
        firstResponseHours: row.first_response_hours,
        resolutionHours: row.resolution_hours,
        firstRespondedAt: iso(row.first_responded_at),
        resolvedAt: iso(row.resolved_at),
        closedAt: iso(row.closed_at),
        slaVersion: row.sla_version,
      },
      now,
    ),
  };
}

async function messages(
  db: PoolClient,
  key: string,
  ticket: TicketRow,
  desk: boolean,
): Promise<TicketMessage[]> {
  // RLS: internal notes are returned to desk staff only.
  const rows = (
    await db.query(
      `SELECT m.id,m.side,m.internal,m.body_cipher,m.media_type,m.byte_size,m.created_at,u.name
       FROM support_messages m JOIN users u ON u.id=m.author_id
       WHERE m.ticket_id=$1 ORDER BY m.created_at,m.id LIMIT 500`,
      [ticket.id],
    )
  ).rows;
  return rows.map((m) => ({
    id: m.id,
    side: m.side,
    internal: m.internal,
    author: m.side === 'desk' ? (desk ? m.name : null) : desk ? null : m.name,
    message: decrypt<string>(m.body_cipher, `${ticket.tenant_id}:${m.id}`, key),
    attachment: m.media_type ? { mediaType: m.media_type, byteSize: m.byte_size } : null,
    createdAt: iso(m.created_at)!,
  }));
}

async function events(db: PoolClient, id: string, desk: boolean): Promise<TicketEvent[]> {
  const rows = (
    await db.query(
      `SELECT kind,from_status AS "from",to_status AS "to",created_at FROM support_ticket_events
       WHERE ticket_id=$1 ORDER BY id`,
      [id],
    )
  ).rows;
  return rows
    .filter((e) => desk || e.kind !== 'assigned')
    .map((e) => ({ kind: e.kind, from: e.from, to: e.to, createdAt: iso(e.created_at)! }));
}

async function findTicket(db: PoolClient, id: string, lock = false) {
  uuid.parse(id);
  const row = (
    await db.query<TicketRow>(
      lock
        ? `SELECT t.*,NULL AS assignee_name FROM support_tickets t WHERE t.id=$1 FOR UPDATE`
        : `SELECT ${ticketColumns} FROM ${ticketFrom} WHERE t.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Support ticket was not found.');
  return row;
}

async function setStatus(db: PoolClient, id: string, status: TicketStatus) {
  await db.query('UPDATE support_tickets SET status=$2 WHERE id=$1', [id, status]);
}

async function attachment(db: PoolClient, uploadId: string | undefined, uploads: boolean) {
  if (!uploadId) return null;
  if (!uploads)
    fail(422, 'ATTACHMENTS_OFF', 'Attachments are not available. Send the message as text.');
  // RLS: the uploader's own uploads in the selected tenant.
  const row = (
    await db.query(
      `SELECT media_type,byte_size FROM uploads WHERE id=$1 AND uploaded_by::text=current_setting('app.user_id',true)
        AND purpose='supporting_document' AND deleted_at IS NULL`,
      [uploadId],
    )
  ).rows[0];
  if (!row) fail(404, 'UPLOAD_NOT_FOUND', 'Attachment was not found.');
  return { uploadId, mediaType: row.media_type as string, byteSize: row.byte_size as number };
}

async function addMessage(
  db: PoolClient,
  ctx: Context,
  key: string,
  ticket: { id: string; tenant_id: string },
  side: 'requester' | 'desk',
  text: string,
  extra: { internal?: boolean; file?: Awaited<ReturnType<typeof attachment>> } = {},
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO support_messages(id,ticket_id,tenant_id,author_id,side,internal,body_cipher,upload_id,media_type,byte_size)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      id,
      ticket.id,
      ticket.tenant_id,
      ctx.userId,
      side,
      extra.internal ?? false,
      encrypt(text, `${ticket.tenant_id}:${id}`, key),
      extra.file?.uploadId ?? null,
      extra.file?.mediaType ?? null,
      extra.file?.byteSize ?? null,
    ],
  );
}

// ---------------------------------------------------------------- requester side

type Facts = {
  reference: string;
  case_reference: string | null;
  insurer_tenant_id: string | null;
  decided: boolean;
  appeal: FormalPath;
};

/** Objects the actor may link, read under their own RLS (support_link_facts). */
export async function linkOptions(db: PoolClient, ctx: Context): Promise<{ items: LinkOption[] }> {
  const rows: (Facts & { kind: TicketLinkKind; id: string })[] = [];
  rows.push(
    ...(
      await db.query(
        `SELECT 'case' AS kind,c.id,f.* FROM (SELECT id FROM cases ORDER BY updated_at DESC LIMIT 50) c,
          LATERAL support_link_facts('case',c.id) f`,
      )
    ).rows,
  );
  rows.push(
    ...(
      await db.query(
        `SELECT 'refund' AS kind,r.id,f.* FROM (SELECT id FROM refund_requests WHERE request_status<>'draft'
          ORDER BY created_at DESC LIMIT 50) r, LATERAL support_link_facts('refund',r.id) f`,
      )
    ).rows,
  );
  if (ctx.role === 'customer') {
    rows.push(
      ...(
        await db.query(
          `SELECT 'claim' AS kind,k.id,f.* FROM (SELECT id FROM claims WHERE request_status<>'draft'
            ORDER BY updated_at DESC LIMIT 50) k, LATERAL support_link_facts('claim',k.id) f`,
        )
      ).rows,
    );
    rows.push(
      ...(
        await db.query(
          `SELECT 'gop' AS kind,g.id,f.* FROM (SELECT id FROM cases ORDER BY updated_at DESC LIMIT 50) c,
            LATERAL gop_for_case_owner(c.id) g, LATERAL support_link_facts('gop',g.id) f`,
        )
      ).rows,
    );
  }
  return {
    items: rows.map((r) => ({
      kind: r.kind,
      id: r.id,
      reference: r.reference,
      caseReference: r.kind === 'case' ? null : r.case_reference,
      decided: r.decided,
      formalPath: r.appeal,
    })),
  };
}

const disputeCategories: readonly TicketCategory[] = [
  'complaint',
  'refund',
  'claim',
  'guarantee_of_payment',
];

async function open(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: {
    category: TicketCategory;
    message: string;
    link?: { kind: TicketLinkKind; id: string };
    uploadId?: string;
  },
  uploads: boolean,
  review: boolean,
): Promise<TicketDetail> {
  checkText(input.message);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,39))', [
    `ticket:${ctx.tenantId}:${ctx.userId}`,
  ]);
  const counts = (
    await db.query<{ hour: string; day: string }>(
      `SELECT count(*) FILTER (WHERE created_at > now()-interval '1 hour') AS hour, count(*) AS day
       FROM support_tickets WHERE requester_id::text=current_setting('app.user_id',true)
        AND created_at > now()-interval '1 day'`,
    )
  ).rows[0];
  if (Number(counts.hour) >= ticketLimits.perHour || Number(counts.day) >= ticketLimits.perDay)
    fail(
      429,
      'SUPPORT_RATE_LIMIT',
      'You have opened several tickets recently. Wait before opening another.',
    );
  let facts: Facts | null = null;
  if (input.link) {
    facts =
      (
        await db.query<Facts>('SELECT * FROM support_link_facts($1,$2)', [
          input.link.kind,
          input.link.id,
        ])
      ).rows[0] ?? null;
    if (!facts) fail(404, 'LINK_NOT_FOUND', 'The linked item was not found.');
  }
  const linkKind = input.link?.kind ?? null;
  const insurerDecision = !!facts?.decided && ['refund', 'claim', 'gop'].includes(linkKind ?? '');
  let kind: TicketKind;
  if (review) {
    if (!insurerDecision)
      fail(409, 'NOT_DECIDED', 'A review can be requested only after the insurer decided.');
    kind = 'refund_review';
  } else if (insurerDecision && disputeCategories.includes(input.category))
    kind = 'decision_dispute';
  else kind = input.category === 'complaint' ? 'complaint' : 'support';
  const routed = kind === 'decision_dispute' || kind === 'refund_review';
  const file = await attachment(db, input.uploadId, uploads);
  // Targets and the reopen window from Settings (ADR-083), copied onto the ticket.
  const times = await serviceTimes(db);
  const target = times.supportTargets[input.category];
  const sla =
    times.version === null
      ? { source: supportSla.source, version: supportSla.version }
      : { source: 'settings', version: `settings-v${times.version}` };
  const id = randomUUID();
  const ticket = (
    await db.query<TicketRow>(
      `INSERT INTO support_tickets(id,reference,tenant_id,requester_id,requester_side,category,kind,
        link_kind,link_id,link_reference,case_reference,routed_to,insurer_tenant_id,formal_path,
        sla_source,sla_version,first_response_hours,resolution_hours,reopen_days)
       VALUES($1,$2,$3,$4,actor_support_side(),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [
        id,
        'TKT-' + randomBytes(4).toString('hex').toUpperCase(),
        ctx.tenantId,
        ctx.userId,
        input.category,
        kind,
        linkKind,
        input.link?.id ?? null,
        facts?.reference ?? null,
        facts?.case_reference ?? null,
        routed ? 'insurer' : 'etravel',
        routed ? facts!.insurer_tenant_id : null,
        facts?.appeal ?? null,
        sla.source,
        sla.version,
        target.firstResponseHours,
        target.resolutionHours,
        times.supportReopenDays,
      ],
    )
  ).rows[0];
  await addMessage(db, ctx, key, ticket, 'requester', input.message, { file });
  return ticketDetail(db, ctx, key, id, uploads);
}

export function openTicket(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: unknown,
  uploads: boolean,
) {
  return open(db, ctx, key, openBody.parse(input), uploads, false);
}

/**
 * Refund decisions have no appeal (ADR-040). This opens a ticket that asks the refund's
 * insurer to review its decision; the refund request itself does not change state.
 */
export function requestRefundReview(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: unknown,
  uploads: boolean,
) {
  const body = reviewBody.parse(input);
  return open(
    db,
    ctx,
    key,
    { category: 'refund', message: body.message, link: { kind: 'refund', id: body.refundId } },
    uploads,
    true,
  );
}

export async function myTickets(db: PoolClient): Promise<{ items: TicketSummary[] }> {
  // RLS: own tickets (traveller) or the agency tenant's agency-side tickets.
  const rows = (
    await db.query<TicketRow>(
      `SELECT ${ticketColumns} FROM ${ticketFrom} WHERE support_requester_sees(t.tenant_id,t.requester_id,t.requester_side)
       ORDER BY t.updated_at DESC,t.id DESC LIMIT 50`,
    )
  ).rows;
  return { items: rows.map(summary) };
}

export async function ticketDetail(
  db: PoolClient,
  _ctx: Context,
  key: string,
  id: string,
  uploads: boolean,
): Promise<TicketDetail> {
  const row = await findTicket(db, id);
  const visible = (
    await db.query('SELECT support_requester_sees($1,$2,$3) AS ok', [
      row.tenant_id,
      row.requester_id,
      row.requester_side,
    ])
  ).rows[0].ok;
  if (!visible) fail(404, 'NOT_FOUND', 'Support ticket was not found.');
  return {
    ...summary(row),
    messages: await messages(db, key, row, false),
    events: await events(db, id, false),
    attachmentsEnabled: uploads,
    synthetic: true,
  };
}

async function requesterTicket(db: PoolClient, id: string) {
  const row = await findTicket(db, id, true);
  const visible = (
    await db.query('SELECT support_requester_sees($1,$2,$3) AS ok', [
      row.tenant_id,
      row.requester_id,
      row.requester_side,
    ])
  ).rows[0].ok;
  if (!visible) fail(404, 'NOT_FOUND', 'Support ticket was not found.');
  return row;
}

export async function requesterReply(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
  uploads: boolean,
) {
  const body = replyBody.parse(input);
  checkText(body.message);
  const row = await requesterTicket(db, id);
  if (!['new', 'open', 'waiting_on_requester'].includes(row.status))
    fail(409, 'TICKET_NOT_OPEN', 'Reopen the ticket before adding a message.');
  const file = await attachment(db, body.uploadId, uploads);
  await addMessage(db, ctx, key, row, 'requester', body.message, { file });
  if (row.status === 'waiting_on_requester') await setStatus(db, id, 'open');
  return ticketDetail(db, ctx, key, id, uploads);
}

export async function requesterMove(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  to: 'open' | 'closed',
  uploads: boolean,
) {
  const row = await requesterTicket(db, id);
  if (row.status !== 'resolved')
    fail(409, 'INVALID_TRANSITION', `A ${row.status} ticket cannot become ${to}.`);
  if (to === 'open' && Date.now() - row.resolved_at!.getTime() > row.reopen_days * 86_400_000)
    fail(409, 'REOPEN_WINDOW_PASSED', `A ticket can be reopened for ${row.reopen_days} days.`);
  await setStatus(db, id, to);
  return ticketDetail(db, ctx, key, id, uploads);
}

// ---------------------------------------------------------------- desk side

export async function deskQueue(db: PoolClient, ctx: Context, input: unknown): Promise<DeskQueue> {
  const q = queueQuery.parse(input);
  const where: string[] = [];
  const values: unknown[] = [];
  if (q.status === 'active') where.push("t.status NOT IN ('resolved','closed')");
  else if (q.status !== 'all') {
    values.push(q.status);
    where.push(`t.status=$${values.length}`);
  }
  if (q.category) {
    values.push(q.category);
    where.push(`t.category=$${values.length}`);
  }
  if (q.routed) {
    values.push(q.routed);
    where.push(`t.routed_to=$${values.length}`);
  }
  if (q.mine === 'true') {
    values.push(ctx.userId);
    where.push(`t.assignee_id=$${values.length}`);
  }
  // RLS: desk staff only. Oldest first-response target first.
  const rows = (
    await db.query<TicketRow>(
      `SELECT ${ticketColumns} FROM ${ticketFrom} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY t.status IN ('resolved','closed'),
        t.created_at + make_interval(hours => CASE WHEN t.first_responded_at IS NULL
         THEN t.first_response_hours ELSE t.resolution_hours END), t.id LIMIT 200`,
      values,
    )
  ).rows;
  const now = Date.now();
  return { items: rows.map((r) => deskView(r, ctx, now)), synthetic: true, staffedDesk: false };
}

export async function deskTicket(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
): Promise<DeskTicketDetail> {
  const row = await findTicket(db, id);
  return {
    ...deskView(row, ctx),
    messages: await messages(db, key, row, true),
    events: await events(db, id, true),
    synthetic: true,
  };
}

export async function deskAssign(db: PoolClient, ctx: Context, id: string) {
  const row = await findTicket(db, id, true);
  if (row.status === 'closed') fail(409, 'TICKET_CLOSED', 'This ticket is closed.');
  if (row.assignee_id === ctx.userId) return;
  await db.query('UPDATE support_tickets SET assignee_id=$2 WHERE id=$1', [id, ctx.userId]);
  if (row.status === 'new') await setStatus(db, id, 'open');
  await audit(db, ctx, 'support.assigned', row.reference);
}

export async function deskReply(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const body = deskReplyBody.parse(input);
  checkText(body.message);
  const row = await findTicket(db, id, true);
  if (row.status === 'closed') fail(409, 'TICKET_CLOSED', 'This ticket is closed.');
  if (row.status === 'resolved') fail(409, 'TICKET_RESOLVED', 'Reopen the ticket before replying.');
  await addMessage(db, ctx, key, row, 'desk', body.message);
  if (!row.first_responded_at)
    await db.query('UPDATE support_tickets SET first_responded_at=now() WHERE id=$1', [id]);
  const to: TicketStatus = body.waitOnRequester ? 'waiting_on_requester' : 'open';
  if (row.status !== to && canMoveTicket(row.status, to)) await setStatus(db, id, to);
  await audit(db, ctx, 'support.replied', row.reference);
  await notifyEvent(db, 'support.replied', id, randomUUID());
}

export async function deskNote(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
  input: unknown,
) {
  const { note } = noteBody.parse(input);
  checkText(note);
  const row = await findTicket(db, id, true);
  if (row.status === 'closed') fail(409, 'TICKET_CLOSED', 'This ticket is closed.');
  await addMessage(db, ctx, key, row, 'desk', note, { internal: true });
  await audit(db, ctx, 'support.note_added', row.reference);
}

export async function deskMove(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { status } = statusBody.parse(input);
  const row = await findTicket(db, id, true);
  if (!canMoveTicket(row.status, status))
    fail(409, 'INVALID_TRANSITION', `A ${row.status} ticket cannot become ${status}.`);
  if (
    row.status === 'resolved' &&
    status === 'open' &&
    Date.now() - row.resolved_at!.getTime() > row.reopen_days * 86_400_000
  )
    fail(409, 'REOPEN_WINDOW_PASSED', `A ticket can be reopened for ${row.reopen_days} days.`);
  await setStatus(db, id, status);
  await audit(
    db,
    ctx,
    row.status === 'resolved' && status === 'open' ? 'support.reopened' : `support.${status}`,
    row.reference,
  );
  await notifyEvent(db, 'support.status', id, randomUUID());
}

// ---------------------------------------------------------------- insurer side

/** Complaints routed to the actor's insurer tenant: minimal fields (definer function). */
export async function insurerComplaints(db: PoolClient): Promise<{ items: InsurerComplaint[] }> {
  const rows = (await db.query('SELECT * FROM support_insurer_complaints()')).rows;
  return {
    items: rows.map((r) => ({
      id: r.id,
      reference: r.reference,
      category: r.category,
      kind: r.kind,
      link: { kind: r.link_kind, reference: r.link_reference },
      formalPath: r.formal_path,
      status: r.status,
      receivedAt: iso(r.created_at)!,
    })),
  };
}
