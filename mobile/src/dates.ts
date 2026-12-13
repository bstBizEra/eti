// Dates for the traveller app in English or Lao. Intl has no usable Lao locale data
// (Intl.DateTimeFormat('lo-LA') answers in English, and Hermes builds vary), so the month
// names are written out here and the Asia/Vientiane clock is computed by hand: Laos is UTC+7
// all year, with no daylight saving. Month names match the web's Lao month list (branch
// claude/lao-l1, src/i18n.ts LAO_MONTHS_SHORT); move both into shared/ once that merges.
// DRAFT Lao, review by a Lao speaker PENDING.
import type { Lang } from './i18n';

const EN_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const LO_SHORT = [
  'ມ.ກ.',
  'ກ.ພ.',
  'ມ.ນ.',
  'ມ.ສ.',
  'ພ.ພ.',
  'ມິ.ຖ.',
  'ກ.ລ.',
  'ສ.ຫ.',
  'ກ.ຍ.',
  'ຕ.ລ.',
  'ພ.ຈ.',
  'ທ.ວ.',
];
const VIENTIANE_OFFSET_MS = 7 * 3600_000;

const month = (index: number, lang: Lang) => (lang === 'lo' ? LO_SHORT : EN_SHORT)[index];
const pad = (n: number) => String(n).padStart(2, '0');

/** A calendar date ("2027-01-05") as "5 Jan 2027" / "5 ມ.ກ. 2027"; anything else as given. */
export function formatDate(value: string, lang: Lang): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value || '—';
  const m = Number(match[2]) - 1;
  if (m < 0 || m > 11) return value;
  return `${Number(match[3])} ${month(m, lang)} ${match[1]}`;
}

/** Today's calendar date on the Vientiane clock, as "2026-12-10". */
export function vientianeToday(now = Date.now()): string {
  const d = new Date(now + VIENTIANE_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** An instant as "10 Dec 2026, 14:05" on the Vientiane clock, in the current language. */
export function formatDateTime(iso: string, lang: Lang): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  const d = new Date(ms + VIENTIANE_OFFSET_MS);
  return `${d.getUTCDate()} ${month(d.getUTCMonth(), lang)} ${d.getUTCFullYear()}, ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}`;
}

/** Month names for a date picker, in the current language. */
export const monthNames = (lang: Lang) => (lang === 'lo' ? LO_SHORT : EN_SHORT);

/** Days in a month (`month` 1–12), leap years included. */
export const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** "YYYY-MM-DD" from parts, with the day pulled back into the month (31 Feb → 28/29 Feb). */
export function composeDate(year: number, month: number, day: number): string {
  const d = Math.min(Math.max(1, day), daysInMonth(year, month));
  return `${year}-${pad(month)}-${pad(d)}`;
}

/** A calendar date as numbers, or null when it is not "YYYY-MM-DD". */
export function dateParts(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

/** The date kept between `min` and `max` (both "YYYY-MM-DD", either may be omitted). */
export const clampDate = (value: string, min?: string, max?: string) =>
  min && value < min ? min : max && value > max ? max : value;

/** `n` days after a calendar date (negative for before). */
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
