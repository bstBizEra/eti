import { laoPlaceNames } from './laoPlaceNames.js';

// Lao place names in English (ADR-074, owner decision 7 December 2026): the official Lao
// government romanisation first, for example "Louangphabang", with the common English name
// beside it, "Louangphabang (Luang Prabang)". Lao script is unchanged and shown alone in Lao.
// Display only: stored catalog references keep the catalog's own English spelling, so drafts
// and snapshots made before this change stay valid.

export type LaoPlaceName = { official: string; common?: string };
export type LaoPlaceNames = {
  catalogVersion: string;
  standard: string;
  provinces: Record<string, LaoPlaceName>;
  districts: Record<string, LaoPlaceName>;
};

/** "Official (Common)", or the official name alone when the two are the same. */
export const placeLabel = (name: LaoPlaceName) =>
  name.common ? `${name.official} (${name.common})` : name.official;

/** The English label of a catalog province or district; `fallback` when the id is unknown. */
export function placeEn(level: 'province' | 'district', id: string | number, fallback: string) {
  const name = (level === 'province' ? laoPlaceNames.provinces : laoPlaceNames.districts)[
    String(id)
  ];
  return name ? placeLabel(name) : fallback;
}

/** Same, for a stored { id, en } reference such as a destination's province or district. */
export const placeRefEn = (level: 'province' | 'district', ref: { id: string; en: string }) =>
  placeEn(level, ref.id, ref.en);

/**
 * Official romanised village names (ADR-076), loaded with the place catalog from
 * public/reference/lao-village-names.json (too many for the app bundle). PENDING: Ministry of
 * Home Affairs check.
 */
export type LaoVillageNames = {
  catalogVersion: string;
  standard: string;
  status: string;
  villages: Record<string, LaoPlaceName>;
};

/** The English label of a catalog village; `fallback` until the names load or for an unknown id. */
export function villageEn(
  names: LaoVillageNames | null | undefined,
  id: string | number,
  fallback: string,
) {
  const name = names?.villages[String(id)];
  return name ? placeLabel(name) : fallback;
}
