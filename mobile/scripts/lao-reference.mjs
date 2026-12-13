// Writes mobile/src/laoReference.json: the provinces, districts and border checkpoints the
// buy screen's pickers offer, cut from the web's public/reference catalogs. The app does not
// need the 8,000+ villages (the trip destination is chosen at district level), so it bundles
// about 20 KB instead of the full 665 KB file. The catalog versions are copied as they are, so
// the API accepts the references (server/references.ts checks catalogVersion). Run it after a
// catalog update: `node mobile/scripts/lao-reference.mjs`. A unit test fails while the two differ.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => JSON.parse(readFileSync(join(root, 'public', 'reference', file), 'utf8'));
const places = read('lao-places.json');
const borders = read('border-access.json');
const out = {
  placesVersion: places.version,
  provinces: places.provinces.map((p) => ({ id: p.pid, lo: p.name_lo, en: p.name_en })),
  districts: places.districts.map((d) => ({ id: d.did, pid: d.pid, lo: d.name_lo, en: d.name_en })),
  bordersVersion: borders.version,
  checkpoints: borders.checkpoints.map((c) => ({
    id: c.id,
    lo: c.name_lo,
    en: c.name_en,
    crossingType: c.crossing_type,
    province: c.province_en,
  })),
};
writeFileSync(join(root, 'mobile', 'src', 'laoReference.json'), JSON.stringify(out) + '\n');
