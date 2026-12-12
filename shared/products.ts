// Proposed 11 June 2026 workbook rates. Demonstration only; insurer terms and eligibility are unverified.
// Since ADR-063 these are the DEFAULTS: the approved `products` Admin Settings version replaces
// them (server/catalog.ts on the server, src/catalog.ts on screens). Functions below take the
// catalogue to price from and fall back to these defaults.

export type PriceBand = { minDays: number; maxDays: number; amountMinor: number };
export type Product = {
  id: string;
  name: string;
  description: string;
  currency: string;
  bands: PriceBand[];
  features: string[];
  exclusions: string;
  termsVersion: string;
  synthetic: boolean;
  /** Suggested and selected by default (ADR-085); at most one product. */
  suggested?: boolean;
  /** Lao wording from Admin Settings; absent for the defaults, which screens translate. */
  lo?: {
    name: string | null;
    description: string | null;
    features: (string | null)[];
    exclusions: string | null;
  };
};
export type Catalog = readonly Product[];

export const products: Product[] = [
  {
    id: 'gold-demo',
    name: 'Gold',
    suggested: true,
    description: 'Proposed travel cover with accident, medical and assistance benefits.',
    currency: 'LAK',
    bands: [
      { minDays: 1, maxDays: 1, amountMinor: 6950000 },
      { minDays: 2, maxDays: 3, amountMinor: 13000000 },
      { minDays: 4, maxDays: 7, amountMinor: 18500000 },
      { minDays: 8, maxDays: 14, amountMinor: 26200000 },
      { minDays: 15, maxDays: 30, amountMinor: 45890000 },
      { minDays: 31, maxDays: 60, amountMinor: 67890000 },
    ],
    features: [
      'Proposed sum insured: LAK 485,110,000 for 1 day; LAK 503,310,000 for 2–60 days',
      'Accidental death or total permanent disability: proposed maximum LAK 250,000,000 for ages 16–75; LAK 125,000,000 outside that band',
      'Accident medical expenses: proposed maximum LAK 55,000,000',
      'Lost baggage during international round-trip travel: not included for 1 day; proposed maximum LAK 5,500,000 for 2–60 days',
      'Hospital daily allowance: proposed LAK 110,000 per day, maximum 7 days',
      'Repatriation of remains: proposed maximum LAK 55,000,000',
      'Personal liability: not included for 1 day; proposed LAK 10,000,000 for 2–60 days',
      'Passport loss: not included for 1 day; proposed LAK 2,700,000 for 2–60 days',
    ],
    exclusions:
      'Proposed limits only. Actual coverage, exclusions, age eligibility and policy wording require insurer approval.',
    termsVersion: 'proposed-2026-06-11',
    synthetic: true,
  },
  {
    id: 'platinum-demo',
    name: 'Platinum',
    description: 'Proposed higher accident and medical limits for trips of 4–60 days.',
    currency: 'LAK',
    bands: [
      { minDays: 4, maxDays: 7, amountMinor: 21250000 },
      { minDays: 8, maxDays: 14, amountMinor: 35000000 },
      { minDays: 15, maxDays: 30, amountMinor: 51500000 },
      { minDays: 31, maxDays: 60, amountMinor: 74600000 },
    ],
    features: [
      'Proposed sum insured: LAK 598,310,000',
      'Accidental death or total permanent disability: proposed maximum LAK 300,000,000 for ages 16–75; LAK 150,000,000 outside that band',
      'Accident medical expenses: proposed maximum LAK 75,000,000',
      'Lost baggage during international round-trip travel: proposed maximum LAK 5,500,000',
      'Hospital daily allowance: proposed LAK 110,000 per day, maximum 7 days',
      'Repatriation of remains: proposed maximum LAK 55,000,000',
      'Personal liability: proposed maximum LAK 10,000,000',
      'Passport loss: proposed maximum LAK 2,700,000',
    ],
    exclusions:
      'Proposed limits only. Actual coverage, exclusions, age eligibility and policy wording require insurer approval.',
    termsVersion: 'proposed-2026-06-11',
    synthetic: true,
  },
];

export const insurers = ['A', 'B', 'C', 'D', 'E'].map((letter) => ({
  id: `demo-${letter.toLowerCase()}`,
  name: `Placeholder insurer ${letter}`,
  mark: letter,
  synthetic: true,
}));

export function travelDays(startDate: string, endDate: string): number | null {
  const start = Date.parse(startDate),
    end = Date.parse(endDate);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(endDate) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    new Date(start).toISOString().slice(0, 10) !== startDate ||
    new Date(end).toISOString().slice(0, 10) !== endDate ||
    end < start
  )
    return null;
  return Math.round((end - start) / 86400000) + 1;
}

export function bandFor(
  productId: string,
  startDate: string,
  endDate: string,
  catalog: Catalog = products,
) {
  const days = travelDays(startDate, endDate);
  return days === null
    ? undefined
    : catalog
        .find((p) => p.id === productId)
        ?.bands.find((b) => b.minDays <= days && days <= b.maxDays);
}

export function eligibleProducts(startDate: string, endDate: string, catalog: Catalog = products) {
  return catalog.filter((p) => bandFor(p.id, startDate, endDate, catalog));
}

export function priceFor(
  productId: string,
  startDate: string,
  endDate: string,
  travellers: number,
  catalog: Catalog = products,
) {
  const band = bandFor(productId, startDate, endDate, catalog);
  return band && Number.isInteger(travellers) && travellers > 0
    ? band.amountMinor * travellers
    : null;
}

/**
 * The package suggested and selected by default (ADR-085): the active product Admin Settings
 * marks as suggested, else the first one listed. Never a product id fixed in code.
 */
export function defaultProduct(catalog: Catalog = products): Product | undefined {
  return catalog.find((p) => p.suggested) ?? catalog[0];
}
export const defaultProductId = (catalog: Catalog = products) => defaultProduct(catalog)?.id ?? '';

/**
 * The package to suggest for a trip, with the facts behind its one-line reason (ADR-027).
 * The suggested package (ADR-085) is the default whenever it is eligible; the reason names
 * the trip-length band and whether the next listed package is also available. Not advice and
 * not an eligibility decision: insurer terms remain unverified.
 */
export function suggestedProduct(startDate: string, endDate: string, catalog: Catalog = products) {
  const days = travelDays(startDate, endDate);
  const product = defaultProduct(catalog);
  const band = product && bandFor(product.id, startDate, endDate, catalog);
  if (days === null || !product || !band) return null;
  const other = catalog.find((p) => p.id !== product.id);
  return {
    productId: product.id,
    product,
    days,
    band,
    alternative: other
      ? {
          product: other,
          available: !!bandFor(other.id, startDate, endDate, catalog),
          minDays: Math.min(...other.bands.map((b) => b.minDays)),
        }
      : null,
  };
}
