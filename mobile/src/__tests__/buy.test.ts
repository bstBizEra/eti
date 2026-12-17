import { randomUUID } from 'node:crypto';
import { products } from '../../../shared/products';
import {
  acceptQuote,
  buyStep,
  cleanTraveller,
  createTrip,
  documentNumberInput,
  defaultPick,
  estimate,
  money,
  nextDay,
  saveTravellers,
  startAttempt,
  submitTrip,
  travellerFieldErrors,
  travellerProblems,
  tripProblems,
  type BuyCase,
  type Quote,
} from '../buy';
import { memoryTokenStore, setTokenStore } from '../session';

jest.mock('expo-crypto', () => ({
  ...jest.requireActual('expo-crypto'),
  randomUUID: () => mockUuid(),
}));
const mockUuid = () => randomUUID();

// Buy cover in the app (ADR-099): the web's individual journey on the same API, payment by
// the synthetic simulator only. Synthetic values only.
type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let replies: unknown[] = [];
beforeEach(() => {
  calls = [];
  replies = [];
  setTokenStore(memoryTokenStore());
  global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(url).replace(/^.*\/api\/v1/, ''),
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return { ok: true, status: 200, json: async () => replies.shift() ?? {} } as Response;
  }) as typeof fetch;
});

const quote: Quote = {
  id: 'q-1',
  insurerId: 'A',
  productId: 'silver',
  productName: 'Silver',
  amountMinor: 6_950_000,
  currency: 'LAK',
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  acceptedAt: null,
  termsVersion: 'terms-1',
};
const base: BuyCase = {
  id: 'case-1',
  reference: 'ET-2026-ABCD1234',
  kind: 'individual',
  status: 'DRAFT',
  version: 3,
  submissionNumber: 1,
  destination: 'Vientiane',
  startDate: '2026-12-20',
  endDate: '2026-12-26',
  travellerCount: 0,
  payload: {
    kind: 'individual',
    destination: 'Vientiane',
    startDate: '2026-12-20',
    endDate: '2026-12-26',
    travellers: [],
    itinerary: [],
  },
  errors: [],
  quotes: [],
  payments: [],
  bind: null,
};

describe('buy journey state', () => {
  it('follows the web steps: trip, travellers, cover, pay, done', () => {
    expect(buyStep(null)).toBe('trip');
    expect(buyStep(base)).toBe('travellers');
    const ready = { ...base, status: 'READY_FOR_QUOTE' };
    expect(buyStep(ready)).toBe('cover');
    expect(buyStep({ ...ready, quotes: [quote] })).toBe('cover');
    const accepted = { ...ready, quotes: [{ ...quote, acceptedAt: '2026-12-13T01:00:00Z' }] };
    expect(buyStep(accepted)).toBe('pay');
    const expired = {
      ...accepted,
      quotes: [{ ...accepted.quotes[0], expiresAt: '2026-12-01T00:00:00Z' }],
    };
    expect(buyStep(expired)).toBe('cover');
    const pending = {
      ...expired,
      payments: [
        {
          id: 'p-1',
          quoteId: 'q-1',
          status: 'PENDING',
          method: 'lao_qr' as const,
          amountMinor: 1,
          currency: 'LAK',
          attempts: [],
        },
      ],
    };
    // An expired quote with an open payment intent stays on the payment step.
    expect(buyStep(pending)).toBe('pay');
    expect(
      buyStep({
        ...pending,
        payments: [{ ...pending.payments[0], status: 'SIMULATED_SUCCEEDED' }],
      }),
    ).toBe('done');
  });

  it('checks the trip and each traveller as the server schema does', () => {
    expect(
      tripProblems(
        { destination: 'V', startDate: '2026-12-20', endDate: '2026-12-19' },
        '2026-12-13',
      ),
    ).toEqual([
      'Choose the province and district you are travelling to.',
      'The trip cannot end before it starts.',
    ]);
    expect(
      tripProblems(
        { destination: 'Vang Vieng', startDate: '2026-02-30', endDate: '2026-03-01' },
        '2026-01-01',
      ),
    ).toEqual(['Choose the trip dates.']);
    expect(
      tripProblems(
        { destination: 'Pakse', startDate: '2026-12-12', endDate: '2026-12-14' },
        '2026-12-13',
      ),
    ).toEqual(['The trip cannot start in the past.']);
    expect(
      tripProblems(
        { destination: 'Pakse', startDate: '2027-03-01', endDate: '2027-04-30' },
        '2027-01-01',
      ),
    ).toEqual(['A trip can last 1 to 60 days. Choose an end date within 60 days of the start.']);
    expect(
      travellerProblems(
        {
          name: 'Synthetic Person',
          nationality: 'la',
          birthDate: '1990-05-01',
          documentNumber: 'SPEC123',
        },
        '2026-12-13',
      ),
    ).toEqual({});
    // L2/L3: birth dates before 1900 are refused; document numbers are capitals without spaces.
    expect(
      travellerProblems(
        { name: 'Old Person', nationality: 'LA', birthDate: '1899-12-31', documentNumber: 'abc' },
        '2026-12-13',
      ),
    ).toEqual({ birthDate: 'Check the date of birth.' });
    expect(documentNumberInput('ab 12 cd')).toBe('AB12CD');
    expect(
      cleanTraveller({
        name: ' Gina ',
        nationality: 'la',
        birthDate: '1990-01-01',
        documentNumber: 'x 1',
        gender: 'F',
      }),
    ).toEqual({
      name: 'Gina',
      nationality: 'LA',
      birthDate: '1990-01-01',
      documentNumber: 'X1',
      gender: 'F',
    });
    expect(
      Object.keys(
        travellerProblems(
          { name: 'X', nationality: 'LAO', birthDate: '2030-01-01', documentNumber: 'A' },
          '2026-12-13',
        ),
      ),
    ).toEqual(['name', 'nationality', 'birthDate', 'documentNumber']);
    expect(
      travellerFieldErrors([
        { path: 'payload.travellers.1.documentNumber', message: 'Too short' },
        { path: 'payload.travellers.0.gender', message: 'Invalid option' },
        { path: 'destination', message: 'x' },
      ]),
    ).toEqual([
      { index: 1, field: 'documentNumber' },
      { index: 0, field: 'gender' },
    ]);
  });

  it('prices from the catalogue and preselects the suggested package', () => {
    const pick = defaultPick(products, '2026-12-20', '2026-12-26');
    expect(pick).not.toBe('');
    const price = estimate(products, pick, '2026-12-20', '2026-12-26', 2)!;
    expect(price.total).toBe(price.perPerson * 2);
    expect(estimate(products, 'nope', '2026-12-20', '2026-12-26', 2)).toBeNull();
    expect(money(6_950_000, 'LAK')).toBe('LAK 69,500');
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });
});

describe('buy journey API calls', () => {
  it('uses the same routes and bodies as the web', async () => {
    await createTrip({
      destination: ' Luang Prabang ',
      startDate: '2026-12-20',
      endDate: '2026-12-26',
    });
    expect(calls[0]).toEqual({
      url: '/cases',
      method: 'POST',
      body: {
        kind: 'individual',
        destination: 'Luang Prabang',
        startDate: '2026-12-20',
        endDate: '2026-12-26',
        travellers: [],
        itinerary: [],
      },
    });
    await saveTravellers(base, [
      {
        name: ' Synthetic Person ',
        nationality: 'la',
        birthDate: '1990-05-01',
        documentNumber: 'SPEC123',
      },
    ]);
    expect(calls[1].method).toBe('PUT');
    expect(calls[1].url).toBe('/cases/case-1');
    expect(calls[1].body).toEqual({
      expectedVersion: 3,
      payload: {
        ...base.payload,
        travellers: [
          {
            name: 'Synthetic Person',
            nationality: 'LA',
            birthDate: '1990-05-01',
            documentNumber: 'SPEC123',
          },
        ],
      },
    });
    await submitTrip(base);
    const submit = calls[2].body as Record<string, unknown>;
    expect(calls[2].url).toBe('/cases/case-1/submit');
    expect(submit.attested).toBe(true);
    expect(submit.expectedVersion).toBe(3);
    expect(submit.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await acceptQuote(quote);
    expect(calls[3]).toEqual({
      url: '/quotes/q-1/accept',
      method: 'POST',
      body: { termsVersion: 'terms-1', accepted: true },
    });
  });

  it('creates one payment intent, then a synthetic attempt on it', async () => {
    replies.push({ id: 'p-1' }, { id: 'a-1', status: 'PENDING' });
    await startAttempt(quote, null, 'lao_qr');
    expect(calls.map((c) => c.url)).toEqual(['/quotes/q-1/payment', '/payments/p-1/attempts']);
    expect((calls[0].body as { method: string }).method).toBe('lao_qr');
    calls = [];
    await startAttempt(
      quote,
      {
        id: 'p-1',
        quoteId: 'q-1',
        status: 'PENDING',
        method: 'lao_qr',
        amountMinor: 1,
        currency: 'LAK',
        attempts: [],
      },
      'lao_qr',
    );
    // An existing intent is reused: only a new attempt is made.
    expect(calls.map((c) => c.url)).toEqual(['/payments/p-1/attempts']);
  });
});
