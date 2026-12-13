import { randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { serviceTimes } from './catalog.js';
import { z } from 'zod';
import type { Application, Context } from '../shared/contracts.js';
import {
  assignableRoles,
  consoleRoles,
  revealMinutes,
  type AdminCase,
  type AdminExceptionQueue,
  type AdminGrantResult,
  type AdminPendingAccessList,
  type AdminTraveller,
  type AdminUsers,
} from '../shared/admin.js';
import { auditGroupIds, auditGroups, auditPageSize, type AuditPage } from '../shared/audit.js';
import { fail } from './auth.js';
import { decodeCursor, decrypt, encodeCursor } from './domain.js';
import { maskName } from './support.js';

// Admin console v1 (ADR-033, migration 027). Every function runs inside a runtime-role
// transaction for the actor; RLS and the operations_* SECURITY DEFINER functions repeat
// the role and tenant checks made here, so a missed API check still reads nothing.

const uuid = z.string().uuid();
const reasonText = z.string().trim().min(10).max(500);
const revealBody = z.object({ reason: reasonText }).strict();
const inviteBody = z
  .object({ name: z.string().trim().min(2).max(160), role: z.enum(assignableRoles) })
  .strict();
const roleBody = z.object({ role: z.enum(assignableRoles) }).strict();
const grantBody = roleBody;
const requestBody = z
  .object({ reason: reasonText, removeTo: z.enum(['staff', 'finance', 'revoked']).optional() })
  .strict();
const decisionBody = z.object({ approve: z.boolean() }).strict();
const auditQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(auditPageSize.max).default(auditPageSize.default),
    group: z.enum(auditGroupIds as [string, ...string[]]).optional(),
  })
  .strict();

/** Refuses any role but `allowed`; the console itself is for admin, staff and finance. */
export function assertConsoleRole(ctx: Context, allowed: readonly string[] = consoleRoles) {
  if (!allowed.includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

/** The console serves operations organisations only: 403 for an admin role anywhere else. */
export async function assertOperationsTenant(db: PoolClient) {
  const role = (await db.query('SELECT actor_operations_role() AS role')).rows[0]?.role;
  if (!role)
    fail(403, 'OPERATIONS_ONLY', 'The admin console is available to eTravel operations only.');
}

async function audit(
  db: PoolClient,
  ctx: Context,
  action: string,
  extra: { targetUserId?: string; caseId?: string; caseReference?: string; reason?: string } = {},
) {
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,target_user_id,case_id,case_reference,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      randomUUID(),
      ctx.tenantId,
      ctx.userId,
      action,
      extra.targetUserId ?? null,
      extra.caseId ?? null,
      extra.caseReference ?? null,
      extra.reason ?? null,
    ],
  );
}

export async function listExceptions(db: PoolClient): Promise<AdminExceptionQueue> {
  const { stuckAfterHours } = await serviceTimes(db);
  const rows = (
    await db.query(
      `SELECT kind,case_id AS "caseId",reference,case_kind AS "caseKind",tenant_name AS "tenantName",detail,since FROM operations_exceptions(make_interval(hours => $1))`,
      [stuckAfterHours],
    )
  ).rows;
  return {
    items: rows.map((r) => ({ ...r, since: new Date(r.since).toISOString() })),
    stuckAfterHours,
    synthetic: true,
  };
}

const maskTraveller = (t: Application['travellers'][number]): AdminTraveller => ({
  name: maskName(t.name),
  nationality: t.nationality,
  birthDate: '****-**-**',
  // The last two characters let staff match a document a traveller reads out, no more.
  documentNumber: '***' + Array.from(t.documentNumber).slice(-2).join(''),
});

async function caseRow(db: PoolClient, id: string) {
  uuid.parse(id);
  const row = (await db.query('SELECT * FROM operations_case($1)', [id])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
  return row;
}

async function activeReveal(db: PoolClient, ctx: Context, caseId: string) {
  // RLS limits rows to the actor's own reveals in the selected tenant.
  const row = (
    await db.query(
      'SELECT expires_at FROM pii_reveals WHERE case_id=$1 AND actor_id=$2 AND expires_at>now() ORDER BY expires_at DESC LIMIT 1',
      [caseId, ctx.userId],
    )
  ).rows[0];
  return row ? new Date(row.expires_at).toISOString() : null;
}

/**
 * One case for the console. Traveller names, birth dates and document numbers are masked
 * in the response unless this actor holds an unexpired reveal for this case.
 */
export async function adminCase(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
): Promise<AdminCase> {
  const row = await caseRow(db, id);
  const p = decrypt<Application>(row.payload, `${row.tenant_id}:${row.id}`, key);
  const canReveal = ctx.role === 'admin' || ctx.role === 'staff';
  const revealedUntil = canReveal ? await activeReveal(db, ctx, row.id) : null;
  return {
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    status: row.status,
    tenantName: row.tenant_name,
    updatedAt: new Date(row.updated_at).toISOString(),
    destination: p.destination,
    startDate: p.startDate,
    endDate: p.endDate,
    paymentStatus: row.payment_status,
    attemptStatus: row.attempt_status,
    bindStatus: row.bind_status,
    travellers: p.travellers.map((t) =>
      revealedUntil
        ? {
            name: t.name,
            nationality: t.nationality,
            birthDate: t.birthDate,
            documentNumber: t.documentNumber,
          }
        : maskTraveller(t),
    ),
    revealedUntil,
    canReveal,
    synthetic: true,
  };
}

/** Starts a time-limited reveal for this actor and case; the typed reason is audited. */
export async function reveal(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { reason } = revealBody.parse(input);
  const row = await caseRow(db, id);
  await db.query(
    `INSERT INTO pii_reveals(id,tenant_id,actor_id,case_id,reason,expires_at) VALUES($1,$2,$3,$4,$5,now()+make_interval(mins => $6))`,
    [randomUUID(), ctx.tenantId, ctx.userId, row.id, reason, revealMinutes],
  );
  await audit(db, ctx, 'pii.revealed', { caseId: row.id, caseReference: row.reference, reason });
}

/** Ends this actor's reveals for the case now. A reveal can only end early, never extend. */
export async function endReveal(db: PoolClient, ctx: Context, id: string) {
  const row = await caseRow(db, id);
  const ended = await db.query(
    'UPDATE pii_reveals SET expires_at=now() WHERE case_id=$1 AND actor_id=$2 AND expires_at>now()',
    [row.id, ctx.userId],
  );
  if (ended.rowCount)
    await audit(db, ctx, 'pii.reveal_ended', { caseId: row.id, caseReference: row.reference });
}

type AuditRow = {
  id: string;
  action: string;
  createdAt: Date;
  actor: string;
  subject?: string | null;
  system_trigger?: 'payment' | 'teletour_approval' | null;
  cursor_at: string;
};
function pageOf(rows: AuditRow[], limit: number): AuditPage {
  const last = rows[limit - 1];
  return {
    items: rows
      .slice(0, limit)
      .map(({ cursor_at: _c, subject, createdAt, system_trigger, ...item }) => ({
        ...item,
        createdAt: new Date(createdAt).toISOString(),
        ...(subject ? { subject } : {}),
        // eTravel acted itself (delegated issue, migration 068): what triggered it.
        ...(system_trigger ? { systemTrigger: system_trigger } : {}),
      })),
    nextCursor: rows.length > limit ? encodeCursor(last.cursor_at, last.id) : null,
  };
}
function position(cursor: string | undefined) {
  const at = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !at) fail(400, 'INVALID_CURSOR', 'Audit page cursor is invalid.');
  return at;
}

/** A case's audit trail for admin and staff, in the same page shape as GET /cases/:id/audit. */
export async function caseAudit(db: PoolClient, id: string, input: unknown): Promise<AuditPage> {
  const { cursor, limit, group } = auditQuery.parse(input);
  const at = position(cursor);
  await caseRow(db, id);
  const rows = (
    await db.query(
      'SELECT id,action,created_at AS "createdAt",actor,system_trigger,cursor_at FROM operations_case_audit($1,$2,$3,$4,$5)',
      [
        id,
        group ? auditGroups[group as keyof typeof auditGroups] : null,
        at?.at ?? null,
        at?.id ?? null,
        limit + 1,
      ],
    )
  ).rows;
  return pageOf(rows, limit);
}

/** The console's own trail (role changes and reveals) for the selected operations tenant. */
export async function consoleAudit(db: PoolClient, input: unknown): Promise<AuditPage> {
  const { cursor, limit } = auditQuery.omit({ group: true }).strict().parse(input);
  const at = position(cursor);
  const values: unknown[] = [];
  let where = 'true';
  if (at) {
    values.push(at.at, at.id);
    where = '(a.created_at,a.id)<($1::timestamptz,$2::uuid)';
  }
  values.push(limit + 1);
  const rows = (
    await db.query(
      `SELECT a.id,a.action,a.created_at AS "createdAt",u.name AS actor,coalesce(t.name,a.case_reference,replace(r.kind,'_',' ')||' v'||r.version,'settings: '||replace(sv.section,'_',' ')||' v'||sv.version) AS subject,to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM admin_audit_events a JOIN users u ON u.id=a.actor_id LEFT JOIN users t ON t.id=a.target_user_id LEFT JOIN rule_set_versions r ON r.id=a.rule_version_id LEFT JOIN setting_versions sv ON sv.id=a.setting_version_id WHERE ${where} ORDER BY a.created_at DESC,a.id DESC LIMIT $${values.length}`,
      values,
    )
  ).rows;
  return pageOf(rows, limit);
}

export async function listUsers(db: PoolClient): Promise<AdminUsers> {
  // RLS: an operations admin reads the memberships, jurisdictions and requests of the
  // selected tenant only.
  const members = (
    await db.query(
      `SELECT m.user_id AS "userId",u.name,m.role,m.active,operations_member_invited(m.user_id) AS invited,
        coalesce((SELECT json_agg(json_build_object('scope',j.scope,'code',j.code,'label',j.label) ORDER BY j.scope,j.label)
          FROM jurisdiction_assignments j WHERE j.user_id=m.user_id AND j.tenant_id=m.tenant_id AND j.active),'[]') AS jurisdictions
       FROM memberships m JOIN users u ON u.id=m.user_id
       WHERE m.tenant_id::text=current_setting('app.tenant_id',true)
       ORDER BY m.active DESC,u.name`,
    )
  ).rows;
  const requests = (
    await db.query(
      `SELECT r.id,r.target_user_id AS "targetUserId",t.name AS "targetName",r.requested_by AS "requestedBy",
        q.name AS "requestedByName",r.reason,r.status,r.created_at AS "createdAt",d.name AS "decidedByName",
        r.action,r.remove_to AS "removeTo"
       FROM admin_role_requests r JOIN users t ON t.id=r.target_user_id JOIN users q ON q.id=r.requested_by
       LEFT JOIN users d ON d.id=r.decided_by
       ORDER BY (r.status='PENDING') DESC,r.created_at DESC LIMIT 50`,
    )
  ).rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() }));
  return { members, requests };
}

/** A member of the selected tenant (RLS: operations admins only), or 404. */
async function member(db: PoolClient, userId: string) {
  uuid.parse(userId);
  const row = (
    await db.query(
      `SELECT m.user_id,m.role,m.active,u.name FROM memberships m JOIN users u ON u.id=m.user_id
       WHERE m.user_id=$1 AND m.tenant_id::text=current_setting('app.tenant_id',true)`,
      [userId],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Member was not found.');
  return row as { user_id: string; role: string; active: boolean; name: string };
}

/** Writes through operations_set_member (migration 027), which repeats every rule. */
async function setMember(db: PoolClient, userId: string, role: string, active: boolean) {
  await db.query('SELECT operations_set_member($1,$2,$3)', [userId, role, active]);
}

function notSelf(ctx: Context, userId: string) {
  if (userId === ctx.userId)
    fail(403, 'SELF_CHANGE', 'Ask another admin to change your own access.');
}

/**
 * Synthetic invite: a user record with no linked sign-in identity and a staff or finance
 * membership. No message is sent; linking a real identity is PENDING (ADR-033).
 */
export async function invite(db: PoolClient, ctx: Context, input: unknown) {
  const body = inviteBody.parse(input);
  const id = randomUUID();
  await db.query("INSERT INTO users(id,issuer,subject,name) VALUES($1,'etravel-invite',$2,$3)", [
    id,
    id,
    body.name,
  ]);
  // The runtime role has no write grant on memberships; migration 027's function is the path.
  await db.query('SELECT operations_invite_member($1,$2)', [id, body.role]);
  await audit(db, ctx, 'member.invited', { targetUserId: id });
  return { userId: id };
}

export async function assignRole(db: PoolClient, ctx: Context, userId: string, input: unknown) {
  const { role } = roleBody.parse(input);
  notSelf(ctx, userId);
  const target = await member(db, userId);
  if (!target.active) fail(409, 'MEMBER_INACTIVE', 'Restore this member before changing roles.');
  if (target.role === role) return;
  refuseAdminRemoval(target);
  await setMember(db, userId, role, true);
  await audit(db, ctx, `member.role_${role}`, { targetUserId: userId });
}

export async function revoke(db: PoolClient, ctx: Context, userId: string) {
  notSelf(ctx, userId);
  const target = await member(db, userId);
  if (!target.active) return;
  refuseAdminRemoval(target);
  await setMember(db, userId, target.role, false);
  await audit(db, ctx, 'member.revoked', { targetUserId: userId });
}

/**
 * An active admin loses the role or access only through a REMOVE request a second admin (or
 * the admin themself, stepping down) approves (ADR-091, migration 075 repeats this).
 */
function refuseAdminRemoval(target: { role: string; active: boolean }) {
  if (target.role === 'admin' && target.active)
    fail(
      409,
      'FOUR_EYES_REQUIRED',
      'Removing an admin needs a second admin: send a removal request instead.',
    );
}

/**
 * First half of four-eyes: one admin asks for another member to become admin, or (with
 * `removeTo`) for another admin to become staff or finance, or to lose access.
 */
export async function requestAdmin(db: PoolClient, ctx: Context, userId: string, input: unknown) {
  const { reason, removeTo } = requestBody.parse(input);
  notSelf(ctx, userId);
  const target = await member(db, userId);
  if (removeTo) {
    if (!target.active || target.role !== 'admin')
      fail(409, 'NOT_ELIGIBLE', 'Only an active admin can be removed from the admin role.');
  } else if (!target.active || target.role === 'admin')
    fail(409, 'NOT_ELIGIBLE', 'Only an active staff or finance member can be made admin.');
  if (
    (
      await db.query(
        "SELECT 1 FROM admin_role_requests WHERE target_user_id=$1 AND tenant_id=$2 AND status='PENDING'",
        [userId, ctx.tenantId],
      )
    ).rowCount
  )
    fail(409, 'ALREADY_PENDING', 'A request for this member is already waiting for a decision.');
  const id = randomUUID();
  await db.query(
    'INSERT INTO admin_role_requests(id,tenant_id,target_user_id,requested_by,reason,status,action,remove_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      id,
      ctx.tenantId,
      userId,
      ctx.userId,
      reason,
      'PENDING',
      removeTo ? 'REMOVE' : 'GRANT',
      removeTo ?? null,
    ],
  );
  await audit(db, ctx, removeTo ? 'role.admin_removal_requested' : 'role.admin_requested', {
    targetUserId: userId,
    reason,
  });
  await notifyEvent(db, 'approval.admin.pending', id);
  return { id };
}

/** Second half: a different admin approves or rejects. Approval applies the role at once. */
export async function decideAdmin(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { approve } = decisionBody.parse(input);
  uuid.parse(id);
  const request = (await db.query('SELECT * FROM admin_role_requests WHERE id=$1 FOR UPDATE', [id]))
    .rows[0];
  if (!request) fail(404, 'NOT_FOUND', 'Request was not found.');
  if (request.status !== 'PENDING') fail(409, 'ALREADY_DECIDED', 'This request was decided.');
  const removal = request.action === 'REMOVE';
  // The target may agree to their own removal (stepping down); never to their own grant.
  if (request.requested_by === ctx.userId || (!removal && request.target_user_id === ctx.userId))
    fail(403, 'FOUR_EYES_REQUIRED', 'A second admin must decide this request.');
  await db.query('UPDATE admin_role_requests SET status=$2,decided_by=$3 WHERE id=$1', [
    id,
    approve ? 'APPROVED' : 'REJECTED',
    ctx.userId,
  ]);
  // Audit first: a step-down ends the actor's own admin role, after which the audit insert
  // (RLS: operations members only) would be refused.
  await audit(
    db,
    ctx,
    removal
      ? approve
        ? 'role.admin_removal_approved'
        : 'role.admin_removal_rejected'
      : approve
        ? 'role.admin_approved'
        : 'role.admin_rejected',
    { targetUserId: request.target_user_id },
  );
  if (approve) {
    const target = await member(db, request.target_user_id);
    if (!target.active) fail(409, 'MEMBER_INACTIVE', 'This member is no longer active.');
    if (removal) {
      if (target.role !== 'admin') fail(409, 'NOT_ELIGIBLE', 'This member is no longer an admin.');
      const others = (
        await db.query(
          "SELECT count(*)::int AS n FROM memberships WHERE tenant_id=$1 AND user_id<>$2 AND role='admin' AND active",
          [ctx.tenantId, request.target_user_id],
        )
      ).rows[0].n as number;
      if (!others) fail(409, 'LAST_ADMIN', 'The last active admin cannot be removed.');
      const revoked = request.remove_to === 'revoked';
      await setMember(db, request.target_user_id, revoked ? 'admin' : request.remove_to, !revoked);
    } else await setMember(db, request.target_user_id, 'admin', true);
  }
}

/**
 * The configured sign-in broker (ADR-050/051). Read from server configuration on each call,
 * never from a client; null while OIDC is not configured, so nobody is pending.
 */
export const brokerIssuer = () => process.env.OIDC_ISSUER || null;
const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

/**
 * People who signed in through the broker and hold no membership anywhere (ADR-051). Display
 * name and sign-in times only: no issuer subject, token or e-mail (the users table keeps none).
 */
export async function listPendingAccess(db: PoolClient): Promise<AdminPendingAccessList> {
  const issuer = brokerIssuer();
  const rows = issuer
    ? (
        await db.query(
          'SELECT user_id AS "userId",name,first_signin_at,last_signin_at FROM operations_pending_access($1)',
          [issuer],
        )
      ).rows
    : [];
  return {
    items: rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      firstSignInAt: iso(r.first_signin_at),
      lastSignInAt: iso(r.last_signin_at),
    })),
    signInConfigured: issuer !== null,
  };
}

/**
 * Gives a pending broker user a staff or finance membership in the selected operations
 * tenant through operations_invite_member (migration 027), audited as member.access_granted.
 * Admin is not offered: it still needs the four-eyes request (ADR-033). Idempotent: a repeat
 * for the same role answers ALREADY_GRANTED and writes nothing.
 */
export async function grantPendingAccess(
  db: PoolClient,
  ctx: Context,
  userId: string,
  input: unknown,
): Promise<AdminGrantResult> {
  const { role } = grantBody.parse(input);
  uuid.parse(userId);
  // Serialises concurrent grants for one user, so two clicks make one membership.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('operations.grant:'||$1,0))", [
    userId,
  ]);
  const status = (
    await db.query('SELECT operations_access_status($1,$2) AS status', [userId, brokerIssuer()])
  ).rows[0]?.status as string | null;
  if (status === 'unknown') fail(404, 'NOT_FOUND', 'User was not found.');
  if (status === 'not_oidc')
    fail(409, 'NOT_BROKER_USER', 'Only people who signed in through the sign-in broker qualify.');
  if (status === 'member') {
    // RLS: an operations admin reads memberships of the selected tenant only.
    const own = (
      await db.query(
        "SELECT role,active FROM memberships WHERE user_id=$1 AND tenant_id::text=current_setting('app.tenant_id',true)",
        [userId],
      )
    ).rows[0] as { role: string; active: boolean } | undefined;
    if (own?.active && own.role === role) return { userId, role, status: 'ALREADY_GRANTED' };
    fail(409, 'ALREADY_MEMBER', 'This person already has a workspace. Manage it under Members.');
  }
  if (status !== 'pending') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  await db.query('SELECT operations_invite_member($1,$2)', [userId, role]);
  await audit(db, ctx, 'member.access_granted', { targetUserId: userId });
  return { userId, role, status: 'GRANTED' };
}
