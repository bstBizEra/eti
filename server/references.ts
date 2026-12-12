import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  Application,
  BorderReference,
  DestinationPlace,
  FieldError,
} from '../shared/contracts.js';
import { placeEn } from '../shared/placeNames.js';
import { checkpointLabel } from '../shared/checkpointNames.js';

const referenceDir =
  process.env.NODE_ENV === 'production' || !existsSync(resolve('public/reference'))
    ? 'dist/web/reference'
    : 'public/reference';
const read = (name: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), referenceDir, name), 'utf8'));
export const places = read('lao-places.json') as {
  version: string;
  provinces: { pid: number; name_lo: string; name_en: string }[];
  districts: { did: number; pid: number; name_lo: string; name_en: string }[];
  villages: { vid: number; did: number; name_lo: string; name_en: string }[];
};
export const borders = read('border-access.json') as {
  version: string;
  checkpoints: {
    id: number;
    name_lo: string;
    name_en: string;
    crossing_type: string;
    province_en: string;
  }[];
};

function validPlace(value: DestinationPlace, requireVillage: boolean) {
  const province = places.provinces.find((row) => String(row.pid) === value.province.id);
  const district = places.districts.find((row) => String(row.did) === value.district.id);
  const districtOk =
    value.catalogVersion === places.version &&
    !!province &&
    !!district &&
    district.pid === province.pid &&
    province.name_lo === value.province.lo &&
    province.name_en === value.province.en &&
    district.name_lo === value.district.lo &&
    district.name_en === value.district.en;
  if (!value.village) return districtOk && !requireVillage;
  const chosen = value.village;
  const village = places.villages.find((row) => String(row.vid) === chosen.id);
  return (
    districtOk &&
    !!village &&
    village.did === district!.did &&
    village.name_lo === chosen.lo &&
    village.name_en === chosen.en
  );
}

function validBorder(value: BorderReference, text: string | undefined) {
  const row = borders.checkpoints.find((item) => String(item.id) === value.id);
  return (
    value.catalogVersion === borders.version &&
    !!row &&
    // The catalog spelling (drafts before D3) or the D3 display label (ADR-082).
    (text === row.name_en || text === checkpointLabel(row.id, row.name_en)) &&
    row.name_lo === value.lo &&
    row.name_en === value.en &&
    row.crossing_type === value.crossingType &&
    row.province_en === value.province
  );
}

export function referenceErrors(p: Application, tour: boolean): FieldError[] {
  const errors: FieldError[] = [];
  if (p.destinationPlace && !validPlace(p.destinationPlace, false))
    errors.push({
      path: 'destinationPlace',
      message: 'Select a current destination province and district.',
    });
  for (const [key, text] of [
    ['entryBorder', p.entryPoint],
    ['exitBorder', p.exitPoint],
  ] as const) {
    const value = p[key];
    if (value && !validBorder(value, text))
      errors.push({
        path: key,
        message: 'Select a current Border of Access reference, or enter the checkpoint manually.',
      });
  }
  if (tour) {
    p.itinerary.forEach((day, index) => {
      if (day.stayPlace && !validPlace(day.stayPlace, true))
        errors.push({
          path: `itinerary.${index}.stayPlace`,
          message:
            'Select a current province, district and village, or use manual accommodation text.',
        });
    });
  }
  return errors;
}

/** Current place-catalog version, kept on directory rows chosen from it (ADR-029). */
export const placeCatalogVersion = places.version;

/** Every province in catalog order, for the hospital finder filter. */
export const provinceOptions = () =>
  places.provinces.map((row) => ({
    id: String(row.pid),
    // Official romanisation with the common English name beside it (ADR-074).
    en: placeEn('province', row.pid, row.name_en),
    lo: row.name_lo,
  }));

/** The province and district labels when the district belongs to the province, else null. */
export function provinceDistrict(provinceId: string, districtId: string) {
  const province = places.provinces.find((row) => String(row.pid) === provinceId);
  const district = places.districts.find((row) => String(row.did) === districtId);
  if (!province || !district || district.pid !== province.pid) return null;
  return {
    province: { id: String(province.pid), en: province.name_en, lo: province.name_lo },
    district: { id: String(district.did), en: district.name_en, lo: district.name_lo },
  };
}

/**
 * Province and district catalog ids of a destination chosen from the current place catalog,
 * for the government dashboard counts (ADR-070); null for free text or a stale/odd value.
 */
export function destinationIds(value: DestinationPlace | undefined) {
  if (!value || value.catalogVersion !== places.version) return null;
  const district = places.districts.find((row) => String(row.did) === value.district.id);
  if (!district || String(district.pid) !== value.province.id) return null;
  return { provinceId: district.pid, districtId: district.did };
}

/** lao-places province id for each border-access province name (catalogs spell them apart). */
const borderProvinceIds: Record<string, number> = {
  'Vientiane capital': 1,
  'Phongsaly Province': 2,
  'Luang Namtha Province': 3,
  'Bokeo Province': 5,
  'Luang Prabang Province': 6,
  'Houaphanh Province': 7,
  'Xayabuli Province': 8,
  'Xiangkhouang Province': 9,
  'Vientiane Province': 10,
  'Borikhamxay Province': 11,
  'Khammouane Province': 12,
  'Savannakhet Province': 13,
  'Salavan Province': 14,
  'Sekong Province': 15,
  'Champasak Province': 16,
  'Attapeu Province': 17,
};

/** Border-access checkpoint id → lao-places province id, for every placeable checkpoint. */
export function checkpointProvinces() {
  const map: Record<string, number> = {};
  for (const row of borders.checkpoints) {
    const pid = borderProvinceIds[row.province_en];
    if (pid) map[String(row.id)] = pid;
  }
  return map;
}
