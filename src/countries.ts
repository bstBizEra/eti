import { getLang, type Lang } from './i18n';
import { COMMON_COUNTRIES, COMMON_COUNTRY_NAMES, COUNTRY_CODES } from '../shared/countries';
export { COMMON_COUNTRIES, COUNTRY_CODES };

const displayNames = new Map<Lang, Intl.DisplayNames | undefined>();
const namesFor = (lang: Lang) => {
  if (!displayNames.has(lang)) {
    try {
      displayNames.set(lang, new Intl.DisplayNames([lang, 'en'], { type: 'region' }));
    } catch {
      displayNames.set(lang, undefined);
    }
  }
  return displayNames.get(lang);
};
/** Country name in the chosen language (browser data), falling back to the code. */
export const countryName = (code: string) => {
  const lang = getLang();
  if (lang === 'lo' && COMMON_COUNTRY_NAMES.lo[code]) return COMMON_COUNTRY_NAMES.lo[code];
  return namesFor(lang)?.of(code) ?? code;
};
/** All countries sorted by name in the chosen language. */
export const countries = () => {
  const lang = getLang();
  return COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, lang),
  );
};
