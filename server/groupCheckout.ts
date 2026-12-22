import { createHash, randomUUID } from 'node:crypto';
import { groupCheckoutPaySchema } from '../shared/groupCheckout.js';
import { fail } from './auth.js';
import type { CaseDetail, Context } from '../shared/contracts.js';
import type { Platform } from './platform.js';

/**
 * Group tour insurance checkout (ADR-056). One call takes a saved group draft from the
 * operator's review to a paid case with traveller certificates, by running the existing
 * purchase commands in order: submit the frozen version, quote, accept the demonstration
 * terms, create the payment intent, start a payment attempt and record its success with
 * the demonstration provider, then prepare one traveller QR per insured traveller.
 *
 * The mock bank approves unless the operator asks for a demonstration decline (audit G6):
 * a decline records a failed attempt, keeps the payment open and returns the unpaid case, so
 * the operator can retry with the same or the other method. With the EASYPOS sandbox configured
 * (ADR-110) a LaoQR payment is not answered here: the call returns the unpaid case with the
 * gateway's QR, and only the gateway's notice settles it. Each step
 * keeps its own authorization, row locks, audit event and idempotency; this class only
 * derives one idempotency key per step from the caller's key, so a retry after a timeout
 * resumes where the first call stopped and never pays twice. Insurer confirmation is not
 * simulated here: a group still needs its TeleTour approval first (ADR-036).
 */
export class GroupCheckout {
  constructor(private readonly platform: Platform) {}

  async pay(ctx: Context, caseId: string, input: unknown): Promise<CaseDetail> {
    if (ctx.role !== 'submitter')
      fail(403, 'ROLE_DENIED', 'Only a submitter in this agency can pay for a group.');
    const body = groupCheckoutPaySchema.parse(input);
    // Before any step: an unknown or inactive product or insurer changes nothing.
    await this.platform.assertQuotable(ctx, body.productId, body.insurerId);
    const key = (step: string) => stepKey(body.idempotencyKey, step);

    let d = await this.platform.detail(ctx, caseId);
    if (d.kind !== 'group') fail(409, 'GROUP_REQUIRED', 'A group trip is required.');
    if (paid(d)) return this.certificates(ctx, d);
    if (d.version !== body.expectedVersion)
      fail(409, 'VERSION_CONFLICT', 'The roster changed after your review. Review it again.');
    // The ePolicy shows each insured traveller's gender, as on the travel document.
    if (d.payload.travellers.some((t) => !t.gender))
      fail(422, 'GENDER_REQUIRED', 'Add the gender of every traveller before payment.');
    if (d.status === 'DRAFT')
      d = await this.platform.submit(ctx, caseId, {
        expectedVersion: body.expectedVersion,
        idempotencyKey: key('submit'),
        attested: true,
      });
    if (d.status !== 'READY_FOR_QUOTE')
      fail(
        409,
        'REVIEW_REQUIRED',
        'This group needs a review step before payment. Open it in Insure Application.',
      );

    // An intent left by an interrupted earlier call is reused; otherwise quote afresh.
    let payment = d.payments.find((p) => p.status === 'PENDING');
    if (payment) {
      const quote = d.quotes.find((q) => q.id === payment!.quoteId);
      if (!quote || quote.productId !== body.productId || quote.insurerId !== body.insurerId)
        fail(
          409,
          'PAYMENT_EXISTS',
          'An earlier payment for this group is open with other choices. Finish it in Insure Application.',
        );
      // A retry after a decline may switch between card and LaoQR (G3, ADR-104).
      if (payment.method !== body.method)
        payment = await this.platform.payment(ctx, quote!.id, {
          idempotencyKey: key(`method:${body.method}:${payment.attempts.length}`),
          method: body.method,
        });
    } else {
      if (d.payments.length)
        fail(
          409,
          'PAYMENT_EXISTS',
          'This version already has a payment outcome. Create a revision in Insure Application.',
        );
      d = await this.platform.quote(ctx, caseId, {
        productId: body.productId,
        insurerId: body.insurerId,
      });
      const quote = d.quotes.find(
        (q) => q.productId === body.productId && q.insurerId === body.insurerId && !q.acceptedAt,
      );
      if (!quote) fail(409, 'QUOTE_UNAVAILABLE', 'No current quote was produced.');
      await this.platform.accept(ctx, quote!.id, {
        termsVersion: quote!.termsVersion,
        accepted: true,
      });
      payment = await this.platform.payment(ctx, quote!.id, {
        idempotencyKey: key('payment'),
        method: body.method,
      });
    }
    const intent = payment!;
    // Fully paid by the premium the group already held (ADR-103): settled, no attempt.
    if (intent.status === 'SIMULATED_SUCCEEDED')
      return this.certificates(ctx, await this.platform.detail(ctx, caseId));
    const open = intent.attempts.find((a) => a.status === 'PENDING');
    // The test gateway (ADR-110): show its QR and wait for its notice. The certificates follow
    // once the page reads the paid case. At most one attempt can be open, so a repeated call
    // shows the same QR, or finishes a request the gateway has not answered yet.
    if (this.platform.paymentGateway && body.method === 'lao_qr' && body.outcome !== 'decline') {
      if (!open?.qrPayload)
        await this.platform.startPaymentAttempt(ctx, intent.id, { idempotencyKey: randomUUID() });
      return this.platform.detail(ctx, caseId);
    }
    // Mock provider: start one attempt and record the bank's answer straight away.
    const attempt =
      open ??
      (await this.platform.startPaymentAttempt(ctx, intent.id, {
        idempotencyKey: key(`attempt:${intent.attempts.length + 1}`),
        // Answered for the bank at once, so this one stays on the simulator (ADR-106).
        simulated: true,
      }));
    const outcome = body.outcome === 'decline' ? 'failure' : 'success';
    await this.platform.simulatePaymentAttempt(ctx, attempt.id, { outcome });
    // Declined: no money moved and the payment stays open for a retry.
    if (outcome === 'failure') return this.platform.detail(ctx, caseId);
    return this.certificates(ctx, await this.platform.detail(ctx, caseId));
  }

  /** Prepares any missing traveller QR (one per insured traveller) and returns the case. */
  private async certificates(ctx: Context, d: CaseDetail) {
    if (d.verification.length >= d.travellerCount) return d;
    return this.platform.prepareVerification(ctx, d.id);
  }
}

function paid(d: CaseDetail) {
  return d.payments.some((p) => p.status === 'SIMULATED_SUCCEEDED');
}

/** A stable UUID-shaped key per step, so one caller key never replays as another step. */
export function stepKey(key: string, step: string) {
  const h = createHash('sha256').update(`group-checkout:${key}:${step}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
