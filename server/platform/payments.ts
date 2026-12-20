// Platform layer: Cover choice, quote, accept, payment and payment attempts.
// Moved unchanged from server/platform.ts (audit B5). The layers extend each other in order
// core -> workflows -> reads -> cases -> payments -> Platform; a layer only calls layers below it.
import { priceFor } from '../../shared/products.js';
import { productCatalog, quotableProduct, serviceTimes } from '../catalog.js';
import { assertQuotable, insurerDirectory } from '../insurerDirectory.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Context } from '../../shared/contracts.js';
import { fail } from '../auth.js';
import { notify } from '../notifications.js';
import { metrics } from '../observability.js';
import { replacementMoney } from '../../shared/replacement.js';
import { uuid, roles, paymentView, attemptColumns } from './core.js';
import { PlatformCases } from './cases.js';

export class PlatformPayments extends PlatformCases {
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
}
