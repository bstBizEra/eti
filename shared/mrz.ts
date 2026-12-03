/**
 * ICAO Doc 9303 TD3 (passport) machine-readable zone parser (ADR-025). Runs entirely on the
 * device: the two 44-character lines never leave the browser through this module.
 *
 * Line 1: P, type, issuing state (3), name (39) — surname << given names, '<' as filler.
 * Line 2: document number (9) + check, nationality (3), birth YYMMDD + check, sex,
 *         expiry YYMMDD + check, optional data (14) + check, composite check.
 */

export type MrzErrorCode =
  | 'LENGTH'
  | 'CHARACTERS'
  | 'NOT_PASSPORT'
  | 'NAME'
  | 'DOCUMENT_CHECK'
  | 'BIRTH_DATE'
  | 'BIRTH_CHECK'
  | 'EXPIRY_DATE'
  | 'EXPIRY_CHECK'
  | 'OPTIONAL_CHECK'
  | 'COMPOSITE_CHECK';

export type MrzPassport = {
  documentType: string;
  issuingState: string;
  surname: string;
  givenNames: string;
  /** Given names then surname, in title case, for a "Full name" field. */
  name: string;
  documentNumber: string;
  /** Nationality as printed (ICAO 3-letter code, filler removed). */
  nationalityCode: string;
  /** The app's ISO 3166-1 alpha-2 code, or null when there is none (ask the user). */
  nationality: string | null;
  birthDate: string;
  expiryDate: string;
  sex: 'F' | 'M' | 'X';
  expired: boolean;
};
export type MrzResult = { ok: true; passport: MrzPassport } | { ok: false; errors: MrzErrorCode[] };

// ISO 3166-1 alpha-2 → alpha-3, in alpha-2 order (matches src/countries.ts).
const ISO =
  'AD AND AE ARE AF AFG AG ATG AI AIA AL ALB AM ARM AO AGO AQ ATA AR ARG AS ASM AT AUT AU AUS AW ABW AX ALA AZ AZE BA BIH BB BRB BD BGD BE BEL BF BFA BG BGR BH BHR BI BDI BJ BEN BL BLM BM BMU BN BRN BO BOL BQ BES BR BRA BS BHS BT BTN BV BVT BW BWA BY BLR BZ BLZ CA CAN CC CCK CD COD CF CAF CG COG CH CHE CI CIV CK COK CL CHL CM CMR CN CHN CO COL CR CRI CU CUB CV CPV CW CUW CX CXR CY CYP CZ CZE DE DEU DJ DJI DK DNK DM DMA DO DOM DZ DZA EC ECU EE EST EG EGY EH ESH ER ERI ES ESP ET ETH FI FIN FJ FJI FK FLK FM FSM FO FRO FR FRA GA GAB GB GBR GD GRD GE GEO GF GUF GG GGY GH GHA GI GIB GL GRL GM GMB GN GIN GP GLP GQ GNQ GR GRC GS SGS GT GTM GU GUM GW GNB GY GUY HK HKG HM HMD HN HND HR HRV HT HTI HU HUN ID IDN IE IRL IL ISR IM IMN IN IND IO IOT IQ IRQ IR IRN IS ISL IT ITA JE JEY JM JAM JO JOR JP JPN KE KEN KG KGZ KH KHM KI KIR KM COM KN KNA KP PRK KR KOR KW KWT KY CYM KZ KAZ LA LAO LB LBN LC LCA LI LIE LK LKA LR LBR LS LSO LT LTU LU LUX LV LVA LY LBY MA MAR MC MCO MD MDA ME MNE MF MAF MG MDG MH MHL MK MKD ML MLI MM MMR MN MNG MO MAC MP MNP MQ MTQ MR MRT MS MSR MT MLT MU MUS MV MDV MW MWI MX MEX MY MYS MZ MOZ NA NAM NC NCL NE NER NF NFK NG NGA NI NIC NL NLD NO NOR NP NPL NR NRU NU NIU NZ NZL OM OMN PA PAN PE PER PF PYF PG PNG PH PHL PK PAK PL POL PM SPM PN PCN PR PRI PS PSE PT PRT PW PLW PY PRY QA QAT RE REU RO ROU RS SRB RU RUS RW RWA SA SAU SB SLB SC SYC SD SDN SE SWE SG SGP SH SHN SI SVN SJ SJM SK SVK SL SLE SM SMR SN SEN SO SOM SR SUR SS SSD ST STP SV SLV SX SXM SY SYR SZ SWZ TC TCA TD TCD TF ATF TG TGO TH THA TJ TJK TK TKL TL TLS TM TKM TN TUN TO TON TR TUR TT TTO TV TUV TW TWN TZ TZA UA UKR UG UGA UM UMI US USA UY URY UZ UZB VA VAT VC VCT VE VEN VG VGB VI VIR VN VNM VU VUT WF WLF WS WSM YE YEM YT MYT ZA ZAF ZM ZMB ZW ZWE'.split(
    ' ',
  );
export const alpha3ToAlpha2: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (let i = 0; i < ISO.length; i += 2) map.set(ISO[i + 1], ISO[i]);
  // ICAO 9303 codes that differ from ISO 3166: Germany prints 'D'; British national variants.
  map.set('D', 'DE');
  for (const code of ['GBD', 'GBN', 'GBO', 'GBP', 'GBS']) map.set(code, 'GB');
  return map;
})();

const charValue = (c: string) =>
  c === '<' ? 0 : c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55;
/** ICAO 9303 check digit: weights 7, 3, 1 repeating, sum modulo 10. */
export function checkDigit(field: string) {
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += charValue(field[i]) * [7, 3, 1][i % 3];
  return String(sum % 10);
}
const checks = (field: string, digit: string) => checkDigit(field) === digit;

const unfill = (value: string) => value.replace(/</g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (value: string) =>
  value
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());

/** YYMMDD → YYYY-MM-DD, or null when it is not a real calendar date. */
function mrzDate(value: string, century: number) {
  if (!/^\d{6}$/.test(value)) return null;
  const iso = `${century + Number(value.slice(0, 2))}-${value.slice(2, 4)}-${value.slice(4, 6)}`;
  const parsed = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

/**
 * Accepts the two lines as one string (newline between them, or 88 characters) or as two
 * strings. Spaces are ignored and letters are upper-cased, since people type what they see.
 */
export function normaliseMrz(input: string | [string, string]): [string, string] | null {
  const parts = (Array.isArray(input) ? input : input.split(/\r?\n/))
    .map((line) => line.replace(/\s/g, '').toUpperCase())
    .filter(Boolean);
  if (parts.length === 1 && parts[0].length === 88)
    return [parts[0].slice(0, 44), parts[0].slice(44)];
  return parts.length === 2 ? [parts[0], parts[1]] : null;
}

export function parseMrz(input: string | [string, string], today = new Date()): MrzResult {
  const lines = normaliseMrz(input);
  if (!lines || lines[0].length !== 44 || lines[1].length !== 44)
    return { ok: false, errors: ['LENGTH'] };
  const [l1, l2] = lines;
  if (!/^[A-Z0-9<]{44}$/.test(l1) || !/^[A-Z0-9<]{44}$/.test(l2))
    return { ok: false, errors: ['CHARACTERS'] };
  if (l1[0] !== 'P') return { ok: false, errors: ['NOT_PASSPORT'] };
  const errors: MrzErrorCode[] = [];

  const nameField = l1.slice(5);
  const split = nameField.indexOf('<<');
  const surname = unfill(split < 0 ? nameField : nameField.slice(0, split));
  const givenNames = split < 0 ? '' : unfill(nameField.slice(split + 2));
  if (!surname || /\d/.test(nameField)) errors.push('NAME');

  const documentField = l2.slice(0, 9),
    nationalityCode = l2.slice(10, 13).replace(/</g, ''),
    birthField = l2.slice(13, 19),
    expiryField = l2.slice(21, 27),
    optionalField = l2.slice(28, 42);
  if (!checks(documentField, l2[9])) errors.push('DOCUMENT_CHECK');

  const yy = today.getUTCFullYear() % 100;
  const birthDate = mrzDate(birthField, Number(birthField.slice(0, 2)) > yy ? 1900 : 2000);
  if (!birthDate || birthDate > today.toISOString().slice(0, 10)) errors.push('BIRTH_DATE');
  if (!checks(birthField, l2[19])) errors.push('BIRTH_CHECK');
  // Passports run at most ten years, so an expiry year is always in this century here.
  const expiryDate = mrzDate(expiryField, 2000);
  if (!expiryDate) errors.push('EXPIRY_DATE');
  if (!checks(expiryField, l2[27])) errors.push('EXPIRY_CHECK');
  // An all-filler optional field may carry '<' or '0' as its check digit.
  const optionalOk =
    checks(optionalField, l2[42]) || (/^<{14}$/.test(optionalField) && l2[42] === '<');
  if (!optionalOk) errors.push('OPTIONAL_CHECK');
  const composite = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43);
  if (!checks(composite, l2[43])) errors.push('COMPOSITE_CHECK');
  const sex = l2[20] === '<' ? 'X' : l2[20];
  if (!['F', 'M', 'X'].includes(sex)) errors.push('CHARACTERS');
  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    passport: {
      documentType: unfill(l1.slice(0, 2)),
      issuingState: l1.slice(2, 5).replace(/</g, ''),
      surname,
      givenNames,
      name: titleCase([givenNames, surname].filter(Boolean).join(' ')),
      documentNumber: documentField.replace(/</g, ''),
      nationalityCode,
      nationality: alpha3ToAlpha2.get(nationalityCode) ?? null,
      birthDate: birthDate!,
      expiryDate: expiryDate!,
      sex: sex as MrzPassport['sex'],
      expired: expiryDate! < today.toISOString().slice(0, 10),
    },
  };
}
