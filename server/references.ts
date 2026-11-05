import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  Application,
  BorderReference,
  FieldError,
  PlaceReference,
} from '../shared/contracts.js';

const referenceDir =
  process.env.NODE_ENV === 'production' || !existsSync(resolve('public/reference'))
    ? 'dist/web/reference'
    : 'public/reference';
const read = (name: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), referenceDir, name), 'utf8'));
const places = read('lao-places.json') as {
  version: string;
  provinces: { pid: number; name_lo: string; name_en: string }[];
  districts: { did: number; pid: number; name_lo: string; name_en: string }[];
  villages: { vid: number; did: number; name_lo: string; name_en: string }[];
};
const borders = read('border-access.json') as {
  version: string;
  checkpoints: {
    id: number;
    name_lo: string;
    name_en: string;
    crossing_type: string;
    province_en: string;
  }[];
};

function validPlace(value: PlaceReference) {
  const province = places.provinces.find((row) => String(row.pid) === value.province.id);
  const district = places.districts.find((row) => String(row.did) === value.district.id);
  const village = places.villages.find((row) => String(row.vid) === value.village.id);
  return (
    value.catalogVersion === places.version &&
    !!province &&
    !!district &&
    !!village &&
    district.pid === province.pid &&
    village.did === district.did &&
    province.name_lo === value.province.lo &&
    province.name_en === value.province.en &&
    district.name_lo === value.district.lo &&
    district.name_en === value.district.en &&
    village.name_lo === value.village.lo &&
    village.name_en === value.village.en
  );
}

function validBorder(value: BorderReference, text: string | undefined) {
  const row = borders.checkpoints.find((item) => String(item.id) === value.id);
  return (
    value.catalogVersion === borders.version &&
    !!row &&
    text === row.name_en &&
    row.name_lo === value.lo &&
    row.name_en === value.en &&
    row.crossing_type === value.crossingType &&
    row.province_en === value.province
  );
}

export function referenceErrors(p: Application, tour: boolean): FieldError[] {
  const errors: FieldError[] = [];
  if (p.destinationPlace && !validPlace(p.destinationPlace))
    errors.push({
      path: 'destinationPlace',
      message: 'Select a current province, district and village, or use manual destination text.',
    });
  if (p.travelPlaces) {
    const seen = new Set<string>();
    for (const [index, place] of p.travelPlaces.entries()) {
      if (!validPlace(place))
        errors.push({
          path: `travelPlaces.${index}`,
          message: 'Select a current travel place reference.',
        });
      if (seen.has(place.village.id))
        errors.push({ path: 'travelPlaces', message: 'Choose each travel place once.' });
      seen.add(place.village.id);
    }
  }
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
      if (day.stayPlace && !validPlace(day.stayPlace))
        errors.push({
          path: `itinerary.${index}.stayPlace`,
          message:
            'Select a current province, district and village, or use manual accommodation text.',
        });
    });
  }
  return errors;
}
