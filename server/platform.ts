// Case platform service (audit B5 split). Shared helpers and the earlier workflow layers live in
// server/platform/; this class adds ePolicy bind, verification, evidence and preview.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Context } from '../shared/contracts.js';
import { fail } from './auth.js';
import { insuredHash, parseManifest, hash } from './domain.js';
import { notifyEvent } from './notifications.js';
import { loadFlags } from './flags.js';
import { publicVerifyFlag, publicView, vientianeDate, type PublicVerification } from './support.js';
import { uuid, roles, bindFromInsurer } from './platform/core.js';
import { PlatformPayments } from './platform/payments.js';

export class Platform extends PlatformPayments {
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
