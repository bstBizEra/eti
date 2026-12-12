import { z } from 'zod';
import type { CaseDetail, Traveller, TravellerGender } from './contracts.js';
import { travellerSchema } from './contracts.js';
import { bandFor, insurers, products, travelDays, type Catalog } from './products.js';
import {
  DELEGATED_DECLINED,
  DELEGATED_REVIEW_PENDING,
  insurerStatusCode,
} from './insurerStatus.js';

/**
 * Group tour insurance checkout (ADR-056). A tour operator buys proposed cover for a whole
 * tour group on one page: trip, roster, cover and price, then a mock payment that always
 * succeeds and one demonstration certificate per traveller. Everything is synthetic: the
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
  method: 'lao_qr' | 'card' | 'legacy_demo';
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
};

/**
 * The receipt for the current version of a paid group case, or null while unpaid. Read
 * from the case detail, so the page and the server never keep a second copy of it.
 */
/** `names` maps brand ids to the insurer directory names (ADR-062); placeholders otherwise. */
export function groupReceipt(
  d: CaseDetail,
  names: Record<string, string> = {},
): GroupReceipt | null {
  const payment = d.payments.find((p) => p.status === 'SIMULATED_SUCCEEDED');
  if (d.kind !== 'group' || !payment) return null;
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
  };
}

export type RosterParse = { travellers: Traveller[]; errors: { line: number; message: string }[] };

/**
 * Reads pasted spreadsheet rows: name, nationality (two letters), date of birth
 * (YYYY-MM-DD), travel document number and, optionally, gender (M, F or X; "male", "female"
 * and the Lao words are accepted), separated by tabs or commas. A header row whose
 * first cell says "name" is skipped. Rows that fail the traveller schema are reported by
 * line and left out; nothing is saved until the operator saves the roster.
 */
export function parseRoster(text: string, limit = 1000): RosterParse {
  const travellers: Traveller[] = [];
  const errors: RosterParse['errors'] = [];
  const lines = text.split(/\r?\n/);
  for (const [n, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.split(line.includes('\t') ? '\t' : ',').map((c) => c.trim());
    if (n === 0 && /^(full\s*)?name$/i.test(cells[0] ?? '')) continue;
    if (travellers.length >= limit) {
      errors.push({ line: n + 1, message: `More than ${limit} travellers.` });
      break;
    }
    const [name, nationality, birthDate, documentNumber, genderCell = ''] = cells;
    const gender = genderOf(genderCell);
    const parsed = travellerSchema.safeParse({
      name,
      nationality,
      birthDate,
      documentNumber,
      ...(genderCell ? { gender: gender ?? genderCell } : {}),
    });
    if (parsed.success) travellers.push(parsed.data);
    else
      errors.push({
        line: n + 1,
        message: parsed.error.issues
          .map((i) => `${String(i.path[0] ?? 'row')}: ${i.message}`)
          .join('; '),
      });
  }
  return { travellers, errors };
}

/** M, F or X from a pasted cell, or null when the cell is not a recognised gender. */
export function genderOf(cell: string): TravellerGender | null {
  const v = cell.trim().toLowerCase();
  if (['m', 'male', 'ຊາຍ'].includes(v)) return 'M';
  if (['f', 'female', 'ຍິງ'].includes(v)) return 'F';
  if (['x', 'unspecified', 'ບໍ່ລະບຸ'].includes(v)) return 'X';
  return null;
}
