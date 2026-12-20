import { priceFor } from '../shared/products.js';
import { startDateErrors, vientianeToday } from '../shared/tripDates.js';
import { productCatalog, quotableProduct, serviceTimes } from './catalog.js';
import { assertQuotable, insurerDirectory, insurerName } from './insurerDirectory.js';
import { insuranceStage, type InsuranceStage } from '../shared/insuranceStage.js';
import {
  DELEGATED_DECLINED,
  DELEGATED_REVIEW_PENDING,
  delegatedReview,
  ePolicyStatus,
} from '../shared/insurerStatus.js';
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  ageBandsOn,
  applicationSchema,
  personalProfileSchema,
  companyProfileSchema,
  type Application,
  type Context,
  type CaseDetail,
  type DoubleCover,
  type CaseSummary,
  type ImportPage,
  type Quote,
  type Payment,
  type PaymentAttempt,
  type Profile,
  type Traveller,
  type InsurerTask,
  type InsurerDecisionOutcome,
  type WalletCard,
  type WalletPayload,
} from '../shared/contracts.js';
import { Database } from './database.js';
import { fail } from './auth.js';
import { destinationIds } from './references.js';
import { individualTripFacts, insertIndividualTrip, tripArgs } from './govBackfill.js';
import {
  contentHash,
  insuredHash,
  encrypt,
  decrypt,
  reviewerProjection,
  validateSubmission,
  validateLegacyGroupSubmission,
  parseManifest,
  validateInsuranceSubmission,
  hash,
  encodeCursor,
  decodeCursor,
} from './domain.js';
import { notify, notifyEvent } from './notifications.js';
import { metrics } from './observability.js';
import { legacyPersonId, openPermitAssessment } from './refunds.js';
import { DemoPaymentSimulator, type PaymentProvider } from './payments.js';
import type { Integrations } from './integrations.js';
import { loadFlags } from './flags.js';
import { SharedLimiter } from './rateLimit.js';
import {
  publicVerifyFlag,
  publicView,
  vientianeDate,
  type PublicVerification,
  maskName,
} from './support.js';
import { shortRefFromHash } from '../shared/qrRef.js';
import { namesOnlyChange, replacementMoney } from '../shared/replacement.js';
import {
  auditActorSql,
  auditGroups,
  auditGroupIds,
  auditPageSize,
  delegatedIssueAction,
  type AuditPage,
} from '../shared/audit.js';
import { stageOpen, teletourFlag, type StageOrder } from '../shared/teletour.js';
import {
  assertReady,
  fieldCommentsSchema,
  loadPolicy,
  recordComments,
  recordSubmission,
  reviewInfo,
  submissionFor,
} from './teletour.js';

const uuid = z.string().uuid();
// Values the border list accepts (migration 031 and 069 CHECKs); anything else is shown
// as "Cannot confirm" rather than failing the payment or approval that fed it (ADR-081).
const borderCoverage = new Set([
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
const borderPermit = new Set([
  'NOT_APPLICABLE',
  'NOT_SUBMITTED',
  'TOURISM_REVIEW',
  'SECURITY_REVIEW',
  'DEMO_APPROVED',
  'RETURNED',
  'REJECTED',
  'CANNOT_CONFIRM',
]);
const borderMasked = /^[^\s*]\*\*\*( [^\s*]\*\*\*){0,5}$/;
const auditQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(auditPageSize.max).default(auditPageSize.default),
    group: z.enum(auditGroupIds as [string, ...string[]]).optional(),
  })
  .strict();
const expected = z.number().int().positive();
type CaseRow = {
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
type Decision = { stage: string; outcome: string; reason: string; createdAt: string };
type Snapshot = {
  application: Application;
  reference: string;
  version: number;
  profile: { tenantId: string; kind: 'personal' | 'company'; ownerId: string; version: number };
  /** TeleTour only: the group's insurance stage when this version was submitted. */
  insuranceAtSubmission?: InsuranceStage;
};
const sharedTrip = (p: Application) => ({
  kind: p.kind,
  startDate: p.startDate,
  endDate: p.endDate,
  destination: p.destination,
  destinationPlace: p.destinationPlace,
  travellers: p.travellers,
});
const roles = (ctx: Context, allowed: string[]) => {
  if (!allowed.includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
};
const quoteView = (q: Record<string, unknown>): Quote => ({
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
const paymentView = (p: Record<string, unknown>, attempts: PaymentAttempt[] = []): Payment => ({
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
const iso = (value: unknown) => new Date(value as string).toISOString();
// A PENDING attempt past its expiry reads as EXPIRED even before anything writes it.
const attemptColumns =
  "a.*,CASE WHEN a.status='PENDING' AND a.expires_at<=now() THEN 'EXPIRED' ELSE a.status END AS effective_status,now() AS server_time";
const attemptView = (a: Record<string, unknown>): PaymentAttempt => ({
  id: String(a.id),
  paymentId: String(a.payment_id),
  attemptNo: Number(a.attempt_no),
  method: a.method as PaymentAttempt['method'],
  provider: 'demo-simulator',
  reference: String(a.reference),
  qrPayload: a.qr_payload ? String(a.qr_payload) : null,
  amountMinor: Number(a.amount_minor),
  currency: String(a.currency),
  status: String(a.effective_status ?? a.status) as PaymentAttempt['status'],
  createdAt: iso(a.created_at),
  expiresAt: iso(a.expires_at),
  completedAt: a.completed_at ? iso(a.completed_at) : null,
  serverTime: iso(a.server_time ?? new Date()),
  synthetic: true,
});
const insurerTaskView = (row: Record<string, unknown>): InsurerTask => ({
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
const insurerWorkspaceFlagKey = 'insurer.workspace';
const delegatedBindFlagKey = 'bind.delegated';
/** The insurer workspace answer that each demonstration bind outcome records. */
const bindFromInsurer: Record<'confirm' | 'decline' | 'unknown', InsurerDecisionOutcome | null> = {
  confirm: 'ACCEPTED_DEMO',
  decline: 'DECLINED_DEMO',
  unknown: null,
};

export class Platform {
  /**
   * The only payment provider is the demonstration simulator (ADR-027). In production the
   * registry reports `payment.collect` off and the demonstration guard refuses every payment
   * route; live mode is refused at startup because no live provider exists (ADR-047).
   */
  readonly paymentProvider: PaymentProvider;
  constructor(
    readonly db: Database,
    integrations: Integrations,
  ) {
    if (integrations.mode('payment.collect') === 'live')
      throw new Error('No live payment provider is implemented (ADR-007, ADR-027).');
    this.paymentProvider = new DemoPaymentSimulator();
  }
  private async attemptsFor(db: PoolClient, paymentIds: string[]) {
    if (!paymentIds.length) return [];
    return (
      await db.query(
        `SELECT ${attemptColumns} FROM payment_attempts a WHERE a.payment_id=ANY($1::uuid[]) ORDER BY a.attempt_no DESC`,
        [paymentIds],
      )
    ).rows.map(attemptView);
  }
  private async recordMemberships(db: PoolClient, ctx: Context, caseId: string, ids: string[]) {
    if (!ids.length) return;
    await db.query(
      "INSERT INTO trip_memberships(id,case_id,tenant_id,source) SELECT unnest($1::uuid[]),$2,$3,'case'",
      [ids, caseId, ctx.tenantId],
    );
  }
  async insurerTasks(ctx: Context): Promise<InsurerTask[]> {
    roles(ctx, ['insurer']);
    this.demo();
    return this.db.tx(ctx, async (db) =>
      (
        await db.query(
          'SELECT * FROM insurer_tasks WHERE insurer_tenant_id=$1 ORDER BY created_at DESC LIMIT 100',
          [ctx.tenantId],
        )
      ).rows.map(insurerTaskView),
    );
  }
  async insurerTask(ctx: Context, id: string): Promise<InsurerTask> {
    roles(ctx, ['insurer']);
    this.demo();
    uuid.parse(id);
    return this.db.tx(ctx, async (db) => {
      const task = (
        await db.query('SELECT * FROM insurer_tasks WHERE id=$1 AND insurer_tenant_id=$2', [
          id,
          ctx.tenantId,
        ])
      ).rows[0];
      if (!task) fail(404, 'NOT_FOUND', 'Insurer task was not found.');
      return insurerTaskView(task);
    });
  }
  /** Keeps membership ids for unchanged travellers; also used by agency endorsement apply. */
  groupTravellers(previous: Traveller[], incoming: Traveller[]) {
    const known = new Set(previous.map((row) => row.membershipId).filter(Boolean));
    const prior = new Map(previous.map((row) => [row.membershipId, row]));
    const identity = (row: Traveller) =>
      contentHash([row.nationality, row.birthDate, row.documentNumber]);
    const unchanged = new Map<string, string[]>();
    for (const row of previous) {
      if (!row.membershipId) continue;
      const key = identity(row);
      unchanged.set(key, [...(unchanged.get(key) ?? []), row.membershipId]);
    }
    const used = new Set<string>();
    const supplied = new Set<string>();
    const created: string[] = [];
    const rows = incoming.map((row) => {
      const { membershipId, ...data } = row;
      if (membershipId && (!known.has(membershipId) || supplied.has(membershipId)))
        fail(409, 'MEMBERSHIP_CHANGED', 'Refresh the group roster before saving.');
      if (membershipId) supplied.add(membershipId);
      // shortcut: a changed document identity gets a new QR; verified corrections need an owner rule.
      const exact = unchanged.get(identity(row));
      const id =
        (membershipId && identity(prior.get(membershipId)!) === identity(row)
          ? membershipId
          : null) ??
        (!membershipId && exact?.length === 1 ? exact[0] : null) ??
        randomUUID();
      if (used.has(id)) fail(409, 'MEMBERSHIP_CHANGED', 'Refresh the group roster before saving.');
      used.add(id);
      if (!known.has(id)) created.push(id);
      return { ...data, membershipId: id };
    });
    return { rows, created };
  }
  private importDigest(value: unknown) {
    return createHmac('sha256', Buffer.from(this.db.config.key, 'base64'))
      .update(contentHash(value))
      .digest('hex');
  }
  private demo() {
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'This workflow is available only in the isolated demonstration environment. Live partner and routing contracts are not configured.',
      );
  }
  private payload(row: CaseRow) {
    return decrypt<Application>(row.payload, `${row.tenant_id}:${row.id}`, this.db.config.key);
  }
  private async row(db: PoolClient, id: string, lock = false): Promise<CaseRow> {
    uuid.parse(id);
    const row = (
      await db.query(`SELECT * FROM cases WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])
    ).rows[0];
    if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
    return row;
  }
  private async audit(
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
  private async insurerTaskState(db: PoolClient, snapshotId: string | null) {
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
  private async insurerDecides(ctx: Context, insurerTenantId: string) {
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
  private async delegated(db: PoolClient, ctx: Pick<Context, 'tenantId' | 'role'>) {
    const flags = await loadFlags(db, { tenantId: ctx.tenantId, role: ctx.role });
    return flags[delegatedBindFlagKey] === true;
  }
  /** A group's current TeleTour version is approved for the case's current insured set. */
  private async tourReady(db: PoolClient, row: CaseRow, snapshot: Record<string, any>) {
    if (row.kind !== 'group' || snapshot.legacy_review_required) return true;
    const tour = await this.latestTour(db, row.id);
    return Boolean(
      tour &&
      this.tourStatus(await this.decisions(db, tour.id)) === 'DEMO_APPROVED' &&
      Number(tour.roster_version ?? 1) === Number(row.roster_version) &&
      tour.insured_hash === snapshot.insured_hash,
    );
  }
  /**
   * Issues the demo ePolicy for a paid, unbound current version under delegated insurer
   * authority (migration 059): a SIMULATED_CONFIRMED bind marked `delegated_demo`, the
   * traveller QR handles, and audit. A group waits for its TeleTour approval. Returns true
   * when it bound. Synthetic: no real cover; live use needs a signed delegation agreement.
   */
  private async issueDelegated(db: PoolClient, ctx: Context, row: CaseRow) {
    if (!row.current_snapshot || !(await this.delegated(db, ctx))) return false;
    const snapshot = (await db.query('SELECT * FROM snapshots WHERE id=$1', [row.current_snapshot]))
      .rows[0];
    const p = this.payload(row);
    if (!snapshot || snapshot.insured_hash !== insuredHash(p.travellers)) return false;
    const quote = (
      await db.query(
        `SELECT q.id FROM quotes q JOIN payments p ON p.quote_id=q.id AND p.status='SIMULATED_SUCCEEDED'
          WHERE q.snapshot_id=$1 AND NOT EXISTS(SELECT 1 FROM bind_attempts b WHERE b.quote_id=q.id)
          ORDER BY q.expires_at DESC LIMIT 1`,
        [snapshot.id],
      )
    ).rows[0];
    if (!quote || !(await this.tourReady(db, row, snapshot))) return false;
    if (
      (
        await db.query(
          'SELECT 1 FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1',
          [snapshot.id],
        )
      ).rowCount
    )
      return false;
    const bindId = randomUUID();
    await db.query(
      "INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status,authority) VALUES($1,$2,$3,$4,'SIMULATED_CONFIRMED','delegated_demo')",
      [bindId, row.id, row.tenant_id, quote.id],
    );
    await this.recordIndividualTrip(db, row, bindId, p);
    await this.ensureVerificationHandles(
      db,
      ctx,
      row.id,
      p.travellers,
      snapshot.insured_hash,
      snapshot.id,
    );
    // Shown as eTravel acting, with its trigger, never as the signed-in person (UX test N3).
    await this.audit(db, ctx, row, delegatedIssueAction, snapshot.id);
    await notifyEvent(db, 'policy.issued', row.id, bindId);
    // The chosen insurer reviews an individual trip after issue; a group's task was queued
    // at payment (owner decision, 15 Dec 2026).
    if (row.kind !== 'group') {
      const paid = (
        await db.query(
          "SELECT p.*,q.snapshot_id,q.insurer_id,q.product_name FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.id=$1 AND p.status='SIMULATED_SUCCEEDED'",
          [quote.id],
        )
      ).rows[0];
      if (paid) await this.queueInsurerReview(db, ctx, row, paid);
    }
    return true;
  }
  /**
   * Feeds the border officer list from this case (ADR-081, owner decision D2, 12 Dec 2026):
   * a group once its current TeleTour version is approved, at its planned entry and exit
   * checkpoints; an individual trip once paid, at its planned entry checkpoint only. One row
   * per traveller who holds a QR. Each row is the existing projection (masked name, QR hash
   * and short reference, the two statuses from the verification check). Anything no longer
   * wanted is withdrawn by `border_feed_sync` (migration 069), which also feeds nothing for a
   * cancelled trip. Synthetic only (ADR-011).
   */
  private async syncBorderFeed(db: PoolClient, ctx: Context, caseId: string) {
    const row = await this.row(db, caseId);
    const rows: Record<string, unknown>[] = [];
    let plan: { checkpoint: string; direction: 'entry' | 'exit'; date: string }[] = [];
    if (row.kind === 'group') {
      const tour = await this.latestTour(db, row.id);
      const approved =
        tour &&
        Number(tour.roster_version ?? 1) === Number(row.roster_version) &&
        this.tourStatus(await this.decisions(db, tour.id)) === 'DEMO_APPROVED';
      if (approved) {
        const app = decrypt<Snapshot>(
          tour.payload,
          `${row.tenant_id}:${tour.id}`,
          this.db.config.key,
        ).application;
        if (app.entryBorder)
          plan.push({ checkpoint: app.entryBorder.id, direction: 'entry', date: app.startDate });
        if (app.exitBorder)
          plan.push({ checkpoint: app.exitBorder.id, direction: 'exit', date: app.endDate });
      }
    } else if (await this.coveredSnapshot(db, row)) {
      const covered = await this.coveredSnapshot(db, row);
      const paid = (
        await db.query(
          "SELECT 1 FROM payments WHERE snapshot_id=$1 AND status='SIMULATED_SUCCEEDED'",
          [covered],
        )
      ).rowCount;
      // The checkpoint of the version in force (ADR-103): a draft change is not yet in force.
      const app =
        covered === row.current_snapshot
          ? this.payload(row)
          : decrypt<Snapshot>(
              (await db.query('SELECT payload FROM snapshots WHERE id=$1', [covered])).rows[0]
                .payload,
              `${row.tenant_id}:${covered}`,
              this.db.config.key,
            ).application;
      if (paid && app.entryBorder)
        plan.push({ checkpoint: app.entryBorder.id, direction: 'entry', date: app.startDate });
    }
    plan = plan.filter((item) => /^[A-Za-z0-9-]{1,32}$/.test(item.checkpoint));
    if (plan.length) {
      const handles = (
        await db.query(
          'SELECT token_hash,membership_id FROM verification_handles WHERE case_id=$1 ORDER BY traveller_index',
          [row.id],
        )
      ).rows as { token_hash: string; membership_id: string }[];
      const travellers: Record<string, unknown>[] = [];
      for (const handle of handles) {
        const check = await this.verificationFor(db, row.tenant_id, handle.token_hash);
        if (!check?.traveller || check.cancelled || !/^[0-9a-f]{64}$/.test(handle.token_hash))
          continue;
        const masked = maskName(check.traveller.name).split(' ').slice(0, 6).join(' ');
        if (!borderMasked.test(masked)) continue;
        travellers.push({
          traveller: handle.membership_id,
          masked_name: masked,
          qr_ref: shortRefFromHash(handle.token_hash),
          qr_hash: handle.token_hash,
          coverage: borderCoverage.has(check.statuses.insurance.status)
            ? check.statuses.insurance.status
            : 'CANNOT_CONFIRM',
          permit: borderPermit.has(check.statuses.teletour.status)
            ? check.statuses.teletour.status
            : 'CANNOT_CONFIRM',
        });
      }
      // An opaque group id and label from the case id (never the case reference).
      const digest = hash(`border-group:${row.id}`);
      const group =
        row.kind === 'group' && travellers.length >= 2 && travellers.length <= 500
          ? {
              group_key: `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`,
              group_label: `G-${shortRefFromHash(digest).slice(0, 6)}`,
              group_size: travellers.length,
            }
          : { group_key: null, group_label: null, group_size: null };
      for (const item of plan)
        for (const traveller of travellers) rows.push({ ...item, ...traveller, ...group });
    }
    await db.query('SELECT border_feed_sync($1,$2::jsonb)', [row.id, JSON.stringify(rows)]);
  }
  /**
   * Government dashboard count (ADR-073, migration 063): for a confirmed individual bind,
   * copies the trip dates, the number of people and the catalog destination ids beside the
   * bind. No name, birth date, document or amount. A typed destination is not recorded.
   */
  private async recordIndividualTrip(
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
  private async outbox(db: PoolClient, row: CaseRow, event: string, resourceId: string) {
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
  private async command(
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
  private async decisions(db: PoolClient, snapshotId: string | null): Promise<Decision[]> {
    return (
      await db.query(
        'SELECT stage,outcome,reason,created_at AS "createdAt" FROM decisions WHERE snapshot_id=$1 ORDER BY created_at',
        [snapshotId],
      )
    ).rows;
  }
  private profileIdentity(ctx: Context) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const kind: 'personal' | 'company' = ctx.role === 'customer' ? 'personal' : 'company';
    return { kind, owner: kind === 'personal' ? ctx.userId : ctx.tenantId };
  }
  private async profileRow(db: PoolClient, ctx: Context, identity = this.profileIdentity(ctx)) {
    const { kind, owner } = identity;
    return (
      await db.query(
        'SELECT version,payload,created_at FROM profile_versions WHERE tenant_id=$1 AND kind=$2 AND owner_id=$3 ORDER BY version DESC LIMIT 1',
        [ctx.tenantId, kind, owner],
      )
    ).rows[0];
  }
  async profile(ctx: Context): Promise<Profile> {
    const { kind, owner } = this.profileIdentity(ctx);
    return this.db.tx(ctx, async (db) => {
      const row = await this.profileRow(db, ctx);
      return {
        kind,
        version: row?.version ?? 0,
        details: row
          ? decrypt(
              row.payload,
              `${ctx.tenantId}:${kind}:${owner}:${row.version}`,
              this.db.config.key,
            )
          : null,
        updatedAt: row ? new Date(row.created_at).toISOString() : null,
      };
    });
  }
  async saveProfile(ctx: Context, input: unknown): Promise<Profile> {
    const { kind, owner } = this.profileIdentity(ctx);
    const schema = kind === 'personal' ? personalProfileSchema : companyProfileSchema;
    const body = z
      .object({ expectedVersion: z.number().int().min(0), details: schema })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${ctx.tenantId}:${kind}:${owner}:profile`,
      ]);
      const current = await this.profileRow(db, ctx);
      if ((current?.version ?? 0) !== body.expectedVersion)
        fail(409, 'PROFILE_CHANGED', 'This profile changed. Refresh before saving.');
      const version = body.expectedVersion + 1;
      await db.query(
        'INSERT INTO profile_versions(tenant_id,kind,owner_id,version,payload,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
        [
          ctx.tenantId,
          kind,
          owner,
          version,
          encrypt(body.details, `${ctx.tenantId}:${kind}:${owner}:${version}`, this.db.config.key),
          ctx.userId,
        ],
      );
    });
    return this.profile(ctx);
  }
  /** True once the insurer approved (in full or in part) a whole-trip refund of the case. */
  /**
   * Audit G5: other paid, uncancelled trips of this tenant whose latest paid version covers
   * one of these travellers (same nationality, birth date and document number) on
   * overlapping dates. Read-only advice shown before payment; it never blocks a purchase.
   * RLS and the explicit tenant filter keep the search inside the caller's own tenant.
   */
  private async doubleCover(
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
  private async tripCancelled(db: PoolClient, caseId: string) {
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
  private async status(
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
  private async latestTour(db: PoolClient, caseId: string) {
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
  private async tourSuperseded(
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
  private async financial(db: PoolClient, snapshotId: string | null) {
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
  private stage(f: {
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
  private async summary(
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
  async list(ctx: Context) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      const rows = (await db.query('SELECT * FROM cases ORDER BY updated_at DESC LIMIT 100'))
        .rows as CaseRow[];
      const result: CaseSummary[] = [];
      for (const row of rows) {
        const decisions = await this.decisions(db, row.current_snapshot);
        const bind = (
          await db.query(
            'SELECT b.status,b.authority,q.insurer_id FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0];
        result.push(
          await this.summary(
            db,
            row,
            this.payload(row),
            await this.status(db, row, decisions, bind?.status),
          ),
        );
      }
      return result;
    });
  }
  /**
   * Offline policy wallet (ADR-028): one minimal card per case in the selected tenant that has
   * a successful demonstration payment or a demonstration insurer outcome on its current
   * version. Only names, references, dates, package and statuses leave the server; document
   * numbers and birth dates never do, because the client keeps this payload on the phone.
   */
  async wallet(ctx: Context): Promise<WalletPayload> {
    roles(ctx, ['customer']);
    return this.db.tx(ctx, async (db) => {
      const directory = await insurerDirectory(db);
      const rows = (
        await db.query(
          // A trip whose paid ePolicy is being changed keeps its card (ADR-103).
          `SELECT * FROM cases c WHERE (status<>'DRAFT' AND current_snapshot IS NOT NULL)
            OR EXISTS(SELECT 1 FROM policy_replacements r WHERE r.case_id=c.id AND r.status='open')
           ORDER BY updated_at DESC LIMIT 50`,
        )
      ).rows as CaseRow[];
      const cards: WalletCard[] = [];
      for (const row of rows) {
        // The version in force: the paid one while a change is open (ADR-103).
        const snap = await this.coveredSnapshot(db, row);
        if (!snap) continue;
        const money = (
          await db.query(
            'SELECT p.status AS payment,q.product_name,q.insurer_id,b.status AS bind,b.authority AS bind_authority FROM payments p JOIN quotes q ON q.id=p.quote_id LEFT JOIN bind_attempts b ON b.quote_id=q.id WHERE p.snapshot_id=$1',
            [snap],
          )
        ).rows[0];
        if (!money || (money.payment !== 'SIMULATED_SUCCEEDED' && !money.bind)) continue;
        const p =
          snap === row.current_snapshot
            ? this.payload(row)
            : decrypt<Snapshot>(
                (await db.query('SELECT payload FROM snapshots WHERE id=$1', [snap])).rows[0]
                  .payload,
                `${row.tenant_id}:${snap}`,
                this.db.config.key,
              ).application;
        const brand = directory.insurers.find((i) => i.id === money.insurer_id);
        // D1 (12 Dec 2026): a delegated issue reads "insurer review pending" until it accepts.
        const review = delegatedReview(
          money.bind ? { status: money.bind, authority: money.bind_authority } : null,
          (await this.insurerTaskState(db, snap))?.decision?.outcome,
        );
        const handles = (
          await db.query(
            'SELECT h.id,h.traveller_index,h.token_cipher,h.membership_id,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.case_id=$1',
            [row.id],
          )
        ).rows;
        // An approved refund cancels the whole trip or the people it names (retest R1).
        const refunds = (
          await db.query(
            `SELECT scope,selected_people FROM refund_requests WHERE case_id=$1
               AND decision_status IN ('approved','partially_approved')`,
            [row.id],
          )
        ).rows as { scope: string; selected_people: string[] }[];
        const tripCancelled = refunds.some((r) => r.scope === 'trip');
        const cancelledPeople = new Set(refunds.flatMap((r) => r.selected_people));
        const handleFor = (traveller: Traveller, index: number) =>
          handles.find((h) =>
            h.source === 'case'
              ? h.membership_id === traveller.membershipId
              : h.legacy_anchor_id === snap && Number(h.traveller_index) === index,
          );
        const tokenFor = (handle: (typeof handles)[number] | undefined) =>
          handle
            ? decrypt<string>(
                handle.token_cipher,
                `${ctx.tenantId}:${handle.id}`,
                this.db.config.key,
              )
            : null;
        cards.push({
          caseId: row.id,
          reference: row.reference,
          kind: row.kind,
          destination: p.destination,
          startDate: p.startDate,
          endDate: p.endDate,
          travellers: p.travellers.map((traveller, index) => {
            const handle = handleFor(traveller, index);
            const cancelled =
              tripCancelled ||
              cancelledPeople.has(legacyPersonId(String(snap), index)) ||
              Boolean(handle && cancelledPeople.has(String(handle.membership_id)));
            return {
              name: traveller.name,
              verificationToken: cancelled ? null : tokenFor(handle),
              cancelled,
            };
          }),
          cancelled: tripCancelled,
          packageName: money.product_name ?? null,
          insurerName: brand?.name.en ?? null,
          paymentStatus: money.payment ?? null,
          insurerStatus: money.bind ?? null,
          bindAuthority: money.bind_authority ?? null,
          insurerReview: review,
          ePolicyStatus: ePolicyStatus(money.bind, money.bind_authority, review),
          insurerHotline: brand?.hotline ?? null,
          synthetic: true,
        });
      }
      return { generatedAt: new Date().toISOString(), cards };
    });
  }
  async page(ctx: Context, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const params = z
      .object({
        q: z.string().trim().max(80).default(''),
        kind: z.enum(['all', 'individual', 'group']).default('all'),
        state: z.enum(['all', 'draft', 'submitted']).default('all'),
        offset: z.coerce.number().int().min(0).max(10000).default(0),
      })
      .strict()
      .parse(input);
    const condition =
      "WHERE ($1='' OR position(lower($1) in lower(reference))>0) AND ($2='all' OR kind=$2) AND ($3='all' OR status=upper($3))";
    return this.db.tx(ctx, async (db) => {
      const values = [params.q, params.kind, params.state],
        total = Number(
          (await db.query(`SELECT count(*) FROM cases ${condition}`, values)).rows[0].count,
        ),
        rows = (
          await db.query(
            `SELECT * FROM cases ${condition} ORDER BY updated_at DESC,id DESC LIMIT 20 OFFSET $4`,
            [...values, params.offset],
          )
        ).rows as CaseRow[],
        items: CaseSummary[] = [];
      for (const row of rows) {
        const decisions = await this.decisions(db, row.current_snapshot);
        const bind = (
          await db.query(
            'SELECT b.status,b.authority,q.insurer_id FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0];
        items.push(
          await this.summary(
            db,
            row,
            this.payload(row),
            await this.status(db, row, decisions, bind?.status),
          ),
        );
      }
      return {
        items,
        total,
        offset: params.offset,
        nextOffset:
          params.offset + items.length < total && params.offset + items.length <= 10000
            ? params.offset + items.length
            : null,
      };
    });
  }
  private async importHistoryPage(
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
  private async auditPage(db: PoolClient, id: string, input: unknown = {}): Promise<AuditPage> {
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
  async auditTrail(ctx: Context, id: string, input: unknown): Promise<AuditPage> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      // Same 404 as case detail when RLS hides the case, before any audit row is read.
      await this.row(db, id);
      return this.auditPage(db, id, input);
    });
  }
  async importsPage(ctx: Context, id: string, input: unknown): Promise<ImportPage> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      await this.row(db, id);
      return this.importHistoryPage(db, id, input);
    });
  }
  async detail(ctx: Context, id: string): Promise<CaseDetail> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    let insurerTenantId: string | null = null;
    const detail = await this.db.tx(ctx, async (db): Promise<CaseDetail> => {
      const row = await this.row(db, id),
        p = this.payload(row),
        decisions = await this.decisions(db, row.current_snapshot);
      const quotes = (
        await db.query('SELECT * FROM quotes WHERE snapshot_id=$1 ORDER BY expires_at DESC', [
          row.current_snapshot,
        ])
      ).rows.map(quoteView);
      const paymentRows = (
        await db.query(
          'SELECT p.* FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1',
          [row.current_snapshot],
        )
      ).rows;
      const attempts = await this.attemptsFor(
        db,
        paymentRows.map((p) => String(p.id)),
      );
      const payments = paymentRows.map((p) => paymentView(p, attempts));
      const bind =
        (
          await db.query(
            'SELECT b.status,b.authority FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0] ?? null;
      const provisional =
        (
          await db.query(
            'SELECT status,created_at AS "createdAt" FROM provisional_confirmations WHERE snapshot_id=$1',
            [row.current_snapshot],
          )
        ).rows[0] ?? null;
      const taskState = await this.insurerTaskState(db, row.current_snapshot);
      insurerTenantId = taskState?.insurerTenantId ?? null;
      const insurerTask = taskState
        ? {
            status: taskState.decision?.outcome ?? ('PRE_REVIEW_DEMO' as const),
            insurerDecides: false,
            decidedAt: taskState.decision
              ? new Date(taskState.decision.created_at).toISOString()
              : null,
            // An accept carries no reason; a decline or referral reason is the insurer's
            // message to the agency (synthetic, free of traveller data by policy).
            reason:
              taskState.decision && taskState.decision.outcome !== 'ACCEPTED_DEMO'
                ? taskState.decision.reason
                : null,
          }
        : null;
      const snapshot = (
        await db.query(
          'SELECT payload,snapshot_hash,insured_hash,legacy_review_required FROM snapshots WHERE id=$1',
          [row.current_snapshot],
        )
      ).rows[0];
      const insuranceSnapshot =
        row.kind === 'group' && snapshot
          ? decrypt<Snapshot>(
              snapshot.payload,
              `${ctx.tenantId}:${row.current_snapshot}`,
              this.db.config.key,
            )
          : null;
      const insuranceEntry = insuranceSnapshot?.application.entryPoint
        ? {
            entryPoint: insuranceSnapshot.application.entryPoint,
            entryBorder: insuranceSnapshot.application.entryBorder,
          }
        : null;
      const tourRow = row.kind === 'group' ? await this.latestTour(db, id) : null;
      const tourDecisions = tourRow ? await this.decisions(db, tourRow.id) : [];
      const tourOrder = tourRow ? (await submissionFor(db, tourRow.id))?.stage_order : undefined;
      const tourSnapshot = tourRow
        ? decrypt<Snapshot>(tourRow.payload, `${ctx.tenantId}:${tourRow.id}`, this.db.config.key)
        : null;
      const tour =
        tourRow && tourSnapshot
          ? {
              snapshotId: tourRow.id as string,
              snapshotHash: tourRow.snapshot_hash as string,
              version: Number(tourRow.version),
              rosterVersion:
                tourRow.roster_version === null ? null : Number(tourRow.roster_version),
              status: this.tourStatus(tourDecisions, tourOrder),
              payload: tourSnapshot.application,
              decisions: tourDecisions,
            }
          : null;
      // Group and individual trips both carry traveller QR handles (wallet, ADR-028). A trip
      // cancelled by an approved refund shows none: its QR no longer passes a check (G4).
      const cancelled = await this.tripCancelled(db, id);
      const verification = (
        await db.query(
          'SELECT h.id,h.traveller_index,h.token_cipher,h.membership_id,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.case_id=$1 AND NOT $2::boolean ORDER BY h.traveller_index',
          [id, cancelled],
        )
      ).rows
        .filter((handle) =>
          handle.source === 'case'
            ? p.travellers.some((traveller) => traveller.membershipId === handle.membership_id)
            : handle.legacy_anchor_id === row.current_snapshot ||
              handle.legacy_anchor_id === tourRow?.id,
        )
        .map((handle) => ({
          token: decrypt<string>(
            handle.token_cipher,
            `${ctx.tenantId}:${handle.id}`,
            this.db.config.key,
          ),
          travellerIndex: Number(handle.traveller_index),
          membershipId: handle.membership_id as string,
        }));
      // Replacing a paid ePolicy (ADR-103): the open change, the premium already held (shown
      // as credit until the current version is paid) and how many paid versions it replaced.
      const openChange = await this.openReplacementRow(db, id);
      const replacement = openChange ? { namesOnly: Boolean(openChange.names_only) } : null;
      const currentPaid = payments.some((x) => x.status === 'SIMULATED_SUCCEEDED');
      const held = currentPaid ? null : await this.heldMinor(db, id);
      const doubleCover = currentPaid || cancelled ? [] : await this.doubleCover(db, ctx, id, p);
      const replacedVersions = Number(
        (
          await db.query(
            `SELECT count(DISTINCT p.snapshot_id)::int AS n FROM payments p JOIN quotes q ON q.id=p.quote_id
              WHERE q.case_id=$1 AND p.status='SIMULATED_SUCCEEDED'
               AND p.snapshot_id IS DISTINCT FROM $2::uuid`,
            [id, row.current_snapshot],
          )
        ).rows[0].n,
      );
      const audit = await this.auditPage(db, id);
      const importPage = await this.importHistoryPage(db, id);
      // The traveller-facing version: the first submission reads 1. `version` counts every
      // saved draft edit (optimistic locking), so it already reads 2 at the first submit.
      const submissions = Number(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM snapshots WHERE case_id=$1 AND purpose='insurance' AND ($2::uuid IS NULL OR version <= (SELECT version FROM snapshots WHERE id=$2))",
            [id, row.current_snapshot],
          )
        ).rows[0].n,
      );
      return {
        ...(await this.summary(db, row, p, await this.status(db, row, decisions, bind?.status))),
        payload: p,
        rosterVersion: Number(row.roster_version),
        submissionNumber: row.current_snapshot ? submissions : submissions + 1,
        snapshotId: row.current_snapshot,
        snapshotHash: snapshot?.snapshot_hash ?? null,
        demoBindReady: Boolean(
          row.kind === 'individual' ||
          snapshot?.legacy_review_required ||
          (tourRow &&
            this.tourStatus(tourDecisions) === 'DEMO_APPROVED' &&
            Number(tourRow.roster_version ?? 1) === Number(row.roster_version) &&
            tourRow.insured_hash === snapshot?.insured_hash),
        ),
        decisions,
        tour,
        insuranceEntry,
        verification,
        quotes,
        payments,
        coverChoice: row.cover_choice ?? null,
        bind: bind
          ? { ...bind, review: delegatedReview(bind, taskState?.decision?.outcome) }
          : null,
        provisional,
        insurerTask,
        tourNeedsResubmission: await this.tourSuperseded(db, row, tourRow),
        replacement,
        credit:
          held && held.heldMinor > 0 && held.currency
            ? { heldMinor: held.heldMinor, currency: held.currency }
            : null,
        replacedVersions,
        doubleCover,
        audit: audit.items,
        auditNextCursor: audit.nextCursor,
        errors: [
          ...validateInsuranceSubmission(p),
          // A draft cannot be submitted once its start date has passed (H1).
          ...(row.status === 'DRAFT' && !replacement?.namesOnly
            ? startDateErrors(p.startDate, vientianeToday(this.now()))
            : []),
        ],
        imports: importPage.items,
        importsNextCursor: importPage.nextCursor,
      };
    });
    // Under delegated authority the insurer reviews after issue, so the agency never waits.
    if (detail.insurerTask && insurerTenantId)
      detail.insurerTask.insurerDecides =
        !(await this.db.tx(ctx, (db) => this.delegated(db, ctx))) &&
        (await this.insurerDecides(ctx, insurerTenantId));
    return detail;
  }
  async create(ctx: Context, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    // A group draft may start before its destination is entered; saving and submitting still require one.
    const p = (
      (input as { kind?: unknown } | null)?.kind === 'group'
        ? applicationSchema.extend({
            destination: applicationSchema.shape.destination.or(z.literal('')).default(''),
          })
        : applicationSchema
    ).parse(input);
    if (ctx.role === 'customer' && p.kind !== 'individual')
      fail(403, 'ROLE_DENIED', 'Use an operator workspace for group tours.');
    if (ctx.role !== 'customer' && p.kind !== 'group')
      fail(403, 'ROLE_DENIED', 'Use your individual workspace for personal travel.');
    const members = p.kind === 'group' ? this.groupTravellers([], p.travellers) : null;
    const stored = members ? { ...p, travellers: members.rows } : p;
    const id = randomUUID(),
      reference = `ET-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    await this.db.tx(ctx, async (db) => {
      await db.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,$5,'DRAFT',$6)",
        [
          id,
          ctx.tenantId,
          ctx.userId,
          reference,
          p.kind,
          encrypt(stored, `${ctx.tenantId}:${id}`, this.db.config.key),
        ],
      );
      if (members) await this.recordMemberships(db, ctx, id, members.created);
      await this.audit(db, ctx, { id, tenant_id: ctx.tenantId }, 'application.created');
    });
    return this.detail(ctx, id);
  }
  async update(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const body = z
      .object({
        expectedVersion: expected,
        payload: applicationSchema,
        importBatchId: uuid.optional(),
        importSelection: z
          .array(
            z
              .object({
                index: z.number().int().min(0).max(999),
                sourceRow: z.number().int().min(2),
                proof: z.string().regex(/^[0-9a-f]{64}$/),
              })
              .strict(),
          )
          .min(1)
          .max(1000)
          .optional(),
      })
      .strict()
      .parse(input);
    if (body.importSelection && !body.importBatchId)
      fail(400, 'IMPORT_CHANGED', 'Select a preview batch before applying rows.');
    await this.db.tx(ctx, async (db) => {
      const apply = async () => {
        const row = await this.row(db, id, true);
        if (row.status !== 'DRAFT' || row.version !== body.expectedVersion)
          fail(
            409,
            'VERSION_CONFLICT',
            'This application changed or is frozen. Refresh before editing.',
          );
        const tour = row.kind === 'group' ? await this.latestTour(db, id) : null;
        if (
          tour &&
          !['RETURNED', 'REJECTED'].includes(this.tourStatus(await this.decisions(db, tour.id)))
        )
          fail(409, 'TOUR_ROSTER_FROZEN', 'The submitted TeleTour trip and roster are frozen.');
        if (body.payload.kind !== row.kind)
          fail(400, 'KIND_IMMUTABLE', 'Application type cannot change.');
        if (body.importBatchId) {
          const selection = body.importSelection;
          const batch = (
            await db.query(
              'SELECT * FROM import_batches WHERE id=$1 AND case_id=$2 AND tenant_id=$3 FOR UPDATE',
              [body.importBatchId, id, ctx.tenantId],
            )
          ).rows[0];
          if (
            !batch ||
            batch.actor_id !== ctx.userId ||
            batch.applied_version !== null ||
            (selection
              ? selection.length !== body.payload.travellers.length ||
                selection.length > batch.accepted_count ||
                selection.some(({ index, sourceRow, proof }, position) => {
                  if (
                    index >= batch.accepted_count ||
                    (position &&
                      (index <= selection[position - 1].index ||
                        sourceRow <= selection[position - 1].sourceRow))
                  )
                    return true;
                  const expectedProof = this.importDigest([
                    'manifest-row',
                    body.importBatchId,
                    index,
                    sourceRow,
                    body.payload.travellers[position],
                  ]);
                  return !timingSafeEqual(
                    Buffer.from(proof, 'hex'),
                    Buffer.from(expectedProof, 'hex'),
                  );
                })
              : batch.error_count !== 0 ||
                batch.accepted_count !== body.payload.travellers.length ||
                batch.rows_digest !== this.importDigest(body.payload.travellers))
          )
            fail(
              409,
              'IMPORT_CHANGED',
              'Import preview does not match the saved manifest. Preview the current file again.',
            );
        }
        const previous = this.payload(row);
        const members =
          row.kind === 'group'
            ? this.groupTravellers(previous.travellers, body.payload.travellers)
            : null;
        const stored = members ? { ...body.payload, travellers: members.rows } : body.payload;
        const rosterChanged =
          row.kind === 'group' &&
          contentHash(sharedTrip(previous)) !== contentHash(sharedTrip(stored));
        if (members) await this.recordMemberships(db, ctx, id, members.created);
        await db.query(
          'UPDATE cases SET payload=$1,version=version+1,roster_version=roster_version+$3,updated_at=now() WHERE id=$2',
          [encrypt(stored, `${ctx.tenantId}:${id}`, this.db.config.key), id, rosterChanged ? 1 : 0],
        );
        if (tour)
          await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [tour.id]);
        if (body.importBatchId) {
          await db.query(
            'UPDATE import_batches SET applied_version=$1,selected_source_rows=$2,selection_digest=$3 WHERE id=$4',
            [
              row.version + 1,
              body.importSelection?.map(({ sourceRow }) => sourceRow) ?? null,
              body.importSelection ? this.importDigest(body.payload.travellers) : null,
              body.importBatchId,
            ],
          );
          await this.audit(db, ctx, row, 'manifest.import.applied');
        }
        await this.audit(db, ctx, row, 'draft.updated');
        return id;
      };
      if (body.importBatchId) {
        await this.command(
          db,
          ctx,
          body.importBatchId,
          'manifest.import.apply',
          { actorId: ctx.userId, id, ...body },
          apply,
        );
        const applied = await this.row(db, id, true);
        if (applied.status !== 'DRAFT' || applied.version !== body.expectedVersion + 1)
          fail(409, 'IMPORT_CHANGED', 'This imported draft changed. Refresh before editing.');
      } else await apply();
    });
    return this.detail(ctx, id);
  }
  async submit(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    const body = z
      .object({ expectedVersion: expected, idempotencyKey: uuid, attested: z.literal(true) })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) =>
      this.command(db, ctx, body.idempotencyKey, 'submit', { id, ...body }, async () => {
        const row = await this.row(db, id, true);
        if (row.status !== 'DRAFT' || row.version !== body.expectedVersion)
          fail(409, 'VERSION_CONFLICT', 'Draft changed or was submitted. Refresh and retry.');
        if ((row.kind === 'individual') !== (ctx.role === 'customer'))
          fail(403, 'ROLE_DENIED', 'This workspace cannot submit this application type.');
        // A change of a paid ePolicy after the trip started fixes names only (ADR-103): the
        // start date is the paid one, so it may lie in the past.
        const replacing = row.kind === 'individual' ? await this.openReplacementRow(db, id) : null;
        const p = this.payload(row),
          errors = [
            ...validateInsuranceSubmission(p),
            ...(replacing?.names_only
              ? []
              : startDateErrors(p.startDate, vientianeToday(this.now()))),
          ];
        if (replacing?.names_only) {
          const from = (
            await db.query('SELECT payload FROM snapshots WHERE id=$1', [replacing.from_snapshot])
          ).rows[0];
          const paid = decrypt<Snapshot>(
            from.payload,
            `${row.tenant_id}:${replacing.from_snapshot}`,
            this.db.config.key,
          ).application;
          if (!namesOnlyChange(paid, p))
            fail(
              409,
              'REPLACEMENT_NAMES_ONLY',
              'The trip has started, so only traveller names can change. Discard the other changes.',
            );
        }
        if (errors.length)
          throw new (await import('@nestjs/common')).HttpException(
            {
              code: 'SUBMISSION_INVALID',
              message: 'Resolve the application checks.',
              fields: errors,
            },
            422,
          );
        const tour = row.kind === 'group' ? await this.latestTour(db, id) : null;
        const submitted = tour
          ? decrypt<Snapshot>(tour.payload, `${ctx.tenantId}:${tour.id}`, this.db.config.key)
          : null;
        if (tour && submitted) {
          if (
            contentHash(sharedTrip(submitted.application)) !== contentHash(sharedTrip(p)) ||
            tour.insured_hash !== insuredHash(p.travellers)
          )
            fail(
              409,
              'INSURED_SET_CHANGED',
              'Insurance must use the submitted TeleTour trip and roster.',
            );
        }
        const applicableTourEntry =
          tour &&
          !['RETURNED', 'REJECTED'].includes(this.tourStatus(await this.decisions(db, tour.id)))
            ? submitted?.application
            : null;
        const profileIdentity = {
            kind: row.kind === 'individual' ? ('personal' as const) : ('company' as const),
            owner: row.kind === 'individual' ? row.owner_id : row.tenant_id,
          },
          profile = await this.profileRow(db, ctx, profileIdentity);
        const insurance: Application =
          p.kind === 'group'
            ? {
                kind: 'group',
                startDate: p.startDate,
                endDate: p.endDate,
                destination: p.destination,
                destinationPlace: p.destinationPlace,
                entryPoint: applicableTourEntry?.entryPoint ?? p.entryPoint,
                entryBorder: applicableTourEntry?.entryBorder ?? p.entryBorder,
                travellers: p.travellers,
                itinerary: [],
              }
            : p;
        const snapshotId = randomUUID(),
          payload: Snapshot = {
            application: insurance,
            reference: row.reference,
            version: row.version,
            profile: {
              tenantId: row.tenant_id,
              kind: profileIdentity.kind,
              ownerId: profileIdentity.owner,
              version: profile?.version ?? 0,
            },
          };
        await db.query(
          'INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,roster_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            snapshotId,
            id,
            ctx.tenantId,
            row.version,
            encrypt(payload, `${ctx.tenantId}:${snapshotId}`, this.db.config.key),
            contentHash(payload),
            insuredHash(p.travellers),
            row.roster_version,
          ],
        );
        await db.query(
          "UPDATE cases SET status='SUBMITTED',current_snapshot=$1,updated_at=now() WHERE id=$2",
          [snapshotId, id],
        );
        await this.audit(db, ctx, row, 'snapshot.submitted.demo', snapshotId);
        await this.outbox(db, row, 'contract.submitted.demo', snapshotId);
        await notify(db, ctx, {
          recipients: [row.owner_id, ctx.userId],
          caseId: id,
          kind: 'application.submitted',
          sourceId: snapshotId,
          reference: row.reference,
        });
        return id;
      }),
    );
    return this.detail(ctx, id);
  }
  async submitTour(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['submitter']);
    this.demo();
    const body = z
      .object({
        expectedVersion: z.number().int().min(0),
        idempotencyKey: uuid,
        attested: z.literal(true),
        payload: applicationSchema,
        // teletour.v2 readiness: passport expiry is not stored, so the agency declares it.
        passportValidityDeclared: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) =>
      this.command(db, ctx, body.idempotencyKey, 'teletour.submit', { id, ...body }, async () => {
        const row = await this.row(db, id, true);
        if (row.kind !== 'group' || body.payload.kind !== 'group')
          fail(409, 'GROUP_REQUIRED', 'TeleTour is available only for group trips.');
        const insuranceRow = row.current_snapshot
          ? (
              await db.query('SELECT * FROM snapshots WHERE id=$1 AND purpose=$2', [
                row.current_snapshot,
                'insurance',
              ])
            ).rows[0]
          : null;
        if (row.status === 'SUBMITTED' && !insuranceRow)
          fail(409, 'INSURANCE_SNAPSHOT_MISSING', 'Insurance snapshot is missing.');
        const insurance = insuranceRow
          ? decrypt<Snapshot>(
              insuranceRow.payload,
              `${ctx.tenantId}:${insuranceRow.id}`,
              this.db.config.key,
            )
          : null;
        const source = insurance?.application ?? this.payload(row);
        if (
          contentHash(sharedTrip(source)) !== contentHash(sharedTrip(body.payload)) ||
          (insuranceRow && insuranceRow.insured_hash !== insuredHash(body.payload.travellers))
        )
          fail(409, 'INSURED_SET_CHANGED', 'TeleTour must use the shared trip and roster.');
        if (
          insurance?.application.entryPoint &&
          contentHash({
            point: insurance.application.entryPoint,
            border: insurance.application.entryBorder,
          }) !== contentHash({ point: body.payload.entryPoint, border: body.payload.entryBorder })
        )
          fail(409, 'ENTRY_FROZEN', 'TeleTour must use the submitted insurance entry.');
        // Meals and shopping are checked under the policy in force now (ADR-100).
        const errors = validateSubmission(body.payload, await loadPolicy(db));
        if (errors.length)
          throw new (await import('@nestjs/common')).HttpException(
            {
              code: 'TELETOUR_INVALID',
              message: 'Complete the TeleTour plan and licences.',
              fields: errors,
            },
            422,
          );
        const prior = await this.latestTour(db, id);
        const priorApplication = prior
          ? decrypt<Snapshot>(prior.payload, `${ctx.tenantId}:${prior.id}`, this.db.config.key)
              .application
          : null;
        const legacyVehicleAllowed = priorApplication
          ? !!priorApplication.vehicleLicence && !priorApplication.vehicles
          : !!insuranceRow?.legacy_review_required ||
            source.travellers.some((traveller) => !traveller.membershipId);
        if (body.payload.vehicleLicence && !legacyVehicleAllowed)
          fail(422, 'VEHICLE_ASSIGNMENTS_REQUIRED', 'Assign every traveller to a vehicle.');
        if ((prior ? Number(prior.version) : 0) !== body.expectedVersion)
          fail(409, 'VERSION_CONFLICT', 'TeleTour version changed. Refresh before submitting.');
        if (prior) {
          const decisions = await this.decisions(db, prior.id);
          // An applied endorsement (ADR-035) changed the insured roster after this TeleTour
          // version: its review no longer applies, so a new version must go through review.
          if (
            !['RETURNED', 'REJECTED'].includes(this.tourStatus(decisions)) &&
            !(await this.tourSuperseded(db, row, prior))
          )
            fail(409, 'TOUR_FROZEN', 'Current TeleTour version is under review or approved.');
        }
        const financial = await this.financial(db, row.current_snapshot);
        if (financial.bound || (prior && financial.paid))
          fail(
            409,
            'PAYMENT_LOCK',
            'A paid or bound group needs a reconciliation/amendment workflow before replacing TeleTour.',
          );
        // teletour.v2 (ADR-036): the readiness checklist blocks submit; the version then
        // freezes the review policy it was submitted under.
        const v2 = (await loadFlags(db, ctx))[teletourFlag]
          ? await assertReady(
              db,
              body.payload,
              row.current_snapshot,
              body.passportValidityDeclared === true,
            )
          : null;
        if (prior) {
          await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [prior.id]);
        }
        const profileIdentity = { kind: 'company' as const, owner: row.tenant_id },
          profile = insurance ? null : await this.profileRow(db, ctx, profileIdentity);
        const snapshotId = randomUUID(),
          version = body.expectedVersion + 1,
          snapshot: Snapshot = {
            application: body.payload,
            reference: row.reference,
            version,
            insuranceAtSubmission: this.stage(financial),
            profile: insurance?.profile ?? {
              tenantId: row.tenant_id,
              kind: 'company',
              ownerId: row.tenant_id,
              version: profile?.version ?? 0,
            },
          };
        await db.query(
          "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose,roster_version) VALUES($1,$2,$3,$4,$5,$6,$7,'teletour',$8)",
          [
            snapshotId,
            id,
            ctx.tenantId,
            version,
            encrypt(snapshot, `${ctx.tenantId}:${snapshotId}`, this.db.config.key),
            contentHash(snapshot),
            insuredHash(body.payload.travellers),
            row.roster_version,
          ],
        );
        if (v2)
          await recordSubmission(db, ctx, {
            snapshotId,
            caseId: id,
            version,
            policy: v2.policy,
            items: v2.items,
            payload: body.payload,
          });
        await this.ensureVerificationHandles(
          db,
          ctx,
          id,
          body.payload.travellers,
          insuredHash(body.payload.travellers),
          snapshotId,
        );
        for (const [reviewer, stage, agency] of [
          [
            '00000000-0000-4000-8000-000000000003',
            'tourism',
            '00000000-0000-4000-8000-000000000103',
          ],
          [
            '00000000-0000-4000-8000-000000000004',
            'security',
            '00000000-0000-4000-8000-000000000104',
          ],
        ])
          await db.query(
            'INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,$4,true,$5)',
            [snapshotId, ctx.tenantId, reviewer, stage, agency],
          );
        await this.audit(db, ctx, row, 'teletour.submitted.demo', snapshotId);
        await this.outbox(db, row, 'teletour.submitted.demo', snapshotId);
        return snapshotId;
      }),
    );
    return this.detail(ctx, id);
  }
  /**
   * Premium the trip already holds (ADR-103): the cash of every successful payment on the case,
   * any version, less refunds the insurer approved. The next version's payment uses it as
   * credit, so a replaced ePolicy is never charged twice.
   */
  private async heldMinor(db: PoolClient, caseId: string) {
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
  private async openReplacementRow(db: PoolClient, caseId: string) {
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
  private async openReplacement(db: PoolClient, ctx: Context, row: CaseRow) {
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
  /**
   * Discards an open change of a paid ePolicy before the new version is paid: the paid version
   * becomes current again, unchanged (ADR-103).
   */
  async discardReplacement(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer']);
    const body = z.object({ expectedVersion: expected }).strict().parse(input);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      if (row.version !== body.expectedVersion)
        fail(409, 'VERSION_CONFLICT', 'This trip changed. Refresh and try again.');
      const open = await this.openReplacementRow(db, id);
      if (!open) fail(409, 'NO_REPLACEMENT', 'There is no open change to discard.');
      if (
        row.current_snapshot &&
        (
          await db.query(
            "SELECT 1 FROM payments WHERE snapshot_id=$1 AND status='SIMULATED_SUCCEEDED'",
            [row.current_snapshot],
          )
        ).rowCount
      )
        fail(409, 'REPLACEMENT_PAID', 'The new version is already paid.');
      const from = (
        await db.query('SELECT payload FROM snapshots WHERE id=$1', [open.from_snapshot])
      ).rows[0];
      const application = decrypt<Snapshot>(
        from.payload,
        `${row.tenant_id}:${open.from_snapshot}`,
        this.db.config.key,
      ).application;
      await db.query(
        "UPDATE cases SET status='SUBMITTED',current_snapshot=$1,payload=$2,version=version+1,updated_at=now() WHERE id=$3",
        [
          open.from_snapshot,
          encrypt(application, `${row.tenant_id}:${row.id}`, this.db.config.key),
          id,
        ],
      );
      await db.query(
        "UPDATE policy_replacements SET status='discarded',closed_at=now() WHERE id=$1",
        [open.id],
      );
      await this.audit(db, ctx, row, 'policy.replacement.discarded', open.from_snapshot);
      await this.syncBorderFeed(db, ctx, id);
    });
    return this.detail(ctx, id);
  }
  async revise(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    const body = z.object({ expectedVersion: expected }).strict().parse(input);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      if (row.version !== body.expectedVersion || row.status !== 'SUBMITTED')
        fail(
          409,
          'VERSION_CONFLICT',
          'Refresh the submitted application before creating a revision.',
        );
      const paid = (
        await db.query(
          "SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1 AND p.status='SIMULATED_SUCCEEDED'",
          [row.current_snapshot],
        )
      ).rowCount;
      // A paid individual trip is changed by replacing its ePolicy (ADR-103); a paid group
      // changes its roster through a change request to its insurer (ADR-034).
      if (paid) {
        if (row.kind !== 'individual')
          fail(
            409,
            'PAYMENT_LOCK',
            'A paid group changes its roster through a change request to its insurer.',
          );
        await this.openReplacement(db, ctx, row);
      }
      await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [
        row.current_snapshot,
      ]);
      await db.query(
        "UPDATE cases SET status='DRAFT',current_snapshot=null,version=version+1,updated_at=now() WHERE id=$1",
        [id],
      );
      await this.audit(db, ctx, row, 'revision.created', row.current_snapshot);
    });
    return this.detail(ctx, id);
  }
  async reviews(ctx: Context) {
    roles(ctx, ['tourism', 'security']);
    return this.db.tx(ctx, async (db) => {
      const rows = (
        await db.query(
          'SELECT s.*,g.stage FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE g.reviewer_id=$1 AND g.active AND g.stage=$2 AND g.reviewer_tenant_id=$3 ORDER BY s.created_at DESC LIMIT 100',
          [ctx.userId, ctx.role, ctx.tenantId],
        )
      ).rows;
      return this.reviewItems(db, rows);
    });
  }
  async reviewPage(ctx: Context, input: unknown) {
    roles(ctx, ['tourism', 'security']);
    const { cursor, status, reference } = z
      .object({
        cursor: z.string().max(100).optional(),
        status: z.enum(['all', 'pending', 'decided']).default('all'),
        reference: z.string().trim().toUpperCase().max(40).default(''),
      })
      .strict()
      .parse(input);
    const match = cursor?.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f-]{36})$/);
    const date = match ? new Date(match[1]) : null;
    if (
      cursor &&
      (!match ||
        !date ||
        Number.isNaN(date.valueOf()) ||
        match[1].startsWith('0000-') ||
        date.toISOString().slice(0, 19) !== match[1].slice(0, 19) ||
        !uuid.safeParse(match[2]).success)
    )
      fail(400, 'INVALID_CURSOR', 'Review page cursor is invalid.');
    return this.db.tx(
      ctx,
      async (db) => {
        const decisionFilter =
          status === 'all'
            ? ''
            : ` AND ${status === 'pending' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM decisions d WHERE d.snapshot_id=s.id AND d.stage=$2)`;
        const scope =
          'FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE g.reviewer_id=$1 AND g.active AND g.stage=$2 AND g.reviewer_tenant_id=$3' +
          decisionFilter +
          (reference ? ' AND s.case_reference=$4' : '');
        const values = reference
          ? [ctx.userId, ctx.role, ctx.tenantId, reference]
          : [ctx.userId, ctx.role, ctx.tenantId];
        const total = Number((await db.query(`SELECT count(*) ${scope}`, values)).rows[0].count);
        const rows = (
          await db.query(
            `SELECT s.*,g.stage,to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at ${scope}${match ? ` AND (s.created_at,s.id)<($${values.length + 1}::timestamptz,$${values.length + 2}::uuid)` : ''} ORDER BY s.created_at DESC,s.id DESC LIMIT 21`,
            match ? [...values, match[1], match[2]] : values,
          )
        ).rows;
        const items = await this.reviewItems(db, rows.slice(0, 20));
        const last = rows[19];
        return {
          items,
          total,
          status,
          reference,
          cursor: cursor ?? null,
          nextCursor: rows.length > 20 ? `${last.cursor_at}|${last.id}` : null,
        };
      },
      true,
    );
  }
  private async reviewItems(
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
  async decide(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['tourism', 'security']);
    this.demo();
    uuid.parse(id);
    const body = z
      .object({
        snapshotHash: z.string().length(64),
        outcome: z.enum(['DEMO_APPROVED', 'RETURNED', 'REJECTED']),
        reason: z.string().trim().min(3).max(500),
        // teletour.v2 only: return comments pinned to fields of this version.
        fieldComments: fieldCommentsSchema.optional(),
      })
      .strict()
      .parse(input);
    let contract: { contractNumber: string; notified: Record<string, number> } | null = null;
    let scope: { case_id: string; tenant_id: string; actor_id: string } | null = null;
    await this.db.tx(ctx, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
      const row = (
        await db.query(
          'SELECT s.*,g.stage FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE s.id=$1 AND g.reviewer_id=$2 AND g.active AND g.stage=$3 AND g.reviewer_tenant_id=$4',
          [id, ctx.userId, ctx.role, ctx.tenantId],
        )
      ).rows[0];
      if (!row) fail(404, 'NOT_FOUND', 'Assigned snapshot was not found.');
      if (row.snapshot_hash !== body.snapshotHash)
        fail(409, 'SNAPSHOT_CHANGED', 'The reviewed snapshot does not match.');
      const decisions = await this.decisions(db, id);
      if (decisions.some((d) => d.stage === ctx.role))
        fail(409, 'ALREADY_DECIDED', 'This stage already has an immutable decision.');
      // A teletour.v2 version keeps the order it was submitted under (ADR-036); older
      // versions keep tourism first, then security.
      const submission = row.purpose === 'teletour' ? await submissionFor(db, id) : null;
      const stage = ctx.role as 'tourism' | 'security';
      if (submission) {
        if (decisions.some((d) => d.outcome !== 'DEMO_APPROVED'))
          fail(409, 'VERSION_CLOSED', 'This version was already returned or rejected.');
        if (!stageOpen(submission.stage_order, stage, decisions))
          fail(409, 'STAGE_ORDER', 'The earlier review stage must complete first.');
      } else if (
        ctx.role === 'security' &&
        !decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED')
      )
        fail(409, 'STAGE_ORDER', 'Tourism review must complete first.');
      const comments = body.fieldComments ?? [];
      if (comments.length && (!submission || body.outcome !== 'RETURNED'))
        fail(
          422,
          'FIELD_COMMENTS_NOT_ALLOWED',
          'Field comments apply only when returning a TeleTour version.',
        );
      if (submission && body.outcome === 'RETURNED' && !comments.length)
        fail(422, 'FIELD_COMMENTS_REQUIRED', 'Pin at least one comment to a field.');
      if (new Set(comments.map((c) => c.field)).size !== comments.length)
        fail(422, 'FIELD_COMMENTS_DUPLICATE', 'Use one comment per field.');
      const payload = decrypt<Snapshot>(row.payload, `${row.tenant_id}:${id}`, this.db.config.key);
      if (
        body.outcome === 'DEMO_APPROVED' &&
        (row.purpose === 'teletour'
          ? validateSubmission(payload.application)
          : validateLegacyGroupSubmission(payload.application)
        ).length
      )
        fail(422, 'REVIEW_BLOCKED', 'Submission checks are unresolved.');
      const decisionId = randomUUID();
      await db.query(
        'INSERT INTO decisions(id,snapshot_id,tenant_id,reviewer_id,stage,outcome,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [decisionId, id, row.tenant_id, ctx.userId, ctx.role, body.outcome, body.reason],
      );
      const caseRef = { id: row.case_id, tenant_id: row.tenant_id };
      await this.audit(db, ctx, caseRef, `review.${ctx.role}.${body.outcome.toLowerCase()}`, id);
      // Refund and cancel (ADR-040): a rejected TeleTour permit on a paid group opens a
      // whole-trip refund assessment for the insurer while `refund.cancel` is on for the agency.
      if (body.outcome === 'REJECTED' && row.purpose === 'teletour')
        await openPermitAssessment(
          db,
          id,
          payload.application,
          (await insurerDirectory(db)).tenants,
        );
      // The last approval of a TeleTour version may complete a paid group (issue after
      // payment, migration 059): find the case to issue for, outside this transaction.
      if (
        body.outcome === 'DEMO_APPROVED' &&
        row.purpose === 'teletour' &&
        this.tourStatus([...decisions, { stage, outcome: 'DEMO_APPROVED' }]) === 'DEMO_APPROVED'
      )
        scope = (await db.query('SELECT * FROM delegated_bind_scope($1)', [id])).rows[0] ?? null;
      if (!submission) return;
      if (body.outcome !== 'DEMO_APPROVED') {
        await recordComments(db, ctx, {
          snapshotId: id,
          tenantId: row.tenant_id,
          caseId: row.case_id,
          decisionId,
          stage,
          comments,
        });
        await db.query('SELECT teletour_notify_outcome($1,$2)', [id, body.outcome]);
        return;
      }
      if (this.tourStatus([...decisions, { stage, outcome: 'DEMO_APPROVED' }]) !== 'DEMO_APPROVED')
        return;
      const issued = (
        await db.query(
          'SELECT contract_number,agency,insurer,border FROM teletour_issue_demo_contract($1)',
          [id],
        )
      ).rows[0];
      contract = {
        contractNumber: issued.contract_number,
        notified: { agency: issued.agency, insurer: issued.insurer, border: issued.border },
      };
      await this.audit(db, ctx, caseRef, 'teletour.contract.demo_recorded', id);
    });
    // The approval completes a paid group: issue its demo ePolicy for the agency, as the
    // submitter who sent this TeleTour version (the reviewer cannot read the case).
    // Assigned inside the transaction callback, which TypeScript does not follow.
    const found = scope as { case_id: string; tenant_id: string; actor_id: string } | null;
    if (found) {
      const agency: Context = {
        userId: found.actor_id,
        tenantId: found.tenant_id,
        role: 'submitter',
        name: 'Delegated issue (demo)',
      };
      await this.db.tx(agency, async (db) => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [found.case_id]);
        await this.issueDelegated(db, agency, await this.row(db, found.case_id, true));
        // D2: an approved group joins the border list (ADR-081).
        await this.syncBorderFeed(db, agency, found.case_id);
      });
    }
    return { status: 'RECORDED', synthetic: true, ...(contract ? { contract } : {}) };
  }
  private async ready(db: PoolClient, ctx: Context, id: string) {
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
  private purchaseRole(ctx: Context, row: CaseRow) {
    if (
      (row.kind === 'group' && ctx.role !== 'submitter') ||
      (row.kind === 'individual' && ctx.role !== 'customer')
    )
      fail(403, 'ROLE_DENIED', 'This workspace cannot purchase this application type.');
  }
  /**
   * Refuses a product that is not active (ADR-063) or a brand that is not an active insurer
   * partner with a portal (ADR-062), before any checkout step changes anything.
   */
  async assertQuotable(ctx: Context, productId: string, insurerId: string) {
    await this.db.tx(ctx, async (db) => {
      quotableProduct(await productCatalog(db), productId);
      assertQuotable(await insurerDirectory(db), insurerId);
    });
  }
  /** The traveller's insurer and package pick before the quote (test finding 4). */
  async saveCoverChoice(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    const choice = z
      .object({
        insurerId: z
          .string()
          .max(64)
          .regex(/^[A-Za-z0-9_-]*$/),
        productId: z
          .string()
          .max(64)
          .regex(/^[A-Za-z0-9_.-]*$/),
      })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      await db.query('UPDATE cases SET cover_choice=$1 WHERE id=$2', [choice, row.id]);
    });
    return { coverChoice: choice };
  }
  async quote(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    const body = z.object({ productId: z.string(), insurerId: z.string() }).strict().parse(input);
    const quoteId = randomUUID();
    await this.db.tx(ctx, async (db) => {
      // The approved products version prices the quote (ADR-063).
      const catalog = await productCatalog(db);
      const product = quotableProduct(catalog, body.productId);
      // Only an active partner with a portal can be quoted (ADR-062).
      assertQuotable(await insurerDirectory(db), body.insurerId);
      const { row, p, snapshot } = await this.ready(db, ctx, id);
      if (
        (await db.query('SELECT 1 FROM payments WHERE snapshot_id=$1', [row.current_snapshot]))
          .rowCount
      )
        fail(
          409,
          'PAYMENT_EXISTS',
          'This version already has a payment intent. Complete or reconcile that intent first.',
        );
      // Premium already held stays with its insurer (ADR-103): a changed trip keeps it.
      const earlier = (
        await db.query(
          `SELECT q.insurer_id FROM payments p JOIN quotes q ON q.id=p.quote_id
            WHERE q.case_id=$1 AND p.status='SIMULATED_SUCCEEDED' ORDER BY q.expires_at DESC LIMIT 1`,
          [id],
        )
      ).rows[0];
      if (
        earlier &&
        earlier.insurer_id !== body.insurerId &&
        (await this.heldMinor(db, id)).heldMinor > 0
      )
        fail(
          409,
          'REPLACEMENT_SAME_INSURER',
          'This trip is already paid with another insurer. A changed trip stays with that insurer.',
        );
      const amount = priceFor(
        product.id,
        p.startDate,
        p.endDate,
        p.travellers.length,
        catalog.active,
      );
      if (amount === null)
        fail(
          422,
          'PRODUCT_INELIGIBLE',
          'This proposed plan is unavailable for these travel dates.',
        );
      await db.query(
        'INSERT INTO quotes(id,case_id,tenant_id,snapshot_id,insured_hash,product_id,product_name,terms_version,amount_minor,currency,expires_at,insurer_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+make_interval(mins=>$12),$11)',
        [
          quoteId,
          id,
          ctx.tenantId,
          row.current_snapshot,
          snapshot.insured_hash,
          product.id,
          product.name,
          product.termsVersion,
          amount,
          product.currency,
          body.insurerId,
          // Quote validity from Settings (ADR-083); the quote keeps the expiry it was made with.
          (await serviceTimes(db)).quoteValidMinutes,
        ],
      );
      await this.audit(db, ctx, row, 'quote.offered.demo', row.current_snapshot);
      await notify(db, ctx, {
        recipients: [row.owner_id, ctx.userId],
        caseId: id,
        kind: 'quote.offered',
        sourceId: quoteId,
        reference: row.reference,
      });
    });
    return this.detail(ctx, id);
  }
  private async quoteRow(db: PoolClient, id: string, lock = false) {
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
  async accept(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    const body = z
      .object({ termsVersion: z.string(), accepted: z.literal(true) })
      .strict()
      .parse(input);
    return this.db.tx(ctx, async (db) => {
      const initial = await this.quoteRow(db, id);
      await this.ready(db, ctx, initial.case_id);
      const q = await this.quoteRow(db, id, true);
      if (q.terms_version !== body.termsVersion || new Date(q.expires_at).getTime() <= Date.now())
        fail(409, 'QUOTE_EXPIRED', 'Request a new quote and review its terms.');
      await db.query('UPDATE quotes SET accepted_at=coalesce(accepted_at,now()) WHERE id=$1', [id]);
      await this.audit(
        db,
        ctx,
        { id: q.case_id, tenant_id: ctx.tenantId },
        'quote.accepted',
        q.snapshot_id,
      );
      return { status: 'ACCEPTED' };
    });
  }
  async payment(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    const body = z
      .object({ idempotencyKey: uuid, method: z.enum(['card', 'lao_qr']) })
      .strict()
      .parse(input);
    return this.db.tx(ctx, async (db) => {
      const paymentId = await this.command(
        db,
        ctx,
        body.idempotencyKey,
        'payment',
        { quoteId: id, method: body.method },
        async () => {
          const initial = await this.quoteRow(db, id);
          await this.ready(db, ctx, initial.case_id);
          const q = await this.quoteRow(db, id, true);
          if (!q.accepted_at || new Date(q.expires_at).getTime() <= Date.now())
            fail(409, 'QUOTE_NOT_ACCEPTED', 'Accept a current quote before payment.');
          const prior = (
            await db.query('SELECT id,method,status FROM payments WHERE quote_id=$1 FOR UPDATE', [
              id,
            ])
          ).rows[0];
          if (prior) {
            if (prior.method !== body.method && prior.method !== 'credit') {
              // G3 (ADR-104): an unpaid intent may switch between card and LaoQR once no
              // attempt is open, so a declined card can be retried with LaoQR in place.
              const open = (
                await db.query(
                  "SELECT 1 FROM payment_attempts WHERE payment_id=$1 AND status='PENDING' AND expires_at>now()",
                  [prior.id],
                )
              ).rowCount;
              if (prior.status !== 'PENDING' || open)
                fail(
                  409,
                  'PAYMENT_METHOD_LOCK',
                  prior.status === 'PENDING'
                    ? 'Finish or let the open payment attempt expire before changing method.'
                    : 'Reconcile the existing payment before changing method.',
                );
              await db.query('UPDATE payments SET method=$2 WHERE id=$1', [prior.id, body.method]);
              await this.audit(
                db,
                ctx,
                { id: q.case_id, tenant_id: ctx.tenantId },
                'payment.method_changed.demo',
                q.snapshot_id,
              );
            }
            return prior.id;
          }
          const pid = randomUUID();
          // A changed paid trip (ADR-103): the premium already held is credit, so only the
          // difference is charged; fully covered, the payment settles now and any surplus is
          // refunded (synthetic) at settlement.
          const held = await this.heldMinor(db, q.case_id);
          const credit = held.currency === q.currency ? held.heldMinor : 0;
          const money = replacementMoney(Number(q.amount_minor), credit);
          const covered = credit > 0 && money.chargeMinor === 0;
          await db.query(
            "INSERT INTO payments(id,quote_id,tenant_id,idempotency_key,status,amount_minor,currency,snapshot_id,method,credit_minor) VALUES($1,$2,$3,$4,'PENDING',$5,$6,$7,$8,$9)",
            [
              pid,
              id,
              ctx.tenantId,
              body.idempotencyKey,
              q.amount_minor,
              q.currency,
              q.snapshot_id,
              covered ? 'credit' : body.method,
              credit,
            ],
          );
          await this.audit(
            db,
            ctx,
            { id: q.case_id, tenant_id: ctx.tenantId },
            'payment.created.demo',
            q.snapshot_id,
          );
          if (covered) {
            const current = await this.row(db, q.case_id, true);
            const p = (
              await db.query(
                'SELECT p.*,q.case_id,q.snapshot_id,q.insurer_id,q.product_name FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE p.id=$1 FOR UPDATE OF p',
                [pid],
              )
            ).rows[0];
            await this.settlePayment(db, ctx, current, p, 'SIMULATED_SUCCEEDED');
          }
          return pid;
        },
      );
      return paymentView(
        (await db.query('SELECT * FROM payments WHERE id=$1', [paymentId])).rows[0],
        await this.attemptsFor(db, [paymentId]),
      );
    });
  }
  /**
   * Queues the demonstration insurer review of a paid case for the insurer chosen on the
   * quote: a group at payment, an individual trip once its demo ePolicy is issued under
   * delegated authority (owner decision, 15 Dec 2026; migration 084). Synthetic only.
   */
  private async queueInsurerReview(
    db: PoolClient,
    ctx: Context,
    current: CaseRow,
    p: Record<string, any>,
  ) {
    const group = current.kind === 'group';
    const insurerTenant = (await insurerDirectory(db)).tenants[p.insurer_id];
    if (!insurerTenant) return;
    const taskId = randomUUID();
    await db.query(
      // The insured-set hash of the paid quote travels with the task (ADR-034), because
      // the insurer cannot read the agency's quotes or snapshots.
      "INSERT INTO insurer_tasks(id,case_id,tenant_id,insurer_tenant_id,snapshot_id,quote_id,payment_id,insurer_id,case_reference,product_name,traveller_count,amount_minor,currency,status,insured_hash,case_kind) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'PRE_REVIEW_DEMO',q.insured_hash,$14 FROM quotes q WHERE q.id=$6",
      [
        taskId,
        current.id,
        ctx.tenantId,
        insurerTenant,
        p.snapshot_id,
        p.quote_id,
        p.id,
        p.insurer_id,
        current.reference,
        p.product_name,
        this.payload(current).travellers.length,
        p.amount_minor,
        p.currency,
        group ? 'group' : 'individual',
      ],
    );
    // Trip facts the insurer needs to decide (migration 047): dates, destination and
    // counts by age band only, never names, birth dates or document numbers.
    const payload = this.payload(current);
    await db.query(
      // Catalog place ids only, for the government dashboard counts (migration 060). An
      // individual trip is already counted from individual_policy_trips (migration 063), so
      // its task row carries no place ids and the rollup skips it.
      'INSERT INTO insurer_task_trips(task_id,start_date,end_date,destination,age_bands,province_id,district_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        taskId,
        payload.startDate,
        payload.endDate,
        payload.destination.trim().slice(0, 120),
        JSON.stringify(ageBandsOn(payload.travellers, payload.startDate)),
        group ? (destinationIds(payload.destinationPlace)?.provinceId ?? null) : null,
        group ? (destinationIds(payload.destinationPlace)?.districtId ?? null) : null,
      ],
    );
    await db.query(
      "INSERT INTO notification_records(id,case_id,tenant_id,task_id,channel,status) VALUES($1,$2,$3,$4,'LOCAL_QUEUE','QUEUED_DEMO')",
      [randomUUID(), current.id, ctx.tenantId, taskId],
    );
    await this.outbox(db, current, 'insurer.pre_review.queued.demo', taskId);
    await this.audit(db, ctx, current, 'insurer.pre_review.queued.demo', p.snapshot_id);
    await notify(db, ctx, {
      recipients: [current.owner_id, ctx.userId],
      caseId: current.id,
      kind: 'insurer.prereview.queued',
      sourceId: taskId,
      reference: current.reference,
    });
    // The insurer who has to act is told too (ADR-092, NT4): definer fan-out, since
    // its members are in another tenant.
    await db.query('SELECT insurer_prereview_fanout($1)', [taskId]);
  }
  /**
   * Records a simulated payment outcome on a PENDING intent and, for a group, queues the
   * demonstration insurer pre-review (an individual trip's is queued at its delegated issue). Shared by the desk simulator and the attempt flow
   * (ADR-027). The caller holds the case and payment locks.
   */
  private async settlePayment(
    db: PoolClient,
    ctx: Context,
    current: CaseRow,
    p: Record<string, any>,
    status: 'SIMULATED_SUCCEEDED' | 'SIMULATED_FAILED',
  ) {
    await db.query('UPDATE payments SET status=$1 WHERE id=$2', [status, p.id]);
    await this.audit(
      db,
      ctx,
      { id: p.case_id, tenant_id: ctx.tenantId },
      'payment.' + status.toLowerCase(),
      p.snapshot_id,
    );
    // G8 (ADR-104): the purchaser hears the outcome (synthetic: no money moved).
    await notify(db, ctx, {
      recipients: [current.owner_id, ctx.userId],
      caseId: current.id,
      kind: status === 'SIMULATED_SUCCEEDED' ? 'payment.succeeded' : 'payment.failed',
      sourceId: p.id,
      reference: current.reference,
    });
    if (status === 'SIMULATED_SUCCEEDED' && current.kind === 'group') {
      await db.query(
        "INSERT INTO provisional_confirmations(id,case_id,tenant_id,snapshot_id,payment_id,status) VALUES($1,$2,$3,$4,$5,'DEMO_PAYMENT_RECEIVED')",
        [randomUUID(), current.id, ctx.tenantId, p.snapshot_id, p.id],
      );
      await this.queueInsurerReview(db, ctx, current, p);
    }
    // Issue after payment (ADR-034 amendment): with `bind.delegated` on, a successful
    // payment issues the demo ePolicy at once; a group waits for its TeleTour approval.
    if (status === 'SIMULATED_SUCCEEDED') {
      // The version this payment pays replaces the paid one before it (ADR-103).
      const replaced = (
        await db.query(
          "UPDATE policy_replacements SET status='completed',to_snapshot=$2,closed_at=now() WHERE case_id=$1 AND status='open' RETURNING from_snapshot",
          [current.id, p.snapshot_id],
        )
      ).rows[0];
      if (replaced || Number(p.credit_minor) > 0)
        await this.audit(db, ctx, current, 'policy.replaced.demo', p.snapshot_id);
      if (Number(p.credit_minor) > Number(p.amount_minor))
        await this.audit(db, ctx, current, 'replacement.refunded.demo', p.snapshot_id);
      await this.issueDelegated(db, ctx, current);
      await this.syncBorderFeed(db, ctx, current.id);
    }
  }
  async simulatePayment(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    uuid.parse(id);
    const body = z
      .object({ outcome: z.enum(['success', 'failure']) })
      .strict()
      .parse(input);
    // Audit F2: card and LaoQR payments are paid through attempts (ADR-027, ADR-104). This
    // older intent-level route records its outcome on an attempt as well, so a decline
    // leaves the payment open for a retry instead of closing it for good.
    const intent = (
      await this.db.tx(ctx, (db) =>
        db.query(
          "SELECT p.method,p.status,(SELECT a.id FROM payment_attempts a WHERE a.payment_id=p.id AND a.status='PENDING' AND a.expires_at>now() ORDER BY a.attempt_no DESC LIMIT 1) AS open_attempt FROM payments p WHERE p.id=$1",
          [id],
        ),
      )
    ).rows[0];
    if (intent && (intent.method === 'card' || intent.method === 'lao_qr')) {
      if (intent.status === 'SIMULATED_SUCCEEDED' && body.outcome === 'success')
        return { status: intent.status, synthetic: true, noCoverage: true };
      if (intent.status !== 'PENDING')
        fail(409, 'PAYMENT_TERMINAL', 'A terminal payment outcome cannot be overwritten.');
      const attemptId: string =
        intent.open_attempt ??
        (await this.startPaymentAttempt(ctx, id, { idempotencyKey: randomUUID() })).id;
      const attempt = await this.simulatePaymentAttempt(ctx, attemptId, {
        outcome: body.outcome,
      });
      return {
        status: body.outcome === 'success' ? 'SIMULATED_SUCCEEDED' : 'PENDING',
        attemptId: attempt.id,
        synthetic: true,
        noCoverage: true,
      };
    }
    let settled = false;
    const result = await this.db.tx(ctx, async (db) => {
      const initial = (
        await db.query(
          'SELECT q.case_id,p.snapshot_id FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE p.id=$1',
          [id],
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
          [id],
        )
      ).rows[0];
      if (!p) fail(404, 'NOT_FOUND', 'Payment was not found.');
      const status = body.outcome === 'success' ? 'SIMULATED_SUCCEEDED' : 'SIMULATED_FAILED';
      if (p.status !== 'PENDING' && p.status !== status)
        fail(409, 'PAYMENT_TERMINAL', 'A terminal payment outcome cannot be overwritten.');
      if (p.status === 'PENDING') {
        await this.settlePayment(db, ctx, current, p, status);
        settled = true;
      }
      return { status, synthetic: true, noCoverage: true };
    });
    // Intent-level outcome (no attempt, so no lag); a repeat of the same outcome is not counted.
    if (settled)
      metrics.paymentCallbacks.inc({
        outcome: body.outcome === 'success' ? 'succeeded' : 'failed',
      });
    return result;
  }
  /** The current-version payment with its case, both locked; the actor must be its purchaser. */
  private async lockedPayment(db: PoolClient, ctx: Context, paymentId: string) {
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
  private async attemptRow(db: PoolClient, id: string) {
    return attemptView(
      (await db.query(`SELECT ${attemptColumns} FROM payment_attempts a WHERE a.id=$1`, [id]))
        .rows[0],
    );
  }
  /**
   * Starts a synthetic payment attempt (ADR-027): a placeholder LaoQR code or a card
   * authorisation, payable until it expires. Idempotent per key. A new attempt is allowed
   * only while the payment intent is PENDING and no other attempt is open, so an expired
   * or failed attempt can be replaced but nothing can be paid twice.
   */
  async startPaymentAttempt(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    uuid.parse(id);
    const body = z.object({ idempotencyKey: uuid }).strict().parse(input);
    let created = false;
    const result = await this.db.tx(ctx, async (db) => {
      const attemptId = await this.command(
        db,
        ctx,
        body.idempotencyKey,
        'payment.attempt',
        { paymentId: id },
        async () => {
          const { current, p } = await this.lockedPayment(db, ctx, id);
          if (p.status !== 'PENDING')
            fail(409, 'PAYMENT_TERMINAL', 'This payment already has an outcome.');
          if (p.method !== 'card' && p.method !== 'lao_qr')
            fail(409, 'PAYMENT_METHOD_UNSUPPORTED', 'This payment method takes no attempts.');
          await db.query(
            "UPDATE payment_attempts SET status='EXPIRED' WHERE payment_id=$1 AND status='PENDING' AND expires_at<=now()",
            [id],
          );
          if (
            (
              await db.query(
                "SELECT 1 FROM payment_attempts WHERE payment_id=$1 AND status='PENDING'",
                [id],
              )
            ).rowCount
          )
            fail(
              409,
              'PAYMENT_ATTEMPT_OPEN',
              'A payment attempt is still open. Wait for its result or for it to expire.',
            );
          const next = (
            await db.query(
              'SELECT coalesce(max(attempt_no),0)+1 AS n, now()+make_interval(secs=>$2) AS expires_at FROM payment_attempts WHERE payment_id=$1',
              [id, this.paymentProvider.attemptTtlSeconds],
            )
          ).rows[0];
          const attemptNo = Number(next.n);
          if (attemptNo > 20)
            fail(
              409,
              'PAYMENT_ATTEMPTS_EXHAUSTED',
              'Too many attempts for this payment. Create a revision to start again.',
            );
          const expiresAt = new Date(next.expires_at);
          const started = this.paymentProvider.start({
            attemptNo,
            method: p.method,
            // Only the difference after credit is charged (ADR-103).
            amountMinor: Number(p.amount_minor) - Number(p.credit_minor),
            currency: p.currency,
            expiresAt,
          });
          const aid = randomUUID();
          await db.query(
            'INSERT INTO payment_attempts(id,payment_id,tenant_id,attempt_no,method,provider,reference,qr_payload,amount_minor,currency,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
            [
              aid,
              id,
              ctx.tenantId,
              attemptNo,
              p.method,
              this.paymentProvider.id,
              started.reference,
              started.qrPayload,
              Number(p.amount_minor) - Number(p.credit_minor),
              p.currency,
              expiresAt,
            ],
          );
          await this.audit(db, ctx, current, 'payment.attempt.started.demo', p.snapshot_id);
          created = true;
          return aid;
        },
      );
      return this.attemptRow(db, attemptId);
    });
    // Counted after commit; an idempotent replay returns the first attempt and is not counted.
    if (created) metrics.paymentAttemptsStarted.inc();
    return result;
  }
  /** One attempt as its purchaser sees it; a PENDING attempt past expiry reads EXPIRED. */
  async paymentAttempt(ctx: Context, id: string) {
    roles(ctx, ['customer', 'submitter']);
    uuid.parse(id);
    return this.db.tx(ctx, async (db) => {
      const row = (
        await db.query(
          'SELECT q.case_id FROM payment_attempts a JOIN payments p ON p.id=a.payment_id JOIN quotes q ON q.id=p.quote_id WHERE a.id=$1',
          [id],
        )
      ).rows[0];
      if (!row) fail(404, 'NOT_FOUND', 'Payment attempt was not found.');
      this.purchaseRole(ctx, await this.row(db, row.case_id));
      return this.attemptRow(db, id);
    });
  }
  /**
   * Demonstration simulator for one attempt: the payer's bank approves, declines or the QR
   * runs out. A success settles the payment intent once; a failure or expiry leaves the
   * intent PENDING so a new attempt can follow. Repeating the same outcome is a no-op.
   */
  async simulatePaymentAttempt(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    uuid.parse(id);
    const body = z
      .object({ outcome: z.enum(['success', 'failure', 'expire']) })
      .strict()
      .parse(input);
    if (!this.paymentProvider.synthetic)
      fail(409, 'NOT_SIMULATED', 'Only the demonstration provider can be simulated.');
    let recorded: { outcome: string; lagSeconds: number } | undefined;
    const result = await this.db.tx(ctx, async (db) => {
      const link = (await db.query('SELECT payment_id FROM payment_attempts WHERE id=$1', [id]))
        .rows[0];
      if (!link) fail(404, 'NOT_FOUND', 'Payment attempt was not found.');
      const { current, p } = await this.lockedPayment(db, ctx, link.payment_id);
      const a = (
        await db.query(
          `SELECT ${attemptColumns} FROM payment_attempts a WHERE a.id=$1 FOR UPDATE OF a`,
          [id],
        )
      ).rows[0];
      const target = { success: 'SUCCEEDED', failure: 'FAILED', expire: 'EXPIRED' }[body.outcome];
      const lagSeconds = (Date.now() - new Date(a.created_at).getTime()) / 1000;
      if (a.status === 'PENDING' && a.effective_status === 'EXPIRED') {
        await db.query("UPDATE payment_attempts SET status='EXPIRED' WHERE id=$1", [id]);
        recorded = { outcome: 'expired', lagSeconds };
      } else if (a.status === 'PENDING') {
        recorded = { outcome: target.toLowerCase(), lagSeconds };
        if (target === 'SUCCEEDED' && p.status !== 'PENDING')
          fail(409, 'PAYMENT_TERMINAL', 'This payment already has an outcome.');
        await db.query(
          target === 'EXPIRED'
            ? "UPDATE payment_attempts SET status='EXPIRED',expires_at=least(expires_at,now()) WHERE id=$1"
            : 'UPDATE payment_attempts SET status=$2 WHERE id=$1',
          target === 'EXPIRED' ? [id] : [id, target],
        );
        await this.audit(
          db,
          ctx,
          current,
          'payment.attempt.' + target.toLowerCase() + '.demo',
          p.snapshot_id,
        );
        if (target === 'SUCCEEDED')
          await this.settlePayment(db, ctx, current, p, 'SIMULATED_SUCCEEDED');
        // A declined attempt leaves the payment open; the purchaser is told it can retry (G8).
        if (target === 'FAILED')
          await notify(db, ctx, {
            recipients: [current.owner_id, ctx.userId],
            caseId: current.id,
            kind: 'payment.failed',
            sourceId: String(a.id),
            reference: current.reference,
          });
      }
      const after = await this.attemptRow(db, id);
      if (after.status !== target)
        fail(
          409,
          after.status === 'EXPIRED' ? 'PAYMENT_ATTEMPT_EXPIRED' : 'PAYMENT_ATTEMPT_TERMINAL',
          after.status === 'EXPIRED'
            ? 'This QR code has expired. Create a new one to pay.'
            : 'This attempt already has an outcome.',
        );
      return { ...after, noCoverage: true };
    });
    if (recorded) {
      metrics.paymentCallbacks.inc({ outcome: recorded.outcome });
      metrics.paymentCallbackLag.observe({}, recorded.lagSeconds);
    }
    return result;
  }
  async bind(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    const body = z
      .object({
        quoteId: uuid,
        idempotencyKey: uuid,
        outcome: z.enum(['confirm', 'decline', 'unknown']),
      })
      .strict()
      .parse(input);
    return this.db.tx(ctx, async (db) => {
      const bindId = await this.command(
        db,
        ctx,
        body.idempotencyKey,
        'bind',
        { id, ...body },
        async () => {
          const { row, p, snapshot } = await this.ready(db, ctx, id);
          const q = await this.quoteRow(db, body.quoteId, true);
          if (q.case_id !== id)
            fail(404, 'NOT_FOUND', 'Quote does not belong to this application.');
          const payment = (
            await db.query(
              "SELECT 1 FROM payments WHERE quote_id=$1 AND status='SIMULATED_SUCCEEDED'",
              [q.id],
            )
          ).rowCount;
          if (!payment)
            fail(409, 'PAYMENT_REQUIRED', 'A confirmed demonstration payment is required first.');
          if (row.kind === 'group' && !snapshot.legacy_review_required) {
            const tour = await this.latestTour(db, id);
            const approved =
              tour && this.tourStatus(await this.decisions(db, tour.id)) === 'DEMO_APPROVED';
            if (
              !approved ||
              Number(tour.roster_version ?? 1) !== Number(row.roster_version) ||
              tour.insured_hash !== snapshot.insured_hash
            )
              fail(
                409,
                'PERMIT_REVIEW_REQUIRED',
                'Complete the current TeleTour review before the demonstration insurer response.',
              );
          }
          const prior = (
            await db.query('SELECT id,status FROM bind_attempts WHERE quote_id=$1', [q.id])
          ).rows[0];
          if (prior) return prior.id;
          // The insurer's own answer drives the outcome (ADR-034 amendment): once it decided
          // in its workspace, only that answer can be recorded; while the workspace is on and
          // it has not decided, the agency waits instead of choosing a result itself.
          const task = await this.insurerTaskState(db, q.snapshot_id);
          const final =
            task?.decision && task.decision.outcome !== 'REFERRED_DEMO'
              ? task.decision.outcome
              : null;
          if (final) {
            if (final !== bindFromInsurer[body.outcome])
              fail(
                409,
                'INSURER_DECIDED',
                'The insurer already answered in its workspace. Record that answer instead.',
              );
          } else if (
            task &&
            !(await this.delegated(db, ctx)) &&
            (await this.insurerDecides(ctx, task.insurerTenantId))
          )
            fail(
              409,
              'INSURER_DECISION_PENDING',
              'The insurer answers this case in its own workspace. Wait for its decision.',
            );
          const bid = randomUUID(),
            status = {
              confirm: 'SIMULATED_CONFIRMED',
              decline: 'SIMULATED_DECLINED',
              unknown: 'SIMULATED_UNKNOWN',
            }[body.outcome];
          await db.query(
            'INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status) VALUES($1,$2,$3,$4,$5)',
            [bid, id, ctx.tenantId, q.id, status],
          );
          if (status === 'SIMULATED_CONFIRMED') {
            await this.recordIndividualTrip(db, row, bid, p);
            await notifyEvent(db, 'policy.issued', id, bid);
          }
          // Individual trips get their traveller QR (wallet, ADR-028) with any demonstration
          // insurer outcome, since payment already succeeded; groups keep their own rule.
          if (row.kind === 'individual' || status === 'SIMULATED_CONFIRMED')
            await this.ensureVerificationHandles(
              db,
              ctx,
              id,
              p.travellers,
              snapshot.insured_hash,
              snapshot.id,
            );
          await this.syncBorderFeed(db, ctx, id);
          if (final)
            await this.audit(
              db,
              ctx,
              { id, tenant_id: ctx.tenantId },
              'insurer.' + final.toLowerCase(),
              q.snapshot_id,
            );
          await this.audit(
            db,
            ctx,
            { id, tenant_id: ctx.tenantId },
            'bind.' + status.toLowerCase(),
            q.snapshot_id,
          );
          return bid;
        },
      );
      return {
        ...(await db.query('SELECT status FROM bind_attempts WHERE id=$1', [bindId])).rows[0],
        synthetic: true,
        noCoverage: true,
      };
    });
  }
  private async ensureVerificationHandles(
    db: PoolClient,
    ctx: Context,
    id: string,
    travellers: Traveller[],
    insuredSet: string,
    anchorId: string,
  ) {
    const existing = (
      await db.query(
        'SELECT h.membership_id,h.traveller_index,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.case_id=$1',
        [id],
      )
    ).rows;
    const known = new Set(existing.map((row) => row.membership_id));
    const legacyIndexes = new Set(
      existing
        .filter((row) => row.source === 'legacy_qr' && row.legacy_anchor_id === anchorId)
        .map((row) => Number(row.traveller_index)),
    );
    const legacyIds: string[] = [];
    const handles: {
      id: string;
      index: number;
      tokenHash: string;
      tokenCipher: string;
      membershipId: string;
    }[] = [];
    for (const [index, traveller] of travellers.entries()) {
      if (traveller.membershipId ? known.has(traveller.membershipId) : legacyIndexes.has(index))
        continue;
      const membershipId = traveller.membershipId ?? randomUUID();
      if (!traveller.membershipId) legacyIds.push(membershipId);
      const handleId = randomUUID(),
        token = randomBytes(32).toString('base64url');
      handles.push({
        id: handleId,
        index,
        tokenHash: hash(token),
        tokenCipher: encrypt(token, `${ctx.tenantId}:${handleId}`, this.db.config.key),
        membershipId,
      });
    }
    if (legacyIds.length)
      await db.query(
        "INSERT INTO trip_memberships(id,case_id,tenant_id,source,legacy_anchor_id) SELECT member.id,$2,$3,'legacy_qr',$4 FROM unnest($1::uuid[]) AS member(id)",
        [legacyIds, id, ctx.tenantId, anchorId],
      );
    if (!handles.length) return 0;
    const result = await db.query(
      'INSERT INTO verification_handles(id,case_id,tenant_id,traveller_index,insured_hash,token_hash,token_cipher,membership_id) SELECT handle.id,$6,$7,handle.traveller_index,$8,handle.token_hash,handle.token_cipher,handle.membership_id FROM unnest($1::uuid[],$2::integer[],$3::text[],$4::text[],$5::uuid[]) AS handle(id,traveller_index,token_hash,token_cipher,membership_id) ON CONFLICT (case_id,membership_id) DO NOTHING',
      [
        handles.map((handle) => handle.id),
        handles.map((handle) => handle.index),
        handles.map((handle) => handle.tokenHash),
        handles.map((handle) => handle.tokenCipher),
        handles.map((handle) => handle.membershipId),
        id,
        ctx.tenantId,
        insuredSet,
      ],
    );
    return result.rowCount ?? 0;
  }
  async prepareVerification(ctx: Context, id: string) {
    roles(ctx, ['submitter']);
    this.demo();
    uuid.parse(id);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      if (row.kind !== 'group') fail(409, 'GROUP_REQUIRED', 'A group trip is required.');
      const p = this.payload(row);
      const snapshot = row.current_snapshot
        ? (
            await db.query(
              "SELECT insured_hash FROM snapshots WHERE id=$1 AND purpose='insurance'",
              [row.current_snapshot],
            )
          ).rows[0]
        : null;
      const tour = await this.latestTour(db, id);
      const frozenHash = snapshot?.insured_hash ?? tour?.insured_hash;
      if (
        !frozenHash ||
        frozenHash !== insuredHash(p.travellers) ||
        (tour && tour.insured_hash !== frozenHash)
      )
        fail(
          409,
          'INSURED_SET_CHANGED',
          'The shared roster does not match a frozen workflow version.',
        );
      if (!tour) {
        const paid = (
          await db.query(
            "SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1 AND p.status='SIMULATED_SUCCEEDED'",
            [row.current_snapshot],
          )
        ).rowCount;
        if (!paid)
          fail(
            409,
            'PAYMENT_DEMO_REQUIRED',
            'Complete the demonstration payment before preparing traveller QR.',
          );
      }
      const created = await this.ensureVerificationHandles(
        db,
        ctx,
        id,
        p.travellers,
        frozenHash,
        row.current_snapshot ?? tour.id,
      );
      if (created)
        await this.audit(
          db,
          ctx,
          row,
          'verification.handles.prepared.demo',
          row.current_snapshot ?? tour.id,
        );
    });
    return this.detail(ctx, id);
  }
  async evidence(ctx: Context, id: string) {
    const detail = await this.detail(ctx, id);
    if (detail.status !== 'DEMO_COMPLETE')
      fail(409, 'NO_CERTIFICATE', 'No completed demonstration evidence is available.');
    await this.db.tx(ctx, async (db) =>
      this.audit(
        db,
        ctx,
        { id, tenant_id: ctx.tenantId },
        'demonstration.evidence.downloaded',
        detail.snapshotId,
      ),
    );
    return {
      type: 'DEMONSTRATION_ONLY',
      noCoverage: true,
      notice:
        'This is synthetic workflow evidence. It is not an insurance policy, certificate of coverage, payment receipt or ministry approval.',
      reference: detail.reference,
      travellerCount: detail.travellerCount,
      snapshotHash: detail.snapshotHash,
      payment: detail.payments.map((p) => p.status),
      bind: detail.bind?.status,
    };
  }
  /** Accepts only the 43-character base64url token a QR carries; anything else is unknown. */
  private tokenHash(token: unknown) {
    const parsed = z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .safeParse(token);
    return parsed.success ? hash(parsed.data) : null;
  }
  /**
   * Dual status for one QR handle, read under the caller's RLS context. Null when the handle is
   * not visible or not a group traveller. Also returns the matched traveller and trip dates so the
   * public view can mask them; the signed-in response returns `statuses` only, as before.
   */
  /**
   * The version whose ePolicy is in force: the current one, or, while a change of a paid
   * ePolicy is open and the new version is not yet paid, the paid version it replaces
   * (ADR-103). The earlier QR keeps answering until the new version is paid.
   */
  private async coveredSnapshot(
    db: PoolClient,
    row: Pick<CaseRow, 'id' | 'current_snapshot'>,
  ): Promise<string | null> {
    const open = await this.openReplacementRow(db, row.id);
    if (!open) return row.current_snapshot;
    const paid =
      row.current_snapshot &&
      (
        await db.query(
          "SELECT 1 FROM payments WHERE snapshot_id=$1 AND status='SIMULATED_SUCCEEDED'",
          [row.current_snapshot],
        )
      ).rowCount;
    return paid ? row.current_snapshot : String(open.from_snapshot);
  }
  private async verificationFor(db: PoolClient, tenantId: string, tokenHash: string) {
    const handle = (
      await db.query(
        'SELECT h.*,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.token_hash=$1',
        [tokenHash],
      )
    ).rows[0];
    if (!handle) return null;
    const row = await this.row(db, handle.case_id);
    // While a paid ePolicy is being changed, its paid version keeps answering (ADR-103).
    const covered = await this.coveredSnapshot(db, row);
    const snapshot = covered
      ? (
          await db.query(
            'SELECT id,insured_hash,payload,roster_version FROM snapshots WHERE id=$1 AND purpose=$2',
            [covered, 'insurance'],
          )
        ).rows[0]
      : null;
    const bind = covered
      ? (
          await db.query(
            'SELECT b.status,b.authority,q.insurer_id FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [covered],
          )
        ).rows[0]
      : null;
    const payment = covered
      ? (await db.query('SELECT status FROM payments WHERE snapshot_id=$1', [covered])).rows[0]
      : null;
    // D1 (12 Dec 2026): a delegated issue stays "insurer review pending" until it accepts.
    const review = delegatedReview(
      bind,
      bind?.authority === 'delegated_demo'
        ? (await this.insurerTaskState(db, covered))?.decision?.outcome
        : null,
    );
    const tourRow = await this.latestTour(db, row.id);
    const tourDecisions = tourRow ? await this.decisions(db, tourRow.id) : [];
    const lastCheckedAt = new Date().toISOString();
    const memberMatches = (source: { id: string; payload: string } | null) =>
      source &&
      (handle.source === 'legacy_qr'
        ? handle.legacy_anchor_id === covered || handle.legacy_anchor_id === tourRow?.id
        : decrypt<Snapshot>(
            source.payload,
            `${tenantId}:${source.id}`,
            this.db.config.key,
          ).application.travellers.some(
            (traveller) => traveller.membershipId === handle.membership_id,
          ));
    const currentSource = (
      source: { roster_version: number | null; insured_hash: string } | null,
    ) =>
      source &&
      Number(source.roster_version ?? 1) === Number(row.roster_version) &&
      (handle.source !== 'legacy_qr' || source.insured_hash === handle.insured_hash);
    const matching = currentSource(snapshot) && memberMatches(snapshot);
    // An approved refund of the whole trip, or of this traveller, cancels the QR (retest R1,
    // 16 Dec 2026): checks say so instead of showing the earlier issue.
    const cancelled = Boolean(
      matching &&
      (
        await db.query(
          `SELECT 1 FROM refund_requests WHERE case_id=$1
             AND decision_status IN ('approved','partially_approved')
             AND (scope='trip' OR selected_people && $2::uuid[]) LIMIT 1`,
          [
            row.id,
            // A traveller without a membership id was refunded under its legacy row id.
            [handle.membership_id, legacyPersonId(String(covered), Number(handle.traveller_index))],
          ],
        )
      ).rowCount,
    );
    // The traveller and trip this QR belongs to, from the version it currently matches.
    const tourMatches = Boolean(currentSource(tourRow) && memberMatches(tourRow));
    const matchedSource = matching ? snapshot : tourMatches ? tourRow : null;
    const matchedApplication = matchedSource
      ? decrypt<Snapshot>(
          matchedSource.payload,
          `${tenantId}:${matchedSource.id}`,
          this.db.config.key,
        ).application
      : null;
    const traveller = matchedApplication
      ? ((handle.source === 'legacy_qr'
          ? matchedApplication.travellers[Number(handle.traveller_index)]
          : matchedApplication.travellers.find(
              (row) => row.membershipId === handle.membership_id,
            )) ?? null)
      : null;
    const trip = matchedApplication
      ? { startDate: matchedApplication.startDate, endDate: matchedApplication.endDate }
      : null;
    const statuses = {
      insurance: {
        status: !snapshot
          ? currentSource(tourRow) && memberMatches(tourRow)
            ? 'NOT_STARTED'
            : 'CANNOT_CONFIRM'
          : !matching
            ? 'CANNOT_CONFIRM'
            : cancelled
              ? 'CANCELLED'
              : bind?.status === 'SIMULATED_CONFIRMED'
                ? review === 'PENDING'
                  ? DELEGATED_REVIEW_PENDING
                  : review === 'DECLINED'
                    ? DELEGATED_DECLINED
                    : 'DEMO_CONFIRMED'
                : bind?.status === 'SIMULATED_DECLINED'
                  ? 'DEMO_DECLINED'
                  : bind?.status === 'SIMULATED_UNKNOWN'
                    ? 'BIND_UNKNOWN'
                    : payment?.status === 'SIMULATED_FAILED'
                      ? 'PAYMENT_FAILED'
                      : payment?.status === 'SIMULATED_SUCCEEDED'
                        ? tourRow &&
                          ['RETURNED', 'REJECTED'].includes(this.tourStatus(tourDecisions))
                          ? 'ISSUANCE_BLOCKED_PERMIT'
                          : 'ISSUANCE_PENDING'
                        : 'PAYMENT_PENDING',
        source: 'local synthetic insurance',
        lastCheckedAt,
      },
      teletour: {
        status: tourRow
          ? currentSource(tourRow) && memberMatches(tourRow)
            ? this.tourStatus(tourDecisions)
            : 'CANNOT_CONFIRM'
          : row.kind === 'individual'
            ? 'NOT_APPLICABLE'
            : 'NOT_SUBMITTED',
        source: 'local synthetic TeleTour',
        lastCheckedAt,
      },
      noCoverage: true,
      noPermit: true,
    };
    // Issued under delegated insurer authority (ADR-034 amendment, migration 059): who
    // published the demo ePolicy and for which insurer, so hospital and public verify say the
    // same thing as the insurer and agency views (ADR-031/038 amendment, 7 Dec).
    // A declined delegated issue is cancelled (refund under review): no "issued by" line.
    const issue =
      matching && !cancelled && review && review !== 'DECLINED'
        ? await this.issueParties(db, row, String(bind.insurer_id))
        : null;
    return {
      statuses,
      traveller,
      trip,
      issue,
      kind: row.kind as string,
      // Raw synthetic outcomes, kept apart for views that show them separately (ADR-038).
      matching: Boolean(matching),
      cancelled,
      paymentStatus: (payment?.status as string | undefined) ?? null,
      bindStatus: (bind?.status as string | undefined) ?? null,
      bindAuthority: (bind?.authority as string | undefined) ?? null,
      review,
    };
  }
  /**
   * The publisher and risk-bearing insurer of a delegated demo ePolicy, by display name only.
   * A group's publisher is its tour agency (the case organisation); an individual trip is
   * published by eTravel. The insurer name comes from the approved insurer directory.
   */
  private async issueParties(
    db: PoolClient,
    row: { tenant_id: string; kind: string },
    insurerId: string,
  ): Promise<{ by: string; onBehalfOf: string }> {
    const agency =
      row.kind === 'group'
        ? ((await db.query('SELECT name FROM organisations WHERE id=$1', [row.tenant_id])).rows[0]
            ?.name as string | undefined)
        : undefined;
    return {
      by: agency ?? 'eTravel',
      onBehalfOf: insurerName(await insurerDirectory(db), insurerId),
    };
  }
  async verify(ctx: Context, token: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const tokenHash = this.tokenHash(token);
    if (!tokenHash) fail(404, 'NOT_FOUND', 'Verification reference not found.');
    return this.db.tx(ctx, async (db) => {
      const result = await this.verificationFor(db, ctx.tenantId, tokenHash!);
      if (!result) fail(404, 'NOT_FOUND', 'Verification reference not found.');
      return result!.statuses;
    });
  }
  /** Fixed-window limit per client address for the signed-out verify endpoint (ADR-031). */
  readonly publicVerifyLimiter = new SharedLimiter('public.verify', 30, 60_000);
  /** Clock for handle expiry; tests may replace it. */
  now = () => new Date();
  /**
   * Signed-out QR verify (ADR-031). Answers the same 404 for a malformed, unknown, non-group or
   * flag-off reference. Returns validity, a masked name, trip dates and the two independent
   * statuses; never document numbers, birth dates, nationality, case reference or destination.
   */
  async publicVerify(client: string, token: unknown): Promise<PublicVerification> {
    if (!(await this.publicVerifyLimiter.take(this.db, client)))
      fail(429, 'RATE_LIMIT', 'Too many verification checks. Try again shortly.');
    const notFound = () => fail(404, 'NOT_FOUND', 'Verification reference not found.');
    // Hash something even for a malformed token so both paths do the same lookup work.
    const tokenHash = this.tokenHash(token);
    const scope = (
      await this.db.tx(undefined, (db) =>
        db.query<{ tenant_id: string; owner_id: string }>(
          'SELECT tenant_id,owner_id FROM public_verification_scope($1)',
          [tokenHash ?? hash('malformed-verification-token')],
        ),
      )
    ).rows[0];
    if (!tokenHash || !scope) return notFound();
    const ctx = { userId: scope.owner_id, tenantId: scope.tenant_id };
    return this.db.tx(ctx, async (db) => {
      // The owner's context only makes the one case visible; nothing here may write.
      await db.query('SET LOCAL transaction_read_only = on');
      const flags = await loadFlags(db, { tenantId: ctx.tenantId, role: '' as Context['role'] });
      if (!flags[publicVerifyFlag]) return notFound();
      const result = await this.verificationFor(db, ctx.tenantId, tokenHash);
      // The public page stays group-only (ADR-031) while signed-in verify also covers
      // individual wallet QR codes (ADR-028).
      if (!result || result.kind !== 'group') return notFound();
      return publicView(result, vientianeDate(this.now()));
    });
  }
  /**
   * Hospital cover check (ADR-038): reads one QR handle under its case owner's RLS context in a
   * read-only transaction, as public verify does. The caller has already confirmed the actor
   * acts for a facility and recorded the lookup (hospital_cover_lookup).
   */
  async readVerificationAs(scope: { tenantId: string; ownerId: string }, tokenHash: string) {
    return this.db.tx({ userId: scope.ownerId, tenantId: scope.tenantId }, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return this.verificationFor(db, scope.tenantId, tokenHash);
    });
  }
  /**
   * For a hospital cover check (ADR-042 amendment, migration 058): the package and placeholder
   * insurer of the paid quote on the trip's current version, and whether `facilityId` is in
   * that insurer's demonstration network. Read under the case owner's RLS context, like
   * `readVerificationAs`; returns null when the QR is unknown or nothing is paid.
   */
  async coverFactsAs(
    scope: { tenantId: string; ownerId: string },
    tokenHash: string,
    facilityId: string,
  ): Promise<{ productId: string; insurerId: string; inNetwork: boolean } | null> {
    return this.db.tx({ userId: scope.ownerId, tenantId: scope.tenantId }, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      const row = (
        await db.query(
          `SELECT q.product_id,q.insurer_id,EXISTS(SELECT 1 FROM insurer_network_facilities n
              WHERE n.insurer_id=q.insurer_id AND n.facility_id=$2) AS in_network
             FROM verification_handles h JOIN cases c ON c.id=h.case_id
             -- The version in force: the paid one an open change replaces (ADR-103).
             JOIN quotes q ON q.snapshot_id=coalesce((SELECT r.from_snapshot
               FROM policy_replacements r WHERE r.case_id=c.id AND r.status='open'
                AND NOT EXISTS(SELECT 1 FROM payments x WHERE x.snapshot_id=c.current_snapshot
                 AND x.status='SIMULATED_SUCCEEDED')),c.current_snapshot)
             JOIN payments p ON p.quote_id=q.id AND p.status='SIMULATED_SUCCEEDED'
            WHERE h.token_hash=$1 ORDER BY q.expires_at DESC LIMIT 1`,
          [tokenHash, facilityId],
        )
      ).rows[0];
      return row
        ? {
            productId: String(row.product_id),
            insurerId: String(row.insurer_id),
            inNetwork: row.in_network === true,
          }
        : null;
    });
  }
  async preview(ctx: Context, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const { csv, caseId, sourceKind } = z
      .object({ csv: z.string().max(512000), caseId: uuid, sourceKind: z.enum(['csv', 'xlsx']) })
      .strict()
      .parse(input);
    const result = parseManifest(csv),
      id = randomUUID();
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, caseId);
      if (row.status !== 'DRAFT')
        fail(409, 'DRAFT_REQUIRED', 'Import previews require a draft application.');
      if ((row.kind === 'individual') !== (ctx.role === 'customer'))
        fail(403, 'ROLE_DENIED', 'This workspace cannot import this application type.');
      await db.query(
        'INSERT INTO import_batches(id,tenant_id,case_id,actor_id,declared_source_kind,source_digest,rows_digest,accepted_count,error_count) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          id,
          ctx.tenantId,
          caseId,
          ctx.userId,
          sourceKind,
          this.importDigest(csv),
          this.importDigest(result.rows),
          result.rows.length,
          result.errors.length,
        ],
      );
    });
    return {
      ...result,
      batchId: id,
      rowProofs: result.rows.map((row, index) =>
        this.importDigest(['manifest-row', id, index, result.sourceRows[index], row]),
      ),
    };
  }
}
