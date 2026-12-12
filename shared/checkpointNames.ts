// Border of Access checkpoint names in English (owner decision D3, Vily, 12 December 2026,
// following ADR-074 for places): the official Lao romanisation of the place, in title case,
// with the common English name beside it when it differs: "Vattai International Airport
// (Wattay)". Lao script is unchanged and shown alone in Lao.
//
// The place part is romanised from the catalog's Lao-script name with the same BGN/PCGN 1966
// system as the province and district names (scripts/lao-romanize.ts), diacritics folded;
// the facility word is the catalog's own English (International Airport, International
// Checkpoint, Friendship Bridge, Railway Station), written in title case. The Lao-Thai
// friendship bridges and the Lao-China railway keep their official English names. This also
// fixes the catalog's "BODER" typo (checkpoint 27) on every screen.
//
// Display only (ADR-082): ids, the catalog file and its version are unchanged, so every
// stored reference and snapshot stays valid. PENDING: Lao-language review of the
// romanisations, with the Ministry of Public Security's own checkpoint list if it differs.

export type CheckpointName = { official: string; common?: string };

export const checkpointNames: Record<string, CheckpointName> = {
  '4': { official: 'Vattai International Airport', common: 'Wattay' },
  '10': { official: 'Louangphabang International Airport', common: 'Luang Prabang' },
  '11': { official: 'Savannakhet International Airport' },
  '12': { official: 'Pakxe International Airport', common: 'Pakse' },
  '13': { official: 'Lao-Thai Friendship Bridge 1' },
  '14': { official: 'Lao-Thai Friendship Bridge 2' },
  '15': { official: 'Lao-Thai Friendship Bridge 3' },
  '16': { official: 'Lao-Thai Friendship Bridge 4' },
  '17': { official: 'Lao-China Railway International Checkpoint' },
  '18': { official: 'Panghok International Checkpoint' },
  '19': { official: 'Lantouy International Checkpoint', common: 'Lanetoui' },
  '20': { official: 'Boten International Checkpoint' },
  '21': { official: 'Samliamkham International Checkpoint', common: 'Golden Triangle' },
  '22': { official: 'Muangmom International Checkpoint', common: 'Meuang Mom' },
  '23': { official: 'Namsoy International Checkpoint' },
  '24': {
    official: 'Namhuang Friendship Bridge International Checkpoint',
    common: 'Nam Heuang',
  },
  '25': { official: 'Namngeun International Checkpoint' },
  '26': { official: 'Phoudou International Checkpoint' },
  '27': { official: 'Pangmon International Checkpoint' },
  '28': { official: 'Namkan International Checkpoint' },
  '29': { official: 'Namphao International Checkpoint' },
  '30': { official: 'Lao-Thai Friendship Bridge 5' },
  '31': { official: 'Naphao International Checkpoint' },
  '32': { official: 'Densavan International Checkpoint', common: 'Dansavanh' },
  '33': { official: 'Vangtao International Checkpoint' },
  '34': { official: 'Nongnokkhian International Checkpoint', common: 'Nong Nok Khiene' },
  '35': { official: 'Daktaok International Checkpoint', common: 'Dak Ta Ok' },
  '36': { official: 'Lalai International Checkpoint', common: 'La Lay' },
  '37': { official: 'Phoukua International Checkpoint', common: 'Phou Keua' },
  '38': { official: 'Banvang International Checkpoint' },
  '39': { official: 'Paktaphan International Checkpoint' },
  '40': { official: 'Pahang International Checkpoint' },
  '41': { official: 'Khamsavat Railway Station', common: 'Vientiane Station' },
};

/** "Official (Common)", or the official name alone; `fallback` for an unknown id. */
export function checkpointLabel(id: string | number, fallback: string) {
  const name = checkpointNames[String(id)];
  if (!name) return fallback;
  return name.common ? `${name.official} (${name.common})` : name.official;
}

/** A planned entry or exit as shown: the catalog checkpoint's label, else the typed text. */
export const pointLabel = (
  text: string | undefined,
  border: { id: string; en: string } | undefined,
) => (border ? checkpointLabel(border.id, border.en) : (text ?? ''));
