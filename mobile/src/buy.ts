// Buy cover in the app (ADR-099): the individual traveller journey the web runs in four steps
// (src/applications/NewApplication.tsx, ApplicationDetail.tsx, MobilePayment.tsx), against the
// same API with the bearer session:
//   1. Trip        POST /cases (individual draft)
//   2. Travellers  PUT /cases/:id, then POST /cases/:id/submit (attested, idempotent)
//   3. Cover       POST /cases/:id/quotes, POST /quotes/:id/accept
//   4. Pay         POST /quotes/:id/payment, POST /payments/:id/attempts,
//                  POST /payment-attempts/:id/simulate (demonstration simulator only)
// Payment stays synthetic (ADR-007, ADR-047): no bank or card is connected, no money moves and
// nothing here issues cover. The server checks and prices everything again; the checks below
// only save a round trip. Pure rules are kept free of React so they are unit tested.
import { randomUUID } from 'expo-crypto';
import {
  bandFor,
  suggestedProduct,
  travelDays,
  type Catalog,
  type Product,
} from '../../shared/products';
import { formatLak } from '../../shared/money';
import { tripLengthErrors, tripLengthMessage } from '../../shared/tripDates';
import { getJson, request, type FieldError } from './api';
import { addDays } from './dates';
import type { DestinationPlace, EntryBorder } from './places';

// --- Contract copies (shared/contracts.ts imports zod, which this app does not bundle) -----

export type TravellerGender = 'M' | 'F' | 'X';
export const travellerGenders: TravellerGender[] = ['M', 'F', 'X'];
/** The web's labels (src/lib.ts genderLabel), translated through the shared Lao dictionary. */
export const genderLabel: Record<TravellerGender, string> = {
  M: 'Male (M)',
  F: 'Female (F)',
  X: 'Unspecified (X)',
};

export type TravellerInput = {
  name: string;
  nationality: string;
  birthDate: string;
  documentNumber: string;
  /** Optional, as on the web; the ePolicy prints it (data-input review H3/H5). */
  gender?: TravellerGender;
};

export type Quote = {
  id: string;
  insurerId: string;
  productId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  acceptedAt: string | null;
  termsVersion: string;
};
export type AttemptStatus = 'PENDING' | 'EXPIRED' | 'FAILED' | 'SUCCEEDED';
export type PaymentAttempt = {
  id: string;
  paymentId: string;
  attemptNo: number;
  method: 'card' | 'lao_qr';
  provider?: 'demo-simulator' | 'easypos-sandbox';
  reference: string;
  qrPayload: string | null;
  amountMinor: number;
  currency: string;
  status: AttemptStatus;
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  /** Money that arrived but could not be used: being checked, or being returned (ADR-109). */
  moneyInReview?: 'checking' | 'refund' | null;
  synthetic: true;
};
export type Payment = {
  id: string;
  quoteId: string;
  status: string;
  method: 'card' | 'lao_qr' | 'legacy_demo';
  amountMinor: number;
  currency: string;
  attempts: PaymentAttempt[];
};
export type BuyCase = {
  id: string;
  reference: string;
  kind: 'individual' | 'group';
  status: string;
  version: number;
  submissionNumber: number;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  payload: Record<string, unknown> & { travellers?: TravellerInput[] };
  errors: FieldError[];
  quotes: Quote[];
  payments: Payment[];
  bind: { status: string; authority: 'simulated' | 'delegated_demo' } | null;
};
export type Insurer = { id: string; name: string; nameLo: string | null; status: string };

// --- API calls -----------------------------------------------------------------------------

export const getCase = (id: string) => getJson<BuyCase>(`/cases/${encodeURIComponent(id)}`);

export type TripInput = {
  destination: string;
  /** The district picked from the catalog; absent when the destination was typed. */
  destinationPlace?: DestinationPlace;
  entryPoint?: string;
  entryBorder?: EntryBorder;
  startDate: string;
  endDate: string;
};

/** The POST /cases body for an individual draft, as the web's trip step sends it. */
export const tripBody = (trip: TripInput) => ({
  kind: 'individual' as const,
  destination: trip.destination.trim(),
  ...(trip.destinationPlace ? { destinationPlace: trip.destinationPlace } : {}),
  ...(trip.entryPoint?.trim() ? { entryPoint: trip.entryPoint.trim() } : {}),
  ...(trip.entryBorder ? { entryBorder: trip.entryBorder } : {}),
  startDate: trip.startDate,
  endDate: trip.endDate,
  travellers: [],
  itinerary: [],
});

export const createTrip = (trip: TripInput) =>
  request<BuyCase>('/cases', { method: 'POST', body: tripBody(trip) });

/** Saves the travellers on the draft (the web's step 2 save), keeping the other trip fields. */
export const saveTravellers = (c: BuyCase, travellers: TravellerInput[]) =>
  request<unknown>(`/cases/${c.id}`, {
    method: 'PUT',
    body: {
      expectedVersion: c.version,
      payload: { ...c.payload, travellers: travellers.map(cleanTraveller) },
    },
  });

export const submitTrip = (c: BuyCase) =>
  request<unknown>(`/cases/${c.id}/submit`, {
    method: 'POST',
    body: { expectedVersion: c.version, idempotencyKey: randomUUID(), attested: true },
  });

export const requestQuote = (caseId: string, productId: string, insurerId: string) =>
  request<BuyCase>(`/cases/${caseId}/quotes`, { method: 'POST', body: { productId, insurerId } });

export const acceptQuote = (q: Quote) =>
  request<unknown>(`/quotes/${q.id}/accept`, {
    method: 'POST',
    body: { termsVersion: q.termsVersion, accepted: true },
  });

/** Payment intent (or the existing one) and a new synthetic attempt on it. */
export async function startAttempt(q: Quote, payment: Payment | null, method: 'card' | 'lao_qr') {
  const intent =
    payment ??
    (await request<Payment>(`/quotes/${q.id}/payment`, {
      method: 'POST',
      body: { idempotencyKey: randomUUID(), method },
    }));
  return request<PaymentAttempt>(`/payments/${intent.id}/attempts`, {
    method: 'POST',
    body: { idempotencyKey: randomUUID() },
  });
}

export const getAttempt = (id: string) => getJson<PaymentAttempt>(`/payment-attempts/${id}`);

/** The demonstration simulator stands in for the payer's bank. */
export const simulateAttempt = (id: string, outcome: 'success' | 'failure' | 'expire') =>
  request<PaymentAttempt>(`/payment-attempts/${id}/simulate`, {
    method: 'POST',
    body: { outcome },
  });

/** Active products with rate bands (Settings, ADR-063); null when the API did not answer. */
export async function loadCatalog(): Promise<Catalog | null> {
  try {
    const body = await getJson<{ products?: unknown }>('/products');
    return Array.isArray(body.products) ? (body.products as Product[]) : null;
  } catch {
    return null;
  }
}

/** The insurer directory (ADR-062); only active partners can be quoted. */
export async function loadInsurers(): Promise<Insurer[] | null> {
  try {
    const body = await getJson<{ insurers?: unknown }>('/insurers');
    if (!Array.isArray(body.insurers)) return null;
    return (body.insurers as Record<string, unknown>[])
      .map((row) => {
        const name = (row.name ?? {}) as { en?: unknown; lo?: unknown };
        return {
          id: String(row.id ?? ''),
          name: typeof name.en === 'string' ? name.en : String(row.id ?? ''),
          nameLo: typeof name.lo === 'string' && name.lo ? name.lo : null,
          status: String(row.status ?? ''),
        };
      })
      .filter((row) => row.id && row.status === 'active');
  } catch {
    return null;
  }
}

// --- Pure rules ----------------------------------------------------------------------------

export type BuyStep = 'trip' | 'travellers' | 'cover' | 'pay' | 'done';

/** Where the journey stands for a case, as the web's step states read it. */
export function buyStep(c: BuyCase | null): BuyStep {
  if (!c) return 'trip';
  if (c.status === 'DRAFT') return 'travellers';
  const payment = c.payments[0];
  if (payment?.status === 'SIMULATED_SUCCEEDED' || c.bind || c.status === 'DEMO_COMPLETE')
    return 'done';
  const q = currentQuote(c);
  if (q?.acceptedAt && (payment || !quoteExpired(q))) return 'pay';
  return 'cover';
}

/** The quote the latest payment is for, else the newest quote. */
export const currentQuote = (c: BuyCase): Quote | null => {
  const payment = c.payments[0];
  return c.quotes.find((q) => q.id === payment?.quoteId) ?? c.quotes[0] ?? null;
};

export const quoteExpired = (q: Quote, now = Date.now()) => Date.parse(q.expiresAt) <= now;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
export const validDate = (value: string) => {
  if (!isoDate.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/** English message keys for the trip step, or an empty list. */
export function tripProblems(
  trip: { destination: string; startDate: string; endDate: string },
  today: string,
): string[] {
  const problems: string[] = [];
  if (trip.destination.trim().length < 2)
    problems.push('Choose the province and district you are travelling to.');
  if (!validDate(trip.startDate) || !validDate(trip.endDate))
    problems.push('Choose the trip dates.');
  else {
    if (trip.startDate < today) problems.push('The trip cannot start in the past.');
    if (trip.endDate < trip.startDate) problems.push('The trip cannot end before it starts.');
    else if (tripLengthErrors(trip.startDate, trip.endDate).length)
      problems.push(tripLengthMessage);
  }
  return problems;
}

export const blankTraveller = (): TravellerInput => ({
  name: '',
  nationality: 'LA',
  birthDate: '',
  documentNumber: '',
});

/** Document numbers as the web types them (L3): capitals, no spaces. */
export const documentNumberInput = (value: string) => value.toUpperCase().replace(/\s+/g, '');

export const cleanTraveller = (t: TravellerInput): TravellerInput => ({
  name: t.name.trim(),
  nationality: t.nationality.trim().toUpperCase(),
  birthDate: t.birthDate.trim(),
  documentNumber: documentNumberInput(t.documentNumber),
  ...(t.gender ? { gender: t.gender } : {}),
});

export type TravellerField = Exclude<keyof TravellerInput, 'gender'> | 'gender';

/** The earliest birth date the forms offer (L2), as the web's date inputs. */
export const earliestBirthDate = '1900-01-01';
/** The furthest trip date the date pickers offer: two years ahead (a picker range, not a rule). */
export const latestTripDate = (today: string) => addDays(today, 730);

/** The first problem per field for one traveller, as the server's schema checks it. */
export function travellerProblems(
  t: TravellerInput,
  today: string,
): Partial<Record<TravellerField, string>> {
  const c = cleanTraveller(t);
  const out: Partial<Record<TravellerField, string>> = {};
  if (c.name.length < 2 || c.name.length > 160)
    out.name = 'Enter the full name as on the document.';
  if (!/^[A-Z]{2}$/.test(c.nationality)) out.nationality = 'Use a two-letter nationality code';
  if (!validDate(c.birthDate)) out.birthDate = 'Choose the date of birth.';
  else if (c.birthDate > today) out.birthDate = 'The date of birth cannot be in the future.';
  else if (c.birthDate < earliestBirthDate) out.birthDate = 'Check the date of birth.';
  if (c.documentNumber.length < 3 || c.documentNumber.length > 40)
    out.documentNumber = 'Enter the document number (3 to 40 characters).';
  return out;
}

/** Server field errors on `payload.travellers.N.field` mapped to the traveller form. */
export function travellerFieldErrors(fields: FieldError[]) {
  const out: { index: number; field: TravellerField }[] = [];
  for (const f of fields) {
    const match =
      /^payload\.travellers\.(\d+)\.(name|nationality|birthDate|documentNumber|gender)$/.exec(
        f.path,
      );
    if (match) out.push({ index: Number(match[1]), field: match[2] as TravellerField });
  }
  return out;
}

/** The package to preselect: the suggested one for these dates, else the first that prices. */
export function defaultPick(catalog: Catalog, startDate: string, endDate: string) {
  const suggestion = suggestedProduct(startDate, endDate, catalog);
  if (suggestion) return suggestion.product.id;
  return catalog.find((p) => bandFor(p.id, startDate, endDate, catalog))?.id ?? '';
}

/** Price per person and estimated total for a package, or null when it cannot be priced. */
export function estimate(
  catalog: Catalog,
  productId: string,
  startDate: string,
  endDate: string,
  travellers: number,
) {
  const band = bandFor(productId, startDate, endDate, catalog);
  const product = catalog.find((p) => p.id === productId);
  if (!band || !product) return null;
  return {
    days: travelDays(startDate, endDate),
    perPerson: band.amountMinor,
    total: band.amountMinor * Math.max(0, travellers),
    currency: product.currency,
    band,
  };
}

/** A product's text in the reader's language: Settings' Lao wording when present. */
export const productName = (p: Product | undefined, lang: 'en' | 'lo') =>
  !p ? '' : lang === 'lo' && p.lo?.name ? p.lo.name : p.name;

/** Kip as the web prints it ("LAK 69,500"); another currency with two decimals. */
export const money = (minor: number, currency: string) =>
  currency === 'LAK' ? formatLak(minor) : `${currency} ${(minor / 100).toFixed(2)}`;

/** The day after `today` (YYYY-MM-DD), the web's default trip start. */
export const nextDay = (today: string) =>
  new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
