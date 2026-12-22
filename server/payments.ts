import { randomBytes } from 'node:crypto';

/**
 * Payment provider boundary (ADR-027). The platform talks to a provider only through this
 * interface, so a bank or LaoQR acquirer can be added later without touching the purchase
 * flow. The demonstration simulator below answers at once; LaoQR attempts can come from the
 * EASYPOS sandbox instead (server/easypos.ts, ADR-106). Either way no money moves, and a
 * provider result never binds an insurer or issues an ePolicy (ADR-007, ADR-011).
 */
export type PaymentAttemptMethod = 'card' | 'lao_qr';
export type PaymentAttemptRequest = {
  attemptNo: number;
  method: PaymentAttemptMethod;
  amountMinor: number;
  currency: string;
  expiresAt: Date;
};
export type PaymentAttemptStart = {
  /** Display reference for receipts and support; carries no personal data. */
  reference: string;
  /** What the traveller's bank app scans; null for card. */
  qrPayload: string | null;
};
export interface PaymentProvider {
  readonly id: 'demo-simulator';
  /** True for the simulator: outcomes are chosen by a person, never by a bank. */
  readonly synthetic: true;
  /** How long a new attempt stays payable. */
  readonly attemptTtlSeconds: number;
  start(request: PaymentAttemptRequest): PaymentAttemptStart;
}

/**
 * Placeholder LaoQR payload. It is deliberately NOT an EMVCo merchant-presented QR, so no
 * real bank app can read it as payable. The real format follows the bank's EMVCo/LAPNet
 * LaoQR specification, which is PENDING (ADR-027).
 */
export function demoLaoQrPayload(input: {
  reference: string;
  amountMinor: number;
  currency: string;
  expiresAt: Date;
}) {
  return [
    'ETRAVEL-DEMO',
    'v0',
    `ref=${input.reference}`,
    `amt=${input.amountMinor}`,
    `ccy=${input.currency}`,
    `exp=${input.expiresAt.toISOString()}`,
    'NOT-PAYABLE',
  ].join('|');
}

export class DemoPaymentSimulator implements PaymentProvider {
  readonly id = 'demo-simulator' as const;
  readonly synthetic = true as const;
  constructor(readonly attemptTtlSeconds = 300) {}
  start(request: PaymentAttemptRequest): PaymentAttemptStart {
    const reference = `DEMO-${randomBytes(4).toString('hex').toUpperCase()}-${String(request.attemptNo).padStart(2, '0')}`;
    return {
      reference,
      qrPayload:
        request.method === 'lao_qr'
          ? demoLaoQrPayload({
              reference,
              amountMinor: request.amountMinor,
              currency: request.currency,
              expiresAt: request.expiresAt,
            })
          : null,
    };
  }
}
