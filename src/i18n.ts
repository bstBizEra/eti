// One language at a time. App sets the language on each render from the header toggle;
// t() then returns the Lao draft for an English source string, or the English itself.
// DRAFT: Lao wording (i18n.lo.ts) is a machine-assisted draft pending review by a Lao speaker
// (PRODUCT.md: Lao linguistic and legal review is pending). Keys are the English UI text.
export type Lang = 'en' | 'lo';
let current: Lang = 'en';
export const setLang = (lang: Lang) => {
  current = lang;
};
export const getLang = () => current;
// The Lao dictionary is a separate chunk, loaded only when Lao is chosen. Until it has
// arrived t() returns the English source text.
let LO: Record<string, string> | null = null;
let pending: Promise<void> | null = null;
export const laoReady = () => LO !== null;
export const loadLao = (): Promise<void> =>
  (pending ??= import('./i18n.lo').then(
    (m) => {
      LO = m.LO;
    },
    (error: unknown) => {
      // Offline before the chunk was cached: stay in English and allow a later retry.
      pending = null;
      throw error;
    },
  ));
/** The Lao draft for an English source string whatever the chosen language, once loaded. */
export const laoText = (en: string) => LO?.[en] ?? null;
export const t = (en: string) => (current === 'lo' && LO ? (LO[en] ?? en) : en);

// Lao month names (L1, 7 Dec retest). Browsers such as Chromium ship no Lao locale data, so
// Intl.DateTimeFormat('lo-LA') silently answers in English. Gregorian months as written in
// Lao; abbreviations follow the common dotted form. DRAFT, Lao review PENDING.
const LAO_MONTHS = [
  'ມັງກອນ',
  'ກຸມພາ',
  'ມີນາ',
  'ເມສາ',
  'ພຶດສະພາ',
  'ມິຖຸນາ',
  'ກໍລະກົດ',
  'ສິງຫາ',
  'ກັນຍາ',
  'ຕຸລາ',
  'ພະຈິກ',
  'ທັນວາ',
];
const LAO_MONTHS_SHORT = [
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
const parts = (value: Date, timeZone: string) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(value)
      .map((p) => [p.type, p.value]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>;
/** "December 2026" / "ທັນວາ 2026" in the current language. */
export const monthYear = (value: Date, timeZone = 'UTC') => {
  if (current !== 'lo')
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone }).format(
      value,
    );
  const p = parts(value, timeZone);
  return `${LAO_MONTHS[Number(p.month) - 1]} ${p.year}`;
};
/** "Dec" / "ທ.ວ." in the current language. */
export const monthShort = (value: Date, timeZone = 'UTC') =>
  current === 'lo'
    ? LAO_MONTHS_SHORT[Number(parts(value, timeZone).month) - 1]
    : new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone }).format(value);
/** "10 ທ.ວ. 2026" from day, month (1-12) and year: the Lao date when the page is in Lao. */
export const laoDayMonthYear = (day: number, month: number, year: number) =>
  `${day} ${LAO_MONTHS_SHORT[month - 1]} ${year}`;
/** "10 Dec, 14:05" / "10 ທ.ວ., 14:05": day, month and clock time without the year. */
export const dayMonthClock = (value: Date, timeZone = 'Asia/Vientiane') => {
  const p = parts(value, timeZone);
  const month =
    current === 'lo'
      ? LAO_MONTHS_SHORT[Number(p.month) - 1]
      : new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone }).format(value);
  return `${Number(p.day)} ${month}, ${p.hour}:${p.minute}`;
};
/** "10 Dec 2026, 14:05" / "10 ທ.ວ. 2026, 14:05" in the current language. */
export const dayMonthTime = (value: Date, timeZone = 'Asia/Vientiane') => {
  const p = parts(value, timeZone);
  const month =
    current === 'lo'
      ? LAO_MONTHS_SHORT[Number(p.month) - 1]
      : new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone }).format(value);
  return `${Number(p.day)} ${month} ${p.year}, ${p.hour}:${p.minute}`;
};
