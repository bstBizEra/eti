// Trip destination and planned entry for the buy screen (data-input review H2): the same
// province → district choice and Border of Access checkpoint the web offers
// (src/references.tsx PlacePicker level="district", BorderPicker), from a trimmed copy of the
// web's catalogs (laoReference.json, written by mobile/scripts/lao-reference.mjs). The stored
// references keep the catalog's own spelling and version, so the API accepts them; labels
// show the official romanisation with the common name beside it (ADR-074). Pure, unit tested.
// laoPlaceNames, not placeNames: placeNames imports it with a '.js' suffix (the API's ESM
// convention), which Metro and Jest here do not map back to the .ts file.
import { laoPlaceNames } from '../../shared/laoPlaceNames';
import { checkpointLabel } from '../../shared/checkpointNames';
import { COMMON_COUNTRIES, COMMON_COUNTRY_NAMES, COUNTRY_CODES } from '../../shared/countries';
import reference from './laoReference.json';
import type { Lang } from './i18n';

/** shared/placeNames.ts placeEn: "Official (Common)", or the official name alone. */
function placeEn(level: 'province' | 'district', id: string | number, fallback: string) {
  const name = (level === 'province' ? laoPlaceNames.provinces : laoPlaceNames.districts)[
    String(id)
  ];
  return !name ? fallback : name.common ? `${name.official} (${name.common})` : name.official;
}

export type Label = { id: string; lo: string; en: string };
/** Matches shared/contracts.ts destinationPlaceReference (district level, no village). */
export type DestinationPlace = { catalogVersion: string; province: Label; district: Label };
/** Matches shared/contracts.ts borderReference. */
export type EntryBorder = Label & {
  catalogVersion: string;
  crossingType: string;
  province: string;
};
export type Option = { value: string; label: string; detail?: string };

export const laoReference = reference as {
  placesVersion: string;
  provinces: { id: number; lo: string; en: string }[];
  districts: { id: number; pid: number; lo: string; en: string }[];
  bordersVersion: string;
  checkpoints: { id: number; lo: string; en: string; crossingType: string; province: string }[];
};

const byLabel = (lang: Lang) => (a: Option, b: Option) => a.label.localeCompare(b.label, lang);

export const provinceOptions = (lang: Lang): Option[] =>
  laoReference.provinces
    .map((p) => ({
      value: String(p.id),
      label: lang === 'lo' ? p.lo : placeEn('province', p.id, p.en),
    }))
    .sort(byLabel(lang));

export const districtOptions = (provinceId: string, lang: Lang): Option[] =>
  laoReference.districts
    .filter((d) => String(d.pid) === provinceId)
    .map((d) => ({
      value: String(d.id),
      label: lang === 'lo' ? d.lo : placeEn('district', d.id, d.en),
    }))
    .sort(byLabel(lang));

/** The stored reference for a district, or undefined when the pair is not in the catalog. */
export function destinationPlace(
  provinceId: string,
  districtId: string,
): DestinationPlace | undefined {
  const p = laoReference.provinces.find((row) => String(row.id) === provinceId);
  const d = laoReference.districts.find(
    (row) => String(row.id) === districtId && String(row.pid) === provinceId,
  );
  if (!p || !d) return undefined;
  return {
    catalogVersion: laoReference.placesVersion,
    province: { id: String(p.id), lo: p.lo, en: p.en },
    district: { id: String(d.id), lo: d.lo, en: d.en },
  };
}

/** The destination text the web stores beside the reference: "District, Province" in English. */
export const destinationText = (place: DestinationPlace) =>
  `${placeEn('district', place.district.id, place.district.en)}, ${placeEn('province', place.province.id, place.province.en)}`;

/** A destination as the reader sees it, in their language. */
export const destinationLabel = (place: DestinationPlace, lang: Lang) =>
  lang === 'lo' ? `${place.district.lo}, ${place.province.lo}` : destinationText(place);

export const checkpointOptions = (lang: Lang): Option[] =>
  laoReference.checkpoints.map((c) => ({
    value: String(c.id),
    label: lang === 'lo' ? c.lo : checkpointLabel(c.id, c.en),
    detail: c.province,
  }));

export function entryBorder(id: string): EntryBorder | undefined {
  const c = laoReference.checkpoints.find((row) => String(row.id) === id);
  if (!c) return undefined;
  return {
    catalogVersion: laoReference.bordersVersion,
    id: String(c.id),
    lo: c.lo,
    en: c.en,
    crossingType: c.crossingType,
    province: c.province,
  };
}

/** The planned entry text the web stores beside the checkpoint reference. */
export const entryText = (border: EntryBorder) => checkpointLabel(border.id, border.en);

let regionNames: Map<Lang, Intl.DisplayNames | null> | undefined;
/** A country's name: the six neighbours always, others where the engine has region names. */
export function countryName(code: string, lang: Lang): string {
  const own = COMMON_COUNTRY_NAMES[lang][code];
  if (own) return own;
  regionNames ??= new Map();
  if (!regionNames.has(lang)) {
    try {
      regionNames.set(lang, new Intl.DisplayNames([lang, 'en'], { type: 'region' }));
    } catch {
      regionNames.set(lang, null); // Hermes builds without Intl.DisplayNames.
    }
  }
  try {
    return regionNames.get(lang)?.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Nationalities: the Settings list first (ADR-102, L7; Laos and its neighbours until one is
 * approved), then every other country by name.
 */
export function countryOptions(lang: Lang, top: readonly string[] = COMMON_COUNTRIES): Option[] {
  const option = (code: string) => {
    const name = countryName(code, lang);
    return { value: code, label: name === code ? code : `${name} (${code})` };
  };
  const first = top.filter((c) => COUNTRY_CODES.includes(c));
  const rest = COUNTRY_CODES.filter((c) => !first.includes(c)).map(option);
  return [...first.map(option), ...rest.sort(byLabel(lang))];
}
