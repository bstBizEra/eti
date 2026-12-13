// Money in eTravel (ADR-071, owner decision 7 December 2026: "for currency in every source,
// main is LAK"). Every amount is stored and decided in Lao kip (LAK), in minor units of 1/100
// kip (ISO 4217: two decimals), as products and payments already were. Other currencies are
// only shown beside a kip amount, converted at the exchange rates an operations admin publishes
// in Admin Settings (four-eyes); a converted figure is indicative and never stored, charged or
// decided on. No zod here, so screens can import it.

/** The one stored currency. */
export const baseCurrency = 'LAK' as const;
export type BaseCurrency = typeof baseCurrency;

/** Currencies shown beside a kip amount. CNY is the ISO code of the renminbi (RMB). */
export const displayCurrencies = ['USD', 'THB', 'CNY'] as const;
export type DisplayCurrency = (typeof displayCurrencies)[number];
export const displayCurrencyNames: Record<DisplayCurrency, string> = {
  USD: 'US dollar (USD)',
  THB: 'Thai baht (THB)',
  CNY: 'Chinese yuan renminbi (RMB, CNY)',
};

/** Kip for one unit of each currency, as published; null while not set. */
export type LakRates = Record<DisplayCurrency, number | null>;
export const noRates: LakRates = { USD: null, THB: null, CNY: null };

/** Whole kip to minor units and back (1 kip = 100 minor units). */
export const kipToMinor = (kip: number) => Math.round(kip * 100);
export const minorToKip = (minor: number) => minor / 100;

/**
 * Kip minor units converted to `currency`, in that currency's major units (for example
 * dollars), or null without a rate. Rounded to cents for display only.
 */
export function fromLak(minor: number, currency: DisplayCurrency, rates: LakRates) {
  const rate = rates[currency];
  if (!rate || rate <= 0 || !Number.isFinite(minor)) return null;
  return Math.round((minor / 100 / rate) * 100) / 100;
}

/** An amount in a display currency (major units) to kip minor units, or null without a rate. */
export function toLakMinor(amount: number, currency: DisplayCurrency, rates: LakRates) {
  const rate = rates[currency];
  if (!rate || rate <= 0 || !Number.isFinite(amount)) return null;
  return Math.round(amount * rate * 100);
}

/** "LAK 69,500" (minor units in, whole kip out unless there are att). */
export function formatLak(minor: number) {
  const kip = minor / 100;
  return `LAK ${kip.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(kip) ? 0 : 2,
  })}`;
}

/** "USD 3.20", "THB 110", "CNY 23.40": two decimals unless the figure is whole and large. */
export function formatForeign(amount: number, currency: DisplayCurrency) {
  const digits = Math.abs(amount) >= 1000 ? 0 : 2;
  return `${currency} ${amount.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** Indicative conversions of a kip amount, one per currency with a published rate. */
export function lakEquivalents(
  minor: number,
  rates: LakRates,
  currencies: readonly DisplayCurrency[] = displayCurrencies,
) {
  return currencies.flatMap((c) => {
    const value = fromLak(minor, c, rates);
    return value === null ? [] : [{ currency: c, value, text: formatForeign(value, c) }];
  });
}

/**
 * Typed amount to minor units: kip as whole kip with optional thousands separators
 * ("15,000,000"), any other currency with up to two decimals ("1200.50"). Null when invalid.
 */
export function parseAmount(text: string, currency: string): number | null {
  const v = text.trim().replace(/[\s,]/g, '');
  if (currency === 'LAK') return /^\d{1,13}$/.test(v) ? Number(v) * 100 : null;
  return /^\d{1,10}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null;
}

/** An amount as a form field shows it: whole kip, or two decimals for other currencies. */
export const amountText = (minor: number, currency: string) =>
  currency === 'LAK' ? String(Math.round(minor / 100)) : (minor / 100).toFixed(2);
