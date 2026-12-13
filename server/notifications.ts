import type { PoolClient } from 'pg';
import { z } from 'zod';
import type {
  Context,
  NotificationItem,
  NotificationKind,
  NotificationPage,
} from '../shared/contracts.js';
import { fail } from './auth.js';

// In-app notifications (ADR-022, migration 016). Informational only: writing one never
// changes a case, review, payment or bind. External delivery (email, SMS, push) is queued
// from these rows by a database trigger and sent by a separate worker (ADR-096,
// server/notifyDelivery.ts); no live provider exists yet.

// Case references (ET-) and the references of claims, guarantees, refunds, tickets and SOS.
const reference = /^(ET|CLM|GOP|RFD|TKT|SOS)-[A-Z0-9-]{1,40}$/;
const cursorText =
  /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Display values allowed in a notification: the system case reference, nothing else. */
export function notificationParams(input: { reference?: unknown }): { reference?: string } {
  return typeof input.reference === 'string' && reference.test(input.reference)
    ? { reference: input.reference }
    : {};
}

/** Opaque keyset cursor: the last row's creation time (microseconds, UTC) and id. */
export function encodeCursor(createdAt: string, id: string) {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}
export function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(cursor)) return null;
  const match = Buffer.from(cursor, 'base64url').toString('utf8').match(cursorText);
  if (!match || !Number.isFinite(Date.parse(match[1]))) return null;
  return { createdAt: match[1], id: match[2] };
}

export const notificationQuery = z
  .object({
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/**
 * Records one notification per recipient for an event, inside the event's transaction.
 * Idempotent per (recipient, kind, source): a retried event adds nothing. Recipients who
 * are not active members of the actor's tenant are skipped rather than failing the event;
 * RLS (migration 016) still rejects anyone outside the actor or the case owner.
 */
export async function notify(
  db: PoolClient,
  ctx: Pick<Context, 'tenantId'>,
  event: {
    recipients: string[];
    caseId: string;
    kind: NotificationKind;
    sourceId: string;
    reference: string;
  },
) {
  const params = JSON.stringify(notificationParams({ reference: event.reference }));
  for (const recipient of new Set(event.recipients)) {
    // ON CONFLICT would need the row to pass the SELECT policy, which another user's row
    // does not, so a duplicate is caught per recipient under a savepoint instead.
    await db.query('SAVEPOINT notify_recipient');
    try {
      await db.query(
        `INSERT INTO notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
         SELECT gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7 WHERE notification_recipient_active($1)`,
        [
          recipient,
          ctx.tenantId,
          event.caseId,
          event.kind,
          `notifications.${event.kind}`,
          event.sourceId,
          params,
        ],
      );
      await db.query('RELEASE SAVEPOINT notify_recipient');
    } catch (error) {
      const e = error as { code?: string; constraint?: string };
      if (e.code !== '23505' || e.constraint !== 'notifications_user_id_kind_source_id_key')
        throw error;
      await db.query('ROLLBACK TO SAVEPOINT notify_recipient');
    }
  }
}

/**
 * Cross-tenant and fan-out events (ADR-094, migration 077): the definer function checks that
 * the caller just acted on the object and writes rows only for the party it concerns.
 * `eventId` makes a repeated event idempotent; it defaults to the object.
 */
export async function notifyEvent(
  db: PoolClient,
  kind: NotificationKind,
  objectId: string,
  eventId?: string,
) {
  await db.query('SELECT notify_event($1,$2,$3)', [kind, objectId, eventId ?? null]);
}

/** Unread count for the actor in the selected tenant (RLS scopes the rows). */
export async function unreadCount(db: PoolClient) {
  return Number(
    (await db.query('SELECT count(*) AS n FROM notifications WHERE read_at IS NULL')).rows[0].n,
  );
}

const view = (row: Record<string, unknown>): NotificationItem => ({
  id: String(row.id),
  kind: row.kind as NotificationKind,
  titleKey: row.title_key as NotificationItem['titleKey'],
  params: notificationParams(row.params as { reference?: unknown }),
  caseId: row.case_id ? String(row.case_id) : null,
  createdAt: new Date(row.created_at as string).toISOString(),
  readAt: row.read_at ? new Date(row.read_at as string).toISOString() : null,
});

/** Newest first, keyset paged. The explicit user/tenant filter repeats what RLS enforces. */
export async function listNotifications(
  db: PoolClient,
  ctx: Pick<Context, 'userId' | 'tenantId'>,
  input: unknown,
): Promise<NotificationPage> {
  const { cursor, limit } = notificationQuery.parse(input);
  const after = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !after)
    fail(400, 'INVALID_CURSOR', 'Notification page cursor is invalid.');
  const values: unknown[] = [ctx.userId, ctx.tenantId, limit + 1];
  if (after) values.push(after.createdAt, after.id);
  const rows = (
    await db.query(
      `SELECT id,kind,title_key,params,case_id,created_at,read_at,
        to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM notifications WHERE user_id=$1 AND tenant_id=$2
       ${after ? 'AND (created_at,id)<($4::timestamptz,$5::uuid)' : ''}
       ORDER BY created_at DESC,id DESC LIMIT $3`,
      values,
    )
  ).rows;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(view),
    nextCursor: rows.length > limit ? encodeCursor(last.cursor_at, last.id) : null,
    unread: await unreadCount(db),
  };
}

/** Marks one of the actor's notifications read. Repeating it is harmless; others' are 404. */
export async function markRead(db: PoolClient, id: string) {
  z.string().uuid().parse(id);
  await db.query('UPDATE notifications SET read_at=now() WHERE id=$1 AND read_at IS NULL', [id]);
  const row = (await db.query('SELECT read_at FROM notifications WHERE id=$1', [id])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Notification was not found.');
  return {
    id,
    readAt: new Date(row.read_at).toISOString(),
    unread: await unreadCount(db),
  };
}

export async function markAllRead(db: PoolClient) {
  const result = await db.query('UPDATE notifications SET read_at=now() WHERE read_at IS NULL');
  return { updated: result.rowCount ?? 0, unread: await unreadCount(db) };
}
