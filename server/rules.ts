import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import {
  diffRuleBodies,
  parseRuleBody,
  ruleKinds,
  ruleReaders,
  syntheticRuleDefaults,
  type ActiveRules,
  type RuleDiff,
  type RuleKind,
  type RuleVersion,
  type RuleVersionList,
} from '../shared/rules.js';
import { fail } from './auth.js';
import { publishedExchangeRates } from './catalog.js';

/**
 * GOP thresholds are written in kip (ADR-071). A draft copied from a version approved in USD
 * before that is converted at the published USD rate, or starts from the kip defaults when no
 * rate is published; editing or submitting a USD body is refused.
 */
async function lakThresholds(db: PoolClient, kind: RuleKind, body: unknown) {
  if (kind !== 'gop_thresholds') return body;
  const b = body as { currency: string; autoReviewBelow: number; seniorReviewAbove: number };
  if (b.currency === 'LAK') return body;
  const usd = (await publishedExchangeRates(db)).rates.USD;
  if (!usd) return { ...b, ...syntheticRuleDefaults.gop_thresholds, currency: 'LAK' };
  return {
    ...b,
    currency: 'LAK',
    autoReviewBelow: Math.round(b.autoReviewBelow * usd),
    seniorReviewAbove: Math.round(b.seniorReviewAbove * usd),
  };
}
function assertLak(kind: RuleKind, body: unknown) {
  if (kind === 'gop_thresholds' && (body as { currency: string }).currency !== 'LAK')
    fail(422, 'CURRENCY_LAK', 'Guarantee of payment thresholds are in kip (LAK).');
}

// Rules as configuration (ADR-039, migration 033). Every function runs in a runtime-role
// transaction for the actor. RLS and the rule_set_versions trigger repeat the role,
// tenant, author and four-eyes checks made here. Values are synthetic placeholders.

const uuid = z.string().uuid();
const note = z.string().trim().min(1).max(300).nullable().optional();
const createBody = z
  .object({
    kind: z.enum(ruleKinds),
    /** Copy the body of an existing version of the same kind; else the synthetic default. */
    fromVersionId: uuid.optional(),
    note,
  })
  .strict();
const editBody = z.object({ body: z.unknown(), note, expectedRevision: z.number().int() }).strict();
const decisionBody = z
  .object({ approve: z.boolean(), reason: z.string().trim().min(10).max(500).optional() })
  .strict();
const listQuery = z.object({ kind: z.enum(ruleKinds).optional() }).strict();
const diffQuery = z.object({ from: uuid, to: uuid }).strict();
const activeQuery = z.object({ kind: z.enum(ruleKinds).optional() }).strict();

const columns = `v.id,v.kind,v.version,v.status,v.body,v.note,v.revision,
 v.created_by AS "createdById",c.name AS "createdByName",v.created_at AS "createdAt",
 v.updated_at AS "updatedAt",v.submitted_by AS "submittedById",s.name AS "submittedByName",
 v.submitted_at AS "submittedAt",d.name AS "decidedByName",v.decided_at AS "decidedAt",
 v.decision_reason AS "decisionReason",v.retired_at AS "retiredAt"`;
const from = `rule_set_versions v JOIN users c ON c.id=v.created_by
 LEFT JOIN users s ON s.id=v.submitted_by LEFT JOIN users d ON d.id=v.decided_by`;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const shape = (r: Record<string, unknown>): RuleVersion =>
  ({
    ...r,
    createdAt: iso(r.createdAt as Date),
    updatedAt: iso(r.updatedAt as Date),
    submittedAt: iso(r.submittedAt as Date | null),
    decidedAt: iso(r.decidedAt as Date | null),
    retiredAt: iso(r.retiredAt as Date | null),
    synthetic: true,
  }) as RuleVersion;

async function audit(db: PoolClient, ctx: Context, action: string, id: string, reason?: string) {
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,rule_version_id,reason) VALUES($1,$2,$3,$4,$5,$6)',
    [randomUUID(), ctx.tenantId, ctx.userId, `rules.${action}`, id, reason ?? null],
  );
}

/** One version of the selected operations tenant (RLS), or 404. `lock` takes a row lock. */
async function version(db: PoolClient, id: string, lock = false): Promise<RuleVersion> {
  uuid.parse(id);
  const row = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE v.id=$1${lock ? ' FOR UPDATE OF v' : ''}`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Rule version was not found.');
  return shape(row);
}

export async function listRuleVersions(db: PoolClient, input: unknown): Promise<RuleVersionList> {
  const { kind } = listQuery.parse(input);
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE ($1::text IS NULL OR v.kind=$1) ORDER BY v.kind,v.version DESC LIMIT 300`,
      [kind ?? null],
    )
  ).rows;
  return { items: rows.map(shape), synthetic: true };
}

export const getRuleVersion = (db: PoolClient, id: string) => version(db, id);

/** A new draft: a copy of another version of the same kind, or the synthetic default. */
export async function createDraft(db: PoolClient, ctx: Context, input: unknown) {
  const body = createBody.parse(input);
  let source: unknown = syntheticRuleDefaults[body.kind];
  if (body.fromVersionId) {
    const base = await version(db, body.fromVersionId);
    if (base.kind !== body.kind)
      fail(422, 'KIND_MISMATCH', 'Copy a version of the same rule kind.');
    source = base.body;
  }
  const parsed = parseRuleBody(body.kind, await lakThresholds(db, body.kind, source));
  // Serialise version numbers per kind in this tenant; a lost race answers 409 CONFLICT.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `rules:${ctx.tenantId}:${body.kind}`,
  ]);
  const next = (
    await db.query(
      "SELECT coalesce(max(version),0)+1 AS n FROM rule_set_versions WHERE kind=$1 AND tenant_id::text=current_setting('app.tenant_id',true)",
      [body.kind],
    )
  ).rows[0].n as number;
  const id = randomUUID();
  await db.query(
    'INSERT INTO rule_set_versions(id,tenant_id,kind,version,body,note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id, ctx.tenantId, body.kind, next, JSON.stringify(parsed), body.note ?? null, ctx.userId],
  );
  await audit(db, ctx, 'draft_created', id);
  return version(db, id);
}

function assertAuthor(ctx: Context, v: RuleVersion) {
  if (v.createdById !== ctx.userId)
    fail(403, 'AUTHOR_ONLY', 'Only the author can change or submit this draft.');
}

export async function editDraft(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { body, note: text, expectedRevision } = editBody.parse(input);
  const current = await version(db, id, true);
  if (current.status !== 'draft')
    fail(409, 'NOT_DRAFT', 'Only a draft can change. Start a new draft from this version.');
  assertAuthor(ctx, current);
  if (current.revision !== expectedRevision)
    fail(409, 'STALE_REVISION', 'This draft changed since you opened it. Reload and try again.');
  const parsed = parseRuleBody(current.kind, body);
  assertLak(current.kind, parsed);
  await db.query('UPDATE rule_set_versions SET body=$2,note=$3 WHERE id=$1', [
    id,
    JSON.stringify(parsed),
    text === undefined ? current.note : text,
  ]);
  await audit(db, ctx, 'draft_edited', id);
  return version(db, id);
}

export async function submitDraft(db: PoolClient, ctx: Context, id: string) {
  const current = await version(db, id, true);
  if (current.status !== 'draft') fail(409, 'NOT_DRAFT', 'This version was already submitted.');
  assertAuthor(ctx, current);
  // Re-validate in case the contract tightened since the draft was saved.
  assertLak(current.kind, parseRuleBody(current.kind, current.body));
  await db.query("UPDATE rule_set_versions SET status='submitted',submitted_by=$2 WHERE id=$1", [
    id,
    ctx.userId,
  ]);
  await audit(db, ctx, 'submitted', id);
  return version(db, id);
}

/**
 * Four-eyes decision by an admin or finance member who neither wrote nor submitted the
 * version. Approval retires the kind's current approved version in the same transaction.
 */
export async function decide(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { approve, reason } = decisionBody.parse(input);
  uuid.parse(id);
  const kind = (await db.query('SELECT kind FROM rule_set_versions WHERE id=$1', [id])).rows[0]
    ?.kind as RuleKind | undefined;
  if (!kind) fail(404, 'NOT_FOUND', 'Rule version was not found.');
  // Lock every version of this kind so two approvals cannot race past each other.
  await db.query(
    "SELECT id FROM rule_set_versions WHERE kind=$1 AND tenant_id::text=current_setting('app.tenant_id',true) ORDER BY id FOR UPDATE",
    [kind],
  );
  const current = await version(db, id);
  if (current.status !== 'submitted')
    fail(409, 'NOT_SUBMITTED', 'Only a submitted version can be decided.');
  if (current.createdById === ctx.userId || current.submittedById === ctx.userId)
    fail(403, 'FOUR_EYES_REQUIRED', 'A second admin or finance member must decide this version.');
  if (!approve && !reason)
    fail(422, 'REASON_REQUIRED', 'Give a reason of at least 10 characters to reject.');
  parseRuleBody(current.kind, current.body);
  if (approve) {
    const retired = (
      await db.query(
        "UPDATE rule_set_versions SET status='retired' WHERE kind=$1 AND status='approved' AND tenant_id::text=current_setting('app.tenant_id',true) RETURNING id",
        [kind],
      )
    ).rows;
    for (const r of retired) await audit(db, ctx, 'retired', r.id);
  }
  await db.query(
    'UPDATE rule_set_versions SET status=$2,decided_by=$3,decision_reason=$4 WHERE id=$1',
    [id, approve ? 'approved' : 'rejected', ctx.userId, reason ?? null],
  );
  await audit(db, ctx, approve ? 'approved' : 'rejected', id, reason);
  return version(db, id);
}

export async function diffVersions(db: PoolClient, input: unknown): Promise<RuleDiff> {
  const q = diffQuery.parse(input);
  const a = await version(db, q.from),
    b = await version(db, q.to);
  if (a.kind !== b.kind) fail(422, 'KIND_MISMATCH', 'Compare two versions of the same rule kind.');
  const pick = (v: RuleVersion) => ({
    id: v.id,
    kind: v.kind,
    version: v.version,
    status: v.status,
  });
  return { from: pick(a), to: pick(b), changes: diffRuleBodies(a.body, b.body) };
}

/** Roles that read at least one kind; everyone else is refused with 403. */
export function assertRuleReader(ctx: Context) {
  if (!ruleReaders[ctx.role]?.length)
    fail(403, 'ROLE_DENIED', 'Your role does not use these rules.');
}

/**
 * The approved version per kind the actor's role may read, falling back to the labelled
 * synthetic default where none is approved. The database function repeats the role filter.
 */
export async function activeRules(
  db: PoolClient,
  ctx: Context,
  input: unknown,
): Promise<ActiveRules> {
  const { kind } = activeQuery.parse(input);
  const allowed = ruleReaders[ctx.role];
  if (kind && !allowed.includes(kind))
    fail(403, 'ROLE_DENIED', 'Your role does not use this rule kind.');
  const rows = (
    await db.query(
      'SELECT kind,id,version,body,approved_at AS "approvedAt" FROM rules_active_for_actor()',
    )
  ).rows as { kind: RuleKind; id: string; version: number; body: unknown; approvedAt: Date }[];
  const items = allowed
    .filter((k) => !kind || k === kind)
    .map((k) => {
      const row = rows.find((r) => r.kind === k);
      return row
        ? {
            kind: k,
            source: 'approved' as const,
            versionId: row.id,
            version: row.version,
            approvedAt: new Date(row.approvedAt).toISOString(),
            body: parseRuleBody(k, row.body),
          }
        : {
            kind: k,
            source: 'synthetic_default' as const,
            versionId: null,
            version: null,
            approvedAt: null,
            body: syntheticRuleDefaults[k],
          };
    });
  return { items, synthetic: true, notSignedTerms: true };
}
