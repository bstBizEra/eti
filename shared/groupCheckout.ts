import { z } from 'zod';
import type { CaseDetail } from './contracts.js';
import { bandFor, insurers, products, travelDays, type Catalog } from './products.js';
import {
  DELEGATED_DECLINED,
  DELEGATED_REVIEW_PENDING,
  insurerStatusCode,
} from './insurerStatus.js';

/**
 * Group tour insurance checkout (ADR-056). A tour operator buys proposed cover for a whole
 * tour group on one page: trip, roster, cover and price, then a mock payment (approved, or
 * declined on request to show the retry path) and one demonstration certificate per traveller. Everything is synthetic: the
 * payment moves no money and a certificate is not an insurance policy (ADR-011).
 */
export const groupCheckoutFlag = 'group.checkout';

/** Body of POST /group-checkout/cases/:id/pay. */
export const groupCheckoutPaySchema = z
  .object({
    /** The draft version the operator reviewed; a stale version is refused. */
    expectedVersion: z.number().int().min(1),
    productId: z.string().min(1).max(40),
    insurerId: z.string().min(1).max(40),
    method: z.enum(['lao_qr', 'card']),
    /** The operator checked the roster against the travellers' documents. */
    attested: z.literal(true),
    /** The operator accepted the demonstration terms of the chosen package. */
    termsAccepted: z.literal(true),
    idempotencyKey: z.uuid(),
    /**
     * The mock bank's answer (audit G6). Absent or `approve`: paid. `decline`: a failed attempt
     * is recorded and the payment stays open for a retry. Demonstration only.
     */
    outcome: z.enum(['approve', 'decline']).optional(),
  })
  .strict();
export type GroupCheckoutPay = z.infer<typeof groupCheckoutPaySchema>;

export type GroupPrice = {
  days: number;
  perPersonMinor: number;
  travellerCount: number;
  totalMinor: number;
  currency: string;
};

/**
 * Per-person premium times the number of travellers, from the proposed rate bands
 * (shared/products.ts). Null when the package is not offered for the trip length or the
 * roster is empty. The server quote uses the same bands, so the page and the quote agree.
 */
export function groupPrice(
  productId: string,
  startDate: string,
  endDate: string,
  travellerCount: number,
  catalog: Catalog = products,
): GroupPrice | null {
  const product = catalog.find((p) => p.id === productId);
  const band = bandFor(productId, startDate, endDate, catalog);
  const days = travelDays(startDate, endDate);
  if (!product || !band || days === null || !Number.isInteger(travellerCount) || travellerCount < 1)
    return null;
  return {
    days,
    perPersonMinor: band.amountMinor,
    travellerCount,
    totalMinor: band.amountMinor * travellerCount,
    currency: product.currency,
  };
}

/** Demonstration certificate number: case reference plus the traveller's roster position. */
export function certificateNumber(reference: string, travellerIndex: number) {
  return `${reference}-T${String(travellerIndex + 1).padStart(3, '0')}`;
}

export type GroupCertificate = {
  /** Roster position, from 0. */
  index: number;
  number: string;
  name: string;
  nationality: string;
  token: string;
};
export type GroupReceipt = {
  reference: string;
  productName: string;
  insurerName: string;
  /** `credit`: paid entirely by the premium the group already held (ADR-103). */
  method: 'lao_qr' | 'card' | 'legacy_demo' | 'credit';
  /** Premium already paid on the earlier version, applied as credit (ADR-103). */
  creditMinor: number;
  /** Charged for this version after credit. */
  chargeMinor: number;
  /** Credit beyond this version's premium, refunded (synthetic). */
  refundMinor: number;
  paymentReference: string | null;
  paidAt: string | null;
  perPersonMinor: number;
  travellerCount: number;
  totalMinor: number;
  currency: string;
  /** One per insured traveller, in roster order, once the traveller QR is prepared. */
  certificates: GroupCertificate[];
  /** True when the demonstration insurer has confirmed; groups also need TeleTour approval. */
  insurerConfirmed: boolean;
  /**
   * Issued under delegated insurer authority and not yet reviewed by the insurer (D1,
   * 12 Dec 2026). Never shown as "Insurer confirmed" until the insurer accepts.
   */
  insurerReviewPending: boolean;
  /** The insurer declined after a delegated issue: cancelled, refund under review. */
  insurerDeclined: boolean;
  /**
   * What an unconfirmed group waits for: the TeleTour approval, the insurer's answer, or the
   * agency recording an answer the insurer already gave.
   */
  insurerWaitsFor: 'teletour' | 'insurer' | 'record';
};

/**
 * The receipt for the current version of a paid group case, or null while unpaid. Read
 * from the case detail, so the page and the server never keep a second copy of it.
 */
/** `names` maps brand ids to the insurer directory names (ADR-062); placeholders otherwise. */
export function groupReceipt(d: CaseDetail, names: Record<string, string> = {}) {
  return d.kind === 'group' ? caseReceipt(d, names) : null;
}

/**
 * The same receipt for an individual trip, once its demonstration record exists: paid, the
 * demonstration insurer confirmed, and neither cancelled nor declined after issue. Null
 * otherwise, so an unfinished or cancelled trip never offers a policy document.
 */
export function individualReceipt(d: CaseDetail, names: Record<string, string> = {}) {
  if (d.kind !== 'individual' || d.status !== 'DEMO_COMPLETE') return null;
  const receipt = caseReceipt(d, names);
  return receipt && (receipt.insurerConfirmed || receipt.insurerReviewPending) ? receipt : null;
}

function caseReceipt(d: CaseDetail, names: Record<string, string>): GroupReceipt | null {
  const payment = d.payments.find((p) => p.status === 'SIMULATED_SUCCEEDED');
  if (!payment) return null;
  const quote = d.quotes.find((q) => q.id === payment.quoteId);
  if (!quote) return null;
  const success = payment.attempts.find((a) => a.status === 'SUCCEEDED');
  const insurerCode = insurerStatusCode(d.bind?.status, d.bind?.authority, d.bind?.review);
  const travellers = d.payload.travellers;
  const index = new Map(travellers.map((t, i) => [t.membershipId, i]));
  const certificates = [...d.verification]
    .map((v) => {
      const i = index.get(v.membershipId) ?? v.travellerIndex;
      const t = travellers[i];
      return t
        ? {
            i,
            number: certificateNumber(d.reference, i),
            name: t.name,
            nationality: t.nationality,
            token: v.token,
          }
        : null;
    })
    .filter((c): c is NonNullable<typeof c> => !!c)
    .sort((a, b) => a.i - b.i)
    .map(({ i, ...c }) => ({ index: i, ...c }));
  return {
    reference: d.reference,
    productName: quote.productName,
    insurerName:
      names[quote.insurerId] ??
      insurers.find((i) => i.id === quote.insurerId)?.name ??
      quote.insurerId,
    method: payment.method,
    creditMinor: payment.creditMinor ?? 0,
    chargeMinor: payment.chargeMinor ?? quote.amountMinor,
    refundMinor: payment.refundMinor ?? 0,
    paymentReference: success?.reference ?? null,
    paidAt: success?.completedAt ?? null,
    perPersonMinor: travellers.length ? Math.round(quote.amountMinor / travellers.length) : 0,
    travellerCount: travellers.length,
    totalMinor: quote.amountMinor,
    currency: quote.currency,
    certificates,
    insurerConfirmed: insurerCode === 'SIMULATED_CONFIRMED',
    insurerReviewPending: insurerCode === DELEGATED_REVIEW_PENDING,
    insurerDeclined: insurerCode === DELEGATED_DECLINED,
    insurerWaitsFor: !d.demoBindReady
      ? 'teletour'
      : d.insurerTask?.status === 'ACCEPTED_DEMO' || d.insurerTask?.status === 'DECLINED_DEMO'
        ? 'record'
        : 'insurer',
  };
}

// The roster parser and gender reader moved to the shared roster model (M1); kept here so
// existing imports keep working.
export { parseRosterText as parseRoster, genderOf, type RosterParse } from './roster.js';
