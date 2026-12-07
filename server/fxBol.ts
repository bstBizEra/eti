// Bank of the Lao PDR daily exchange rates (ADR-072). The owner chose BOL as the source and a
// daily update (7 December 2026). BOL offers no API: its public page
// https://www.bol.gov.la/en/ExchangRate lists buy and sell rates per currency for each banking
// day. This module reads that page and turns it into an exchange_rates DRAFT body. It never
// approves anything: a draft still needs an operations admin to submit it and a second admin or
// finance member to approve it (four-eyes, ADR-060), so a broken or tampered page cannot move
// the rates travellers see on its own.
import {
  bolRatePage,
  bolRateSource,
  exchangeRatesSchema,
  type ExchangeRatesSetting,
} from '../shared/settings.js';
import { displayCurrencies, type DisplayCurrency } from '../shared/money.js';

export type BolQuote = { buy: number; sell: number; mid: number };
export type BolRates = {
  /** The banking day the page shows, YYYY-MM-DD. */
  date: string;
  quotes: Partial<Record<DisplayCurrency, BolQuote>>;
};

/**
 * A BOL figure to a number. The page writes kip with a dot for thousands ("22.515" is 22,515
 * kip) and a comma for decimals ("668,40" is 668.40 kip).
 */
export function parseBolNumber(text: string): number | null {
  const clean = text.replace(/&nbsp;|\s/g, '');
  if (!/^\d{1,3}(?:\.\d{3})*(?:,\d+)?$|^\d+(?:,\d+)?$/.test(clean)) return null;
  const n = Number(clean.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const cellText = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();

/** Reads the ExchangRate page. Throws when the page no longer has the expected shape. */
export function parseBolExchangeRates(html: string): BolRates {
  const dateMatch = /Date:\s*(\d{2})-(\d{2})-(\d{4})/.exec(html);
  if (!dateMatch) throw new Error('BOL page: no "Date: dd-mm-yyyy" line found.');
  const date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
  const quotes: BolRates['quotes'] = {};
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]));
    // No | flag | name | code | buy | sell
    if (cells.length < 6) continue;
    const code = cells[3].toUpperCase();
    if (!(displayCurrencies as readonly string[]).includes(code)) continue;
    const buy = parseBolNumber(cells[4]);
    const sell = parseBolNumber(cells[5]);
    if (buy === null || sell === null || sell < buy)
      throw new Error(`BOL page: unreadable ${code} rates "${cells[4]}" / "${cells[5]}".`);
    const mid = Math.round(((buy + sell) / 2) * 10000) / 10000;
    quotes[code as DisplayCurrency] = { buy, sell, mid };
  }
  if (!quotes.USD) throw new Error('BOL page: no USD row found.');
  return { date, quotes };
}

/**
 * A draft body from BOL rates: mid of buy and sell, BOL as the source, daily cadence. A
 * currency BOL did not list keeps its previous rate (or stays empty).
 */
export function bolDraftBody(
  bol: BolRates,
  previous?: ExchangeRatesSetting | null,
): ExchangeRatesSetting {
  const rates = Object.fromEntries(
    displayCurrencies.map((c) => [c, bol.quotes[c]?.mid ?? previous?.rates[c] ?? null]),
  ) as ExchangeRatesSetting['rates'];
  return exchangeRatesSchema.parse({
    rates,
    source: bolRateSource,
    effectiveOn: bol.date,
    cadence: 'daily',
  });
}

/** Largest relative move between two rate sets, for a sanity flag before approval. */
export function largestMove(
  before: ExchangeRatesSetting['rates'],
  after: ExchangeRatesSetting['rates'],
) {
  let worst: { currency: DisplayCurrency; percent: number } | null = null;
  for (const c of displayCurrencies) {
    const a = before[c];
    const b = after[c];
    if (!a || !b) continue;
    const percent = Math.round((Math.abs(b - a) / a) * 10000) / 100;
    if (!worst || percent > worst.percent) worst = { currency: c, percent };
  }
  return worst;
}

/** Fetches the page (from a host that can reach bol.gov.la; the cloud sandbox cannot). */
export async function fetchBolPage(url = bolRatePage, timeoutMs = 20_000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`BOL page answered HTTP ${res.status}.`);
  return res.text();
}
