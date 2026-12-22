// Platform layer: Shared state, guards, row views and status helpers of the case platform.
// Moved unchanged from server/platform.ts (audit B5). The layers extend each other in order
// core -> workflows -> reads -> cases -> payments -> Platform; a layer only calls layers below it.
import { vientianeToday } from '../../shared/tripDates.js';
import { insuranceStage, type InsuranceStage } from '../../shared/insuranceStage.js';
import { delegatedReview } from '../../shared/insurerStatus.js';
import { randomUUID, createHmac } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Application,
  type Context,
  type DoubleCover,
  type CaseSummary,
  type ImportPage,
  type Quote,
  type Payment,
  type PaymentAttempt,
  type InsurerTask,
  type InsurerDecisionOutcome,
} from '../../shared/contracts.js';
import { demonstration } from '../config.js';
import { Database } from '../database.js';
import { fail } from '../auth.js';
import { individualTripFacts, insertIndividualTrip, tripArgs } from '../govBackfill.js';
import {
  contentHash,
  insuredHash,
  decrypt,
  reviewerProjection,
  hash,
  encodeCursor,
  decodeCursor,
} from '../domain.js';
import { DemoPaymentSimulator, type PaymentProvider } from '../payments.js';
import { EasyposGateway } from '../easypos.js';
import type { Integrations } from '../integrations.js';
import { loadFlags } from '../flags.js';
import { SharedLimiter } from '../rateLimit.js';
import { replacementMoney } from '../../shared/replacement.js';
import {
  auditActorSql,
  auditGroups,
  auditGroupIds,
  auditPageSize,
  type AuditPage,
} from '../../shared/audit.js';
import { type StageOrder } from '../../shared/teletour.js';
import { reviewInfo } from '../teletour.js';

export const uuid = z.string().uuid();
// Values the border list accepts (migration 031 and 069 CHECKs); anything else is shown
// as "Cannot confirm" rather than failing the payment or approval that fed it (ADR-081).
export const borderCoverage = new Set([
  'NOT_STARTED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'ISSUANCE_PENDING',
  'ISSUANCE_BLOCKED_PERMIT',
  'DEMO_CONFIRMED',
  'DEMO_DECLINED',
  'BIND_UNKNOWN',
  'CANNOT_CONFIRM',
  'DELEGATED_REVIEW_PENDING',
  'DELEGATED_DECLINED',
]);
export const borderPermit = new Set([
  'NOT_APPLICABLE',
  'NOT_SUBMITTED',
  'TOURISM_REVIEW',
  'SECURITY_REVIEW',
  'DEMO_APPROVED',
  'RETURNED',
  'REJECTED',
  'CANNOT_CONFIRM',
]);
export const borderMasked = /^[^\s*]\*\*\*( [^\s*]\*\*\*){0,5}$/;
export const auditQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(auditPageSize.max).default(auditPageSize.default),
    group: z.enum(auditGroupIds as [string, ...string[]]).optional(),
  })
  .strict();
export const expected = z.number().int().positive();
export type CaseRow = {
  id: string;
  cover_choice: { insurerId: string; productId: string } | null;
  tenant_id: string;
  owner_id: string;
  reference: string;
  kind: 'individual' | 'group';
  status: string;
  version: number;
  roster_version: number;
  payload: string;
  current_snapshot: string | null;
  updated_at: Date;
};
export type Decision = { stage: string; outcome: string; reason: string; createdAt: string };
export type Snapshot = {
  application: Application;
  reference: string;
  version: number;
  profile: { tenantId: string; kind: 'personal' | 'company'; ownerId: string; version: number };
  /** TeleTour only: the group's insurance stage when this version was submitted. */
  insuranceAtSubmission?: InsuranceStage;
};
export const sharedTrip = (p: Application) => ({
  kind: p.kind,
  startDate: p.startDate,
  endDate: p.endDate,
  destination: p.destination,
  destinationPlace: p.destinationPlace,
  travellers: p.travellers,
});
export const roles = (ctx: Context, allowed: string[]) => {
  if (!allowed.includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
};
export const quoteView = (q: Record<string, unknown>): Quote => ({
  id: String(q.id),
  insurerId: String(q.insurer_id),
  productId: String(q.product_id),
  productName: String(q.product_name),
  amountMinor: Number(q.amount_minor),
  currency: String(q.currency),
  expiresAt: new Date(q.expires_at as string).toISOString(),
  acceptedAt: q.accepted_at ? new Date(q.accepted_at as string).toISOString() : null,
  termsVersion: String(q.terms_version),
  synthetic: Boolean(q.synthetic),
});
export const paymentView = (
  p: Record<string, unknown>,
  attempts: PaymentAttempt[] = [],
): Payment => ({
  id: String(p.id),
  quoteId: String(p.quote_id),
  status: String(p.status),
  method: p.method as Payment['method'],
  amountMinor: Number(p.amount_minor),
  ...(({ creditMinor, chargeMinor, refundMinor }) => ({ creditMinor, chargeMinor, refundMinor }))(
    replacementMoney(Number(p.amount_minor), Number(p.credit_minor ?? 0)),
  ),
  currency: String(p.currency),
  synthetic: Boolean(p.synthetic),
  attempts: attempts.filter((a) => a.paymentId === String(p.id)),
});
export const iso = (value: unknown) => new Date(value as string).toISOString();
// A PENDING attempt past its expiry reads as EXPIRED even before anything writes it.
export const attemptColumns =
  "a.*,CASE WHEN a.status='PENDING' AND a.expires_at<=now() THEN 'EXPIRED' ELSE a.status END AS effective_status,now() AS server_time,payment_money_in_review(a.payment_id) AS money_in_review";
export const attemptView = (a: Record<string, unknown>): PaymentAttempt => ({
  id: String(a.id),
  paymentId: String(a.payment_id),
  attemptNo: Number(a.attempt_no),
  method: a.method as PaymentAttempt['method'],
  provider: a.provider as PaymentAttempt['provider'],
  reference: String(a.reference),
  qrPayload: a.qr_payload ? String(a.qr_payload) : null,
  amountMinor: Number(a.amount_minor),
  currency: String(a.currency),
  status: String(a.effective_status ?? a.status) as PaymentAttempt['status'],
  createdAt: iso(a.created_at),
  expiresAt: iso(a.expires_at),
  completedAt: a.completed_at ? iso(a.completed_at) : null,
  serverTime: iso(a.server_time ?? new Date()),
  moneyInReview: (a.money_in_review ?? null) as PaymentAttempt['moneyInReview'],
  synthetic: true,
});
export const insurerTaskView = (row: Record<string, unknown>): InsurerTask => ({
  id: String(row.id),
  caseReference: String(row.case_reference),
  insurerId: String(row.insurer_id),
  productName: String(row.product_name),
  travellerCount: Number(row.traveller_count),
  amountMinor: Number(row.amount_minor),
  currency: String(row.currency),
  status: 'PRE_REVIEW_DEMO',
  createdAt: new Date(row.created_at as string).toISOString(),
});

/** `insurer.workspace` (ADR-034); the key is repeated here to keep insurer.ts out of this module's imports. */
export const insurerWorkspaceFlagKey = 'insurer.workspace';
export const delegatedBindFlagKey = 'bind.delegated';
/** The insurer workspace answer that each demonstration bind outcome records. */
export const bindFromInsurer: Record<
  'confirm' | 'decline' | 'unknown',
  InsurerDecisionOutcome | null
> = {
  confirm: 'ACCEPTED_DEMO',
  decline: 'DECLINED_DEMO',
  unknown: null,
};

export class PlatformCore {
  /**
   * Attempts are synthetic: the demonstration simulator (ADR-027), or for LaoQR the EASYPOS
   * sandbox when PAYMENT_GATEWAY names it (ADR-106). In production the registry reports
   * `payment.collect` off and the demonstration guard refuses every payment route (staging in
   * partner test mode is the exception, ADR-108); live mode
   * is refused at startup because no live provider exists (ADR-047).
   */
  readonly paymentProvider: PaymentProvider;
  readonly paymentGateway?: EasyposGateway;
  constructor(
    readonly db: Database,
    integrations: Integrations,
  ) {
    if (integrations.mode('payment.collect') === 'live')
      throw new Error('No live payment provider is implemented (ADR-007, ADR-027).');
    this.paymentProvider = new DemoPaymentSimulator();
    if (db.config.paymentGateway)
      this.paymentGateway = new EasyposGateway(db.config.paymentGateway);
  }
  protected async attemptsFor(db: PoolClient, paymentIds: string[]) {
    if (!paymentIds.length) return [];
    return (
      await db.query(
        `SELECT ${attemptColumns} FROM payment_attempts a WHERE a.payment_id=ANY($1::uuid[]) ORDER BY a.attempt_no DESC`,
        [paymentIds],
      )
    ).rows.map(attemptView);
  }
  protected async recordMemberships(db: PoolClient, ctx: Context, caseId: string, ids: string[]) {
    if (!ids.length) return;
    await db.query(
      "INSERT INTO trip_memberships(id,case_id,tenant_id,source) SELECT unnest($1::uuid[]),$2,$3,'case'",
      [ids, caseId, ctx.tenantId],
    );
  }
  protected importDigest(value: unknown) {
    return createHmac('sha256', Buffer.from(this.db.config.key, 'base64'))
      .update(contentHash(value))
      .digest('hex');
  }
  protected demo() {
    if (!demonstration(this.db.config))
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'This workflow is available only in the isolated demonstration environment. Live partner and routing contracts are not configured.',
      );
  }
  protected payload(row: CaseRow) {
    return decrypt<Application>(row.payload, `${row.tenant_id}:${row.id}`, this.db.config.key);
  }
  protected async row(db: PoolClient, id: string, lock = false): Promise<CaseRow> {
    uuid.parse(id);
    const row = (
      await db.query(`SELECT * FROM cases WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])
    ).rows[0];
    if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
    return row;
  }
  protected async audit(
    db: PoolClient,
    ctx: Context,
    row: Pick<CaseRow, 'id' | 'tenant_id'>,
    action: string,
    snapshot: string | null = null,
  ) {
    await db.query(
      'INSERT INTO audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action) VALUES($1,$2,$3,$4,$5,$6)',
      [randomUUID(), row.tenant_id, row.id, snapshot, ctx.userId, action],
    );
  }
  /**
   * The bind task of one insurance snapshot and the insurer's own answer on its first
   * insured-set version (ADR-034): the final accept/decline when there is one, else the
   * latest referral. RLS lets the agency read decisions on its own cases only.
   */
  protected async insurerTaskState(db: PoolClient, snapshotId: string | null) {
    if (!snapshotId) return null;
    const task = (
      await db.query('SELECT id,insurer_tenant_id FROM insurer_tasks WHERE snapshot_id=$1', [
        snapshotId,
      ])
    ).rows[0];
    if (!task) return null;
    const decisions = (
      await db.query(
        'SELECT outcome,reason,created_at FROM insurer_decisions WHERE task_id=$1 AND set_version=1 ORDER BY created_at,id',
        [task.id],
      )
    ).rows as { outcome: InsurerDecisionOutcome; reason: string; created_at: Date }[];
    return {
      id: String(task.id),
      insurerTenantId: String(task.insurer_tenant_id),
      decision: decisions.find((d) => d.outcome !== 'REFERRED_DEMO') ?? decisions.at(-1) ?? null,
    };
  }
  /**
   * Whether the insurer answers this case in its own workspace: `insurer.workspace` is on
   * both for the acting agency (its side of the partner-portal ring) and for the case's
   * insurer, the latter resolved in that insurer tenant's flag scope (flag rules hold no case
   * or personal data). Then the agency cannot pick the outcome itself.
   */
  protected async insurerDecides(ctx: Context, insurerTenantId: string) {
    const read = (scope: Pick<Context, 'userId' | 'tenantId'>, role: Context['role']) =>
      this.db.tx(scope, async (db) => {
        await db.query('SET LOCAL transaction_read_only = on');
        const flags = await loadFlags(db, { tenantId: scope.tenantId, role });
        return flags[insurerWorkspaceFlagKey] === true;
      });
    return (
      (await read(ctx, ctx.role)) &&
      (await read({ userId: ctx.userId, tenantId: insurerTenantId }, 'insurer'))
    );
  }
  /** True while `bind.delegated` is on for the actor (ADR-034 amendment, migration 059). */
  protected async delegated(db: PoolClient, ctx: Pick<Context, 'tenantId' | 'role'>) {
    const flags = await loadFlags(db, { tenantId: ctx.tenantId, role: ctx.role });
    return flags[delegatedBindFlagKey] === true;
  }
  /**
   * Government dashboard count (ADR-073, migration 063): for a confirmed individual bind,
   * copies the trip dates, the number of people and the catalog destination ids beside the
   * bind. No name, birth date, document or amount. A typed destination is not recorded.
   */
  protected async recordIndividualTrip(
    db: PoolClient,
    row: Pick<CaseRow, 'id' | 'tenant_id' | 'kind'>,
    bindId: string,
    p: Application,
  ) {
    if (row.kind !== 'individual') return;
    const facts = individualTripFacts(p);
    if (!facts) return;
    await db.query(insertIndividualTrip, tripArgs(bindId, row.id, row.tenant_id, facts));
  }
  protected async outbox(db: PoolClient, row: CaseRow, event: string, resourceId: string) {
    await db.query(
      'INSERT INTO outbox_events(id,tenant_id,case_id,event_type,payload) VALUES($1,$2,$3,$4,$5)',
      [
        randomUUID(),
        row.tenant_id,
        row.id,
        event,
        JSON.stringify({ resourceId, caseId: row.id, synthetic: true }),
      ],
    );
  }
  protected async command(
    db: PoolClient,
    ctx: Context,
    key: string,
    operation: string,
    input: unknown,
    run: () => Promise<string>,
  ) {
    uuid.parse(key);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `${ctx.tenantId}:${key}`,
    ]);
    const digest = contentHash(input),
      prior = (
        await db.query('SELECT * FROM commands WHERE tenant_id=$1 AND key=$2', [ctx.tenantId, key])
      ).rows[0];
    if (prior) {
      if (prior.operation !== operation || prior.request_hash !== digest)
        fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
      return prior.resource_id as string;
    }
    const id = await run();
    await db.query('INSERT INTO commands VALUES($1,$2,$3,$4,$5)', [
      ctx.tenantId,
      key,
      operation,
      digest,
      id,
    ]);
    return id;
  }
  protected async decisions(db: PoolClient, snapshotId: string | null): Promise<Decision[]> {
    return (
      await db.query(
        'SELECT stage,outcome,reason,created_at AS "createdAt" FROM decisions WHERE snapshot_id=$1 ORDER BY created_at',
        [snapshotId],
      )
    ).rows;
  }
  protected profileIdentity(ctx: Context) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const kind: 'personal' | 'company' = ctx.role === 'customer' ? 'personal' : 'company';
    return { kind, owner: kind === 'personal' ? ctx.userId : ctx.tenantId };
  }
  protected async profileRow(db: PoolClient, ctx: Context, identity = this.profileIdentity(ctx)) {
    const { kind, owner } = identity;
    return (
      await db.query(
        'SELECT version,payload,created_at FROM profile_versions WHERE tenant_id=$1 AND kind=$2 AND owner_id=$3 ORDER BY version DESC LIMIT 1',
        [ctx.tenantId, kind, owner],
      )
    ).rows[0];
  }
  /** True once the insurer approved (in full or in part) a whole-trip refund of the case. */
  /**
   * Audit G5: other paid, uncancelled trips of this tenant whose latest paid version covers
   * one of these travellers (same nationality, birth date and document number) on
   * overlapping dates. Read-only advice shown before payment; it never blocks a purchase.
   * RLS and the explicit tenant filter keep the search inside the caller's own tenant.
   */
  protected async doubleCover(
    db: PoolClient,
    ctx: Context,
    caseId: string,
    p: Application,
  ): Promise<DoubleCover[]> {
    const key = (t: { nationality?: string; birthDate?: string; documentNumber?: string }) =>
      [t.nationality ?? '', t.birthDate ?? '', t.documentNumber ?? '']
        .map((v) => v.trim().toUpperCase().replace(/\s+/g, ''))
        .join('|');
    const mine = new Map<string, string>();
    for (const t of p.travellers) {
      if (t.documentNumber?.trim() && t.birthDate) mine.set(key(t), t.name);
    }
    if (mine.size === 0 || !p.startDate || !p.endDate) return [];
    const rows = (
      await db.query(
        `SELECT DISTINCT ON (s.case_id) s.case_id, c.reference, s.id, s.tenant_id, s.payload
           FROM payments pay JOIN snapshots s ON s.id = pay.snapshot_id
           JOIN cases c ON c.id = s.case_id
          WHERE pay.status = 'SIMULATED_SUCCEEDED' AND s.case_id <> $1
            AND s.tenant_id::text = $2
            AND NOT EXISTS (SELECT 1 FROM refund_requests r WHERE r.case_id = s.case_id
                  AND r.scope = 'trip' AND r.decision_status IN ('approved','partially_approved'))
          ORDER BY s.case_id, s.version DESC
          LIMIT 300`,
        [caseId, ctx.tenantId],
      )
    ).rows;
    const found: DoubleCover[] = [];
    for (const r of rows) {
      const other = decrypt<Snapshot>(
        r.payload,
        `${r.tenant_id}:${r.id}`,
        this.db.config.key,
      ).application;
      if (!(other.startDate <= p.endDate && p.startDate <= other.endDate)) continue;
      const people = [...new Set(other.travellers.map(key).filter((k) => mine.has(k)))].map((k) =>
        mine.get(k)!,
      );
      if (people.length)
        found.push({
          caseId: String(r.case_id),
          reference: String(r.reference),
          startDate: other.startDate,
          endDate: other.endDate,
          people,
        });
    }
    return found.sort((a, b) => a.startDate.localeCompare(b.startDate));
  }
  protected async tripCancelled(db: PoolClient, caseId: string) {
    return (
      (
        await db.query(
          `SELECT 1 FROM refund_requests WHERE case_id=$1 AND scope='trip'
             AND decision_status IN ('approved','partially_approved') LIMIT 1`,
          [caseId],
        )
      ).rowCount! > 0
    );
  }
  protected async status(
    db: PoolClient,
    row: CaseRow,
    decisions: Decision[],
    bindStatus?: string,
  ): Promise<string> {
    if (row.status === 'DRAFT') return 'DRAFT';
    // An approved whole-trip refund cancels the trip everywhere it is shown (G4, ADR-104),
    // as the wallet and the QR checks already do (retest R1).
    if (await this.tripCancelled(db, row.id)) return 'CANCELLED';
    if (decisions.some((d) => d.outcome === 'REJECTED')) return 'REJECTED';
    if (decisions.some((d) => d.outcome === 'RETURNED')) return 'CORRECTION_REQUIRED';
    const snapshot = (
      await db.query('SELECT purpose,legacy_review_required FROM snapshots WHERE id=$1', [
        row.current_snapshot,
      ])
    ).rows[0];
    if (!snapshot || snapshot.purpose !== 'insurance') return 'CANNOT_CONFIRM';
    const legacyReview = row.kind === 'group' && snapshot.legacy_review_required;
    if (legacyReview) {
      if (!decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED'))
        return 'TOURISM_REVIEW';
      if (!decisions.some((d) => d.stage === 'security' && d.outcome === 'DEMO_APPROVED'))
        return 'SECURITY_REVIEW';
    }
    if (bindStatus === 'SIMULATED_CONFIRMED') return 'DEMO_COMPLETE';
    if (bindStatus === 'SIMULATED_DECLINED') return 'DEMO_DECLINED';
    if (bindStatus === 'SIMULATED_UNKNOWN') return 'BIND_UNKNOWN';
    return 'READY_FOR_QUOTE';
  }
  /**
   * TeleTour status of one version. Approved only when both stages approved; the pending
   * stage follows the version's frozen order (default tourism, then security: ADR-036).
   */
  tourStatus(
    decisions: { stage: string; outcome: string }[],
    order: StageOrder = 'tourism_then_security',
  ): string {
    if (decisions.some((d) => d.outcome === 'REJECTED')) return 'REJECTED';
    if (decisions.some((d) => d.outcome === 'RETURNED')) return 'RETURNED';
    const approved = (stage: string) =>
      decisions.some((d) => d.stage === stage && d.outcome === 'DEMO_APPROVED');
    if (approved('tourism') && approved('security')) return 'DEMO_APPROVED';
    if (order === 'security_then_tourism')
      return approved('security') ? 'TOURISM_REVIEW' : 'SECURITY_REVIEW';
    return approved('tourism') ? 'SECURITY_REVIEW' : 'TOURISM_REVIEW';
  }
  protected async latestTour(db: PoolClient, caseId: string) {
    return (
      await db.query(
        "SELECT * FROM snapshots WHERE case_id=$1 AND purpose='teletour' ORDER BY version DESC LIMIT 1",
        [caseId],
      )
    ).rows[0];
  }
  /**
   * True when the case's current insurance snapshot came from an applied endorsement
   * (ADR-035, migration 029) and `tour` was reviewed for a different insured set.
   */
  protected async tourSuperseded(
    db: PoolClient,
    row: Pick<CaseRow, 'current_snapshot'>,
    tour: { insured_hash: string } | null | undefined,
  ) {
    if (!tour || !row.current_snapshot) return false;
    const amended = (
      await db.query(
        'SELECT s.insured_hash FROM agency_endorsement_applications a JOIN snapshots s ON s.id=a.to_snapshot WHERE a.to_snapshot=$1',
        [row.current_snapshot],
      )
    ).rows[0];
    return Boolean(amended && amended.insured_hash !== tour.insured_hash);
  }
  protected async financial(db: PoolClient, snapshotId: string | null) {
    return (
      await db.query(
        `SELECT EXISTS(SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1 AND p.status='SIMULATED_SUCCEEDED') AS paid,
          EXISTS(SELECT 1 FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 AND b.status='SIMULATED_CONFIRMED') AS bound,
          EXISTS(SELECT 1 FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 AND b.status='SIMULATED_CONFIRMED' AND b.authority='delegated_demo') AS delegated,
          (SELECT d.outcome FROM insurer_decisions d JOIN insurer_tasks t ON t.id=d.task_id WHERE t.snapshot_id=$1 AND d.set_version=1 AND d.outcome<>'REFERRED_DEMO' ORDER BY d.created_at,d.id LIMIT 1) AS decision,
          EXISTS(SELECT 1 FROM quotes q WHERE q.snapshot_id=$1 AND q.accepted_at IS NOT NULL) AS quote_accepted`,
        [snapshotId],
      )
    ).rows[0] as {
      paid: boolean;
      bound: boolean;
      delegated: boolean;
      decision: InsurerDecisionOutcome | null;
      quote_accepted: boolean;
    };
  }
  protected stage(f: {
    paid: boolean;
    bound: boolean;
    delegated: boolean;
    decision: InsurerDecisionOutcome | null;
    quote_accepted: boolean;
  }) {
    return insuranceStage({
      quoteAccepted: f.quote_accepted,
      paid: f.paid,
      bound: f.bound,
      review: delegatedReview(
        f.bound
          ? { status: 'SIMULATED_CONFIRMED', authority: f.delegated ? 'delegated_demo' : null }
          : null,
        f.decision,
      ),
    });
  }
  protected async summary(
    db: PoolClient,
    row: CaseRow,
    p: Application,
    status: string,
  ): Promise<CaseSummary> {
    return {
      insuranceStage: this.stage(await this.financial(db, row.current_snapshot)),
      id: row.id,
      reference: row.reference,
      kind: row.kind,
      status,
      version: row.version,
      destination: p.destination,
      startDate: p.startDate,
      endDate: p.endDate,
      travellerCount: p.travellers.length,
      updatedAt: new Date(row.updated_at).toISOString(),
      ...(p.destinationPlace ? { destinationProvinceId: p.destinationPlace.province.id } : {}),
    };
  }
  protected async importHistoryPage(
    db: PoolClient,
    id: string,
    input: unknown = {},
  ): Promise<ImportPage> {
    const { cursor } = z
      .object({ cursor: z.string().max(100).optional() })
      .strict()
      .parse(input);
    const match = cursor?.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f-]{36})$/);
    const date = match ? new Date(match[1]) : null;
    if (
      cursor !== undefined &&
      (!match ||
        !date ||
        Number.isNaN(date.valueOf()) ||
        match[1].startsWith('0000-') ||
        date.toISOString().slice(0, 19) !== match[1].slice(0, 19) ||
        !uuid.safeParse(match[2]).success)
    )
      fail(400, 'INVALID_CURSOR', 'Import page cursor is invalid.');
    const rows = (
      await db.query(
        `SELECT id,declared_source_kind AS "sourceKind",accepted_count AS "acceptedCount",error_count AS "errorCount",applied_version AS "appliedVersion",selected_source_rows AS "selectedSourceRows",created_at AS "createdAt",to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM import_batches WHERE case_id=$1${match ? ' AND (created_at,id)<($2::timestamptz,$3::uuid)' : ''} ORDER BY created_at DESC,id DESC LIMIT 11`,
        match ? [id, match[1], match[2]] : [id],
      )
    ).rows;
    const last = rows[9];
    return {
      items: rows.slice(0, 10).map(({ cursor_at: _cursorAt, ...item }) => item),
      nextCursor: rows.length > 10 ? `${last.cursor_at}|${last.id}` : null,
    };
  }
  /** Newest-first audit events for a case the caller can already see; RLS decides visibility. */
  protected async auditPage(db: PoolClient, id: string, input: unknown = {}): Promise<AuditPage> {
    const { cursor, limit, group } = auditQuery.parse(input);
    const position = cursor === undefined ? null : decodeCursor(cursor);
    if (cursor !== undefined && !position)
      fail(400, 'INVALID_CURSOR', 'Audit page cursor is invalid.');
    const values: unknown[] = [id];
    let where = 'a.case_id=$1';
    if (group) {
      values.push(auditGroups[group as keyof typeof auditGroups]);
      where += ` AND split_part(a.action,'.',1)=ANY($${values.length}::text[])`;
    }
    if (position) {
      values.push(position.at, position.id);
      where += ` AND (a.created_at,a.id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`;
    }
    values.push(limit + 1);
    const rows = (
      await db.query(
        `SELECT a.id,a.action,a.created_at AS "createdAt",${auditActorSql},to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM audit_events a JOIN users u ON u.id=a.actor_id LEFT JOIN cases c ON c.id=a.case_id WHERE ${where} ORDER BY a.created_at DESC,a.id DESC LIMIT $${values.length}`,
        values,
      )
    ).rows;
    const last = rows[limit - 1];
    return {
      items: rows
        .slice(0, limit)
        .map(({ cursor_at: _cursorAt, systemTrigger, ...item }) =>
          systemTrigger ? { ...item, systemTrigger } : item,
        ),
      nextCursor: rows.length > limit ? encodeCursor(last.cursor_at, last.id) : null,
    };
  }
  /**
   * Premium the trip already holds (ADR-103): the cash of every successful payment on the case,
   * any version, less refunds the insurer approved. The next version's payment uses it as
   * credit, so a replaced ePolicy is never charged twice.
   */
  protected async heldMinor(db: PoolClient, caseId: string) {
    const r = (
      await db.query(
        `SELECT coalesce((SELECT sum(p.amount_minor-p.credit_minor) FROM payments p
            JOIN quotes q ON q.id=p.quote_id
            WHERE q.case_id=$1 AND p.status='SIMULATED_SUCCEEDED'),0)
          - coalesce((SELECT sum(approved_minor) FROM refund_requests WHERE case_id=$1
            AND decision_status IN ('approved','partially_approved')),0) AS held,
          (SELECT p.currency FROM payments p JOIN quotes q ON q.id=p.quote_id
            WHERE q.case_id=$1 AND p.status='SIMULATED_SUCCEEDED' LIMIT 1) AS currency`,
        [caseId],
      )
    ).rows[0];
    return { heldMinor: Math.max(0, Number(r.held)), currency: r.currency as string | null };
  }
  /** The open change of a paid ePolicy on this case, if any (ADR-103). */
  protected async openReplacementRow(db: PoolClient, caseId: string) {
    return (
      (
        await db.query("SELECT * FROM policy_replacements WHERE case_id=$1 AND status='open'", [
          caseId,
        ])
      ).rows[0] ?? null
    );
  }
  /**
   * Opens the replacement of a paid individual ePolicy (owner decision, 18 Dec 2026): allowed
   * until the trip ends, never after a cancellation or refund. Before the trip starts anything
   * may change; once it started only traveller names may (checked at submit).
   */
  protected async openReplacement(db: PoolClient, ctx: Context, row: CaseRow) {
    if (
      (
        await db.query(
          `SELECT 1 FROM refund_requests WHERE case_id=$1 AND (request_status IN ('draft','submitted')
            OR decision_status IN ('approved','partially_approved'))`,
          [row.id],
        )
      ).rowCount
    )
      fail(
        409,
        'REFUND_EXISTS',
        'This trip has a cancellation or refund request, so its ePolicy cannot be changed.',
      );
    const p = this.payload(row),
      today = vientianeToday(this.now());
    if (today > p.endDate)
      fail(409, 'TRIP_ENDED', 'This trip has ended, so its ePolicy cannot be changed.');
    await db.query(
      'INSERT INTO policy_replacements(id,case_id,tenant_id,from_snapshot,from_case_version,names_only,opened_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        randomUUID(),
        row.id,
        row.tenant_id,
        row.current_snapshot,
        row.version,
        today >= p.startDate,
        ctx.userId,
      ],
    );
    await this.audit(db, ctx, row, 'policy.replacement.opened', row.current_snapshot);
  }
  protected async reviewItems(
    db: PoolClient,
    rows: {
      id: string;
      tenant_id: string;
      case_id: string;
      version: number;
      stage: string;
      payload: string;
      snapshot_hash: string;
    }[],
  ) {
    const result = [];
    for (const row of rows) {
      const p = decrypt<Snapshot>(row.payload, `${row.tenant_id}:${row.id}`, this.db.config.key),
        decisions = await this.decisions(db, row.id);
      result.push({
        id: row.id,
        caseId: row.case_id,
        reference: p.reference,
        version: row.version,
        stage: row.stage,
        payload: reviewerProjection(p.application),
        snapshotHash: row.snapshot_hash,
        insuranceAtSubmission: p.insuranceAtSubmission ?? null,
        decisions,
        // teletour.v2 versions carry their frozen order, SLA clocks and return comments.
        teletour: await reviewInfo(db, row.id, decisions),
      });
    }
    return result;
  }
  protected async ready(db: PoolClient, ctx: Context, id: string) {
    const row = await this.row(db, id, true);
    this.purchaseRole(ctx, row);
    const p = this.payload(row),
      decisions = await this.decisions(db, row.current_snapshot);
    if ((await this.status(db, row, decisions)) !== 'READY_FOR_QUOTE')
      fail(
        409,
        'REVIEW_REQUIRED',
        'Submit the current version and complete the required review stages first.',
      );
    const snapshot = (await db.query('SELECT * FROM snapshots WHERE id=$1', [row.current_snapshot]))
      .rows[0];
    if (!snapshot || snapshot.insured_hash !== insuredHash(p.travellers))
      fail(409, 'INSURED_SET_CHANGED', 'The insured set does not match the submission.');
    return { row, p, snapshot };
  }
  protected purchaseRole(ctx: Context, row: CaseRow) {
    if (
      (row.kind === 'group' && ctx.role !== 'submitter') ||
      (row.kind === 'individual' && ctx.role !== 'customer')
    )
      fail(403, 'ROLE_DENIED', 'This workspace cannot purchase this application type.');
  }
  protected async quoteRow(db: PoolClient, id: string, lock = false) {
    uuid.parse(id);
    const q = (
      await db.query(
        `SELECT q.* FROM quotes q JOIN cases c ON c.id=q.case_id AND c.current_snapshot=q.snapshot_id WHERE q.id=$1${lock ? ' FOR UPDATE OF q' : ''}`,
        [id],
      )
    ).rows[0];
    if (!q) fail(404, 'NOT_FOUND', 'Current quote was not found.');
    return q;
  }
  /** The current-version payment with its case, both locked; the actor must be its purchaser. */
  protected async lockedPayment(db: PoolClient, ctx: Context, paymentId: string) {
    uuid.parse(paymentId);
    const initial = (
      await db.query(
        'SELECT q.case_id,p.snapshot_id FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE p.id=$1',
        [paymentId],
      )
    ).rows[0];
    if (!initial) fail(404, 'NOT_FOUND', 'Payment was not found.');
    const current = await this.row(db, initial.case_id, true);
    this.purchaseRole(ctx, current);
    if (current.current_snapshot !== initial.snapshot_id)
      fail(409, 'SNAPSHOT_CHANGED', 'This payment belongs to a superseded version.');
    const p = (
      await db.query(
        'SELECT p.*,q.case_id,q.snapshot_id,q.insurer_id,q.product_name FROM payments p JOIN quotes q ON q.id=p.quote_id JOIN cases c ON c.id=q.case_id AND c.current_snapshot=q.snapshot_id WHERE p.id=$1 FOR UPDATE OF p',
        [paymentId],
      )
    ).rows[0];
    if (!p) fail(404, 'NOT_FOUND', 'Payment was not found.');
    return { current, p };
  }
  protected async attemptRow(db: PoolClient, id: string) {
    return attemptView(
      (await db.query(`SELECT ${attemptColumns} FROM payment_attempts a WHERE a.id=$1`, [id]))
        .rows[0],
    );
  }
  /** Accepts only the 43-character base64url token a QR carries; anything else is unknown. */
  protected tokenHash(token: unknown) {
    const parsed = z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .safeParse(token);
    return parsed.success ? hash(parsed.data) : null;
  }
  /** Fixed-window limit per client address for the signed-out verify endpoint (ADR-031). */
  readonly publicVerifyLimiter = new SharedLimiter('public.verify', 30, 60_000);
  /** Clock for handle expiry; tests may replace it. */
  now = () => new Date();
}
