// Proposed 11 June 2026 workbook rates. Demonstration only; insurer terms and eligibility are unverified.
export const products = [
  {
    id: 'gold-demo',
    name: 'Gold',
    description: 'Proposed travel cover with accident, medical and assistance benefits.',
    currency: 'LAK',
    bands: [
      {
        minDays: 1,
        maxDays: 1,
        amountMinor: 6950000,
        netMinor: 4500000,
        vatMinor: 450000,
        registrationMinor: 2000000,
      },
      {
        minDays: 2,
        maxDays: 3,
        amountMinor: 13000000,
        netMinor: 10000000,
        vatMinor: 1000000,
        registrationMinor: 2000000,
      },
      {
        minDays: 4,
        maxDays: 7,
        amountMinor: 18500000,
        netMinor: 15000000,
        vatMinor: 1500000,
        registrationMinor: 2000000,
      },
      {
        minDays: 8,
        maxDays: 14,
        amountMinor: 26200000,
        netMinor: 22000000,
        vatMinor: 2200000,
        registrationMinor: 2000000,
      },
      {
        minDays: 15,
        maxDays: 30,
        amountMinor: 45890000,
        netMinor: 39900000,
        vatMinor: 3990000,
        registrationMinor: 2000000,
      },
      {
        minDays: 31,
        maxDays: 60,
        amountMinor: 67890000,
        netMinor: 59900000,
        vatMinor: 5990000,
        registrationMinor: 2000000,
      },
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
      {
        minDays: 4,
        maxDays: 7,
        amountMinor: 21250000,
        netMinor: 17500000,
        vatMinor: 1750000,
        registrationMinor: 2000000,
      },
      {
        minDays: 8,
        maxDays: 14,
        amountMinor: 35000000,
        netMinor: 30000000,
        vatMinor: 3000000,
        registrationMinor: 2000000,
      },
      {
        minDays: 15,
        maxDays: 30,
        amountMinor: 51500000,
        netMinor: 45000000,
        vatMinor: 4500000,
        registrationMinor: 2000000,
      },
      {
        minDays: 31,
        maxDays: 60,
        amountMinor: 74600000,
        netMinor: 66000000,
        vatMinor: 6600000,
        registrationMinor: 2000000,
      },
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

export function bandFor(productId: string, startDate: string, endDate: string) {
  const days = travelDays(startDate, endDate);
  return days === null
    ? undefined
    : products
        .find((p) => p.id === productId)
        ?.bands.find((b) => b.minDays <= days && days <= b.maxDays);
}

export function eligibleProducts(startDate: string, endDate: string) {
  return products.filter((p) => bandFor(p.id, startDate, endDate));
}

export function priceFor(
  productId: string,
  startDate: string,
  endDate: string,
  travellers: number,
) {
  const band = bandFor(productId, startDate, endDate);
  return band && Number.isInteger(travellers) && travellers > 0
    ? band.amountMinor * travellers
    : null;
}

export function priceBreakdownFor(
  productId: string,
  startDate: string,
  endDate: string,
  travellers: number,
) {
  const band = bandFor(productId, startDate, endDate);
  const product = products.find((p) => p.id === productId);
  if (!band || !product || !Number.isInteger(travellers) || travellers <= 0) return null;
  return {
    netMinor: band.netMinor * travellers,
    vatMinor: band.vatMinor * travellers,
    registrationMinor: band.registrationMinor * travellers,
    totalMinor: band.amountMinor * travellers,
    currency: product.currency,
    insuredCount: travellers,
  };
}
