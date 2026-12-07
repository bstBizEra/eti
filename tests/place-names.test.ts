import test from 'node:test';
import assert from 'node:assert/strict';
import { foldDiacritics, romanizeLao } from '../scripts/lao-romanize.js';
import { readFileSync } from 'node:fs';
import { placeNames, villageNames, villageNamesFile } from '../scripts/place-names.js';
import { laoPlaceNames } from '../shared/laoPlaceNames.js';
import { placeEn, placeLabel, placeRefEn, villageEn } from '../shared/placeNames.js';
import { places } from '../server/references.js';

// Lao place names in English (ADR-074): official romanisation with the common name beside it.

// ISO 3166-2:LA subdivision names (the romanised names Lao PDR registered), by catalog pid.
const iso: Record<number, string> = {
  2: 'Phôngsali',
  3: 'Louang Namtha',
  4: 'Oudômxai',
  5: 'Bokèo',
  6: 'Louangphabang',
  7: 'Houaphan',
  8: 'Xaignabouli',
  9: 'Xiangkhouang',
  10: 'Viangchan',
  11: 'Bolikhamxai',
  12: 'Khammouan',
  13: 'Savannakhét',
  14: 'Salavan',
  15: 'Xékong',
  16: 'Champasak',
  17: 'Attapu',
  18: 'Xaisômboun',
};

test('the romaniser gives the ISO 3166-2:LA name of every province from its Lao script', () => {
  for (const p of places.provinces.filter((row) => iso[row.pid]))
    assert.equal(
      romanizeLao(p.name_lo),
      iso[p.pid].replace(/ (\p{L})/gu, (_, c: string) => c.toLowerCase()),
      p.name_lo,
    );
  // Districts follow the same rules (spot checks against the BGN/PCGN forms).
  for (const [lao, roman] of [
    ['ປາກເຊ', 'Pakxé'],
    ['ທ່າແຂກ', 'Thakhèk'],
    ['ວັງວຽງ', 'Vangviang'],
    ['ຫ້ວຍຊາຍ', 'Houayxai'],
    ['ຊຳເໜືອ', 'Xamnua'],
    ['ສະຫວັນນະເຂດ', 'Savannakhét'],
    ['ໄກສອນ ພົມວິຫານ', 'Kaison Phômvihan'],
    ['ປາກອູ', 'Pakou'],
  ])
    assert.equal(romanizeLao(lao), roman, lao);
  assert.equal(foldDiacritics('Xékong Bokèo Oudômxai'), 'Xekong Bokeo Oudomxai');
});

test('the generated names match the generator and cover the whole catalog', () => {
  assert.deepEqual(laoPlaceNames, placeNames());
  assert.equal(laoPlaceNames.catalogVersion, places.version);
  for (const p of places.provinces) assert.ok(laoPlaceNames.provinces[p.pid], `province ${p.pid}`);
  for (const d of places.districts) assert.ok(laoPlaceNames.districts[d.did], `district ${d.did}`);
  // Plain letters only, so names stay searchable and print on every ePolicy font.
  for (const name of [
    ...Object.values(laoPlaceNames.provinces),
    ...Object.values(laoPlaceNames.districts),
  ])
    assert.match(name.official, /^[A-Za-z][A-Za-z ]*$/, name.official);
});

test('labels put the official name first and the common English name beside it', () => {
  assert.equal(placeEn('province', 6, 'x'), 'Louangphabang (Luang Prabang)');
  assert.equal(placeEn('province', '1', 'x'), 'Nakhonlouang Viangchan (Vientiane Capital)');
  assert.equal(placeEn('province', 13, 'x'), 'Savannakhet');
  assert.equal(placeEn('district', 601, 'x'), 'Louangphabang (Luang Prabang)');
  assert.equal(placeEn('district', 1005, 'x'), 'Vangviang (Vang Vieng)');
  assert.equal(placeEn('district', 1601, 'x'), 'Pakxe (Pakse)');
  // A district without a curated name shows the catalog spelling beside the official one.
  assert.equal(placeEn('district', 101, 'x'), 'Chanthabouli (Chanthabuly)');
  assert.equal(placeLabel({ official: 'Bokeo' }), 'Bokeo');
  // Unknown ids and stored references fall back to what was stored.
  assert.equal(placeEn('district', 99999, 'Typed place'), 'Typed place');
  assert.equal(
    placeRefEn('province', { id: '6', en: 'Louang Phabang' }),
    'Louangphabang (Luang Prabang)',
  );
});

test('villages follow the same rule, pending the Ministry of Home Affairs check (ADR-076)', () => {
  const file = JSON.parse(readFileSync(villageNamesFile, 'utf8'));
  assert.deepEqual(file, villageNames(), 'run npm run places:names');
  assert.equal(file.catalogVersion, places.version);
  assert.equal(file.status, 'pending_moha_review');
  for (const v of places.villages) assert.ok(file.villages[v.vid], `village ${v.vid}`);
  for (const name of Object.values(file.villages) as { official: string }[])
    assert.match(name.official, /^[A-Za-z0-9][A-Za-z0-9 (),./+-]*$/, name.official);
  // Numbers, letters and brackets survive; ບ. is Ban; doubled vowel signs are typing slips.
  for (const [lao, roman] of [
    ['ຫຼັກ 40', 'Lak 40'],
    ['ໂພນງາມ1', 'Phonngam 1'],
    ['ຫຼັກ໔໐', 'Lak 40'],
    ['ພຽງໂຮມ A', 'Phianghom A'],
    ['ນ້ຳປຸ້ງ(ບ. ຫລັກ 13)', 'Nampoung (Ban Lak 13)'],
    ['ປ່ອງສີໃໝ່( ກໍ່)', 'Pongsimai (Ko)'],
    ['ສົົມປານໃໝ່', 'Sompanmai'],
  ])
    assert.equal(foldDiacritics(romanizeLao(lao)), roman, lao);
  // The catalog's English spelling, where there is one, goes beside the official name; most
  // villages have none and show the official name alone.
  assert.equal(villageEn(file, 10101, 'x'), 'Nongping');
  assert.equal(villageEn(file, 10102, 'x'), 'Bonangoua (Bornangoua)');
  assert.equal(villageEn(file, 1604017, ''), 'Lak 40');
  assert.equal(villageEn(null, 10102, 'Bornangoua'), 'Bornangoua');
  assert.equal(villageEn(file, 'nope', 'Typed'), 'Typed');
});
