import { getLang, type Lang } from './i18n';
// ISO 3166-1 alpha-2 codes. Names come from the browser (Intl.DisplayNames), so no name list is kept here.
export const COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );
/** Shown first: Laos and its neighbours, the most common nationalities for this service. */
export const COMMON_COUNTRIES = ['LA', 'TH', 'VN', 'CN', 'KH', 'MM'];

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
/**
 * Lao names for Laos and its neighbours (UX test finding 12): a browser without Lao region
 * data would otherwise show these first, most used rows in English. DRAFT, review PENDING.
 */
const LAO_COMMON: Record<string, string> = {
  LA: 'ລາວ',
  TH: 'ໄທ',
  VN: 'ຫວຽດນາມ',
  CN: 'ຈີນ',
  KH: 'ກຳປູເຈຍ',
  MM: 'ມຽນມາ',
};
/** Country name in the chosen language (browser data), falling back to the code. */
export const countryName = (code: string) => {
  const lang = getLang();
  if (lang === 'lo' && LAO_COMMON[code]) return LAO_COMMON[code];
  return namesFor(lang)?.of(code) ?? code;
};
/** All countries sorted by name in the chosen language. */
export const countries = () => {
  const lang = getLang();
  return COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, lang),
  );
};
