// Platform layer: Side-effect workflows shared by several areas: delegated issue, border feed sync, insurer review queue, payment settlement and verification handles.
// Moved unchanged from server/platform.ts (audit B5). The layers extend each other in order
// core -> workflows -> reads -> cases -> payments -> Platform; a layer only calls layers below it.
import { insurerDirectory, insurerName } from '../insurerDirectory.js';
import {
  DELEGATED_DECLINED,
  DELEGATED_REVIEW_PENDING,
  delegatedReview,
} from '../../shared/insurerStatus.js';
import { randomUUID, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ageBandsOn, type Context, type Traveller } from '../../shared/contracts.js';
import { destinationIds } from '../references.js';
import { insuredHash, encrypt, decrypt, hash } from '../domain.js';
import { notify, notifyEvent } from '../notifications.js';
import { legacyPersonId } from '../refunds.js';
import { maskName } from '../support.js';
import { shortRefFromHash } from '../../shared/qrRef.js';
import { delegatedIssueAction } from '../../shared/audit.js';
import { borderCoverage, borderPermit, borderMasked, type CaseRow, type Snapshot } from './core.js';
import { PlatformCore } from './core.js';

export class PlatformWorkflows extends PlatformCore {
  /** A group's current TeleTour version is approved for the case's current insured set. */
  protected async tourReady(db: PoolClient, row: CaseRow, snapshot: Record<string, any>) {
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
  protected async issueDelegated(db: PoolClient, ctx: Context, row: CaseRow) {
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
  protected async syncBorderFeed(db: PoolClient, ctx: Context, caseId: string) {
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
   * Queues the demonstration insurer review of a paid case for the insurer chosen on the
   * quote: a group at payment, an individual trip once its demo ePolicy is issued under
   * delegated authority (owner decision, 15 Dec 2026; migration 084). Synthetic only.
   */
  protected async queueInsurerReview(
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
  protected async settlePayment(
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
  protected async ensureVerificationHandles(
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
  protected async coveredSnapshot(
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
  protected async verificationFor(db: PoolClient, tenantId: string, tokenHash: string) {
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
  protected async issueParties(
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
}
