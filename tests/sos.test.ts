import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSosMessage,
  clearAllMedicalIds,
  clearMedicalId,
  geoUri,
  loadMedicalId,
  medicalIdKey,
  medicalIdPrefix,
  saveMedicalId,
  smsHref,
  emptyMedicalId,
} from '../src/traveller/sosDevice.js';
import { emergencyNumbers } from '../shared/emergencyNumbers.js';

const forbidden = /help is on the way|alerted|monitored 24\/7|we have been notified/i;
const vientiane = { latitude: 17.966667, longitude: 102.6, accuracy: 24.6 };

test('SOS message with a location carries plain coordinates, accuracy and a geo: URI', () => {
  const body = buildSosMessage({ location: vientiane, reference: 'ETI-2026-0001' });
  assert.match(body, /17\.96667,102\.60000/);
  assert.match(body, /accuracy about 25 m/);
  assert.match(body, /geo:17\.96667,102\.60000;u=25/);
  assert.match(body, /Trip\/policy reference: ETI-2026-0001\./);
  assert.match(body, /eTravel does not receive or watch this message/);
  assert.doesNotMatch(body, /https?:\/\//, 'no map provider URL');
  assert.doesNotMatch(body, forbidden);
});

test('SOS message without a location says so and still has the reference', () => {
  const body = buildSosMessage({ location: null, reference: ' ETI-9 ' });
  assert.match(body, /could not share my location/);
  assert.doesNotMatch(body, /geo:/);
  assert.match(body, /reference: ETI-9\./);
  const noRef = buildSosMessage({ location: null });
  assert.doesNotMatch(noRef, /reference/);
  assert.doesNotMatch(noRef, forbidden);
});

test('an invalid location is treated as no location', () => {
  const body = buildSosMessage({ location: { latitude: NaN, longitude: 200, accuracy: 5 } });
  assert.match(body, /could not share my location/);
  assert.equal(geoUri({ latitude: 1, longitude: 2, accuracy: NaN }), 'geo:1.00000,2.00000');
});

test('Lao SOS message keeps coordinates unchanged', () => {
  const body = buildSosMessage({ location: vientiane, lang: 'lo' });
  assert.match(body, /ຂ້ອຍຕ້ອງການຄວາມຊ່ວຍເຫຼືອ/);
  assert.match(body, /17\.96667,102\.60000/);
});

test('NT9: the Lao SOS SMS writes "policy" as the app does (ກົມມະທຳ)', () => {
  const body = buildSosMessage({ location: vientiane, reference: 'ET-2026-1', lang: 'lo' });
  assert.match(body, /ເລກອ້າງອີງການເດີນທາງ\/ກົມມະທຳ: ET-2026-1\./);
  assert.doesNotMatch(body, /ກົມທຳ/);
});

test('sms: link has no recipient and encodes the whole body', () => {
  const body = buildSosMessage({ location: vientiane, reference: 'A&B #1', lang: 'lo' });
  const href = smsHref(body);
  assert.ok(href.startsWith('sms:?&body='));
  const encoded = href.slice('sms:?&body='.length);
  assert.doesNotMatch(encoded, /[\s&#?;,]/, 'reserved characters are percent-encoded');
  assert.equal(decodeURIComponent(encoded), body);
  assert.match(encoded, /%0A/, 'line breaks survive');
});

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

test('medical ID storage key is per user and versioned', () => {
  assert.equal(medicalIdKey('user-1'), 'etravel.medicalId.v1.user-1');
  assert.notEqual(medicalIdKey('user-1'), medicalIdKey('user-2'));
  assert.equal(medicalIdKey('a/b c'), medicalIdPrefix + 'a%2Fb%20c');
  assert.throws(() => medicalIdKey(''));
});

test('medical ID saves, loads, stays per user and clears', () => {
  const storage = new MemoryStorage();
  const value = { ...emptyMedicalId, bloodType: 'O+', allergies: 'Synthetic allergy' };
  assert.equal(saveMedicalId('u1', value, storage), true);
  assert.deepEqual(loadMedicalId('u1', storage), value);
  assert.equal(loadMedicalId('u2', storage), null, 'another user cannot read it');
  storage.setItem('unrelated', 'keep');
  saveMedicalId('u2', { ...emptyMedicalId, medications: 'Synthetic' }, storage);
  clearMedicalId('u1', storage);
  assert.equal(loadMedicalId('u1', storage), null);
  assert.ok(loadMedicalId('u2', storage));
  clearAllMedicalIds(storage);
  assert.equal(loadMedicalId('u2', storage), null);
  assert.equal(storage.getItem('unrelated'), 'keep', 'sign-out removes only medical IDs');
});

test('medical ID ignores unknown fields, empty values and broken JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(medicalIdKey('u'), '{not json');
  assert.equal(loadMedicalId('u', storage), null);
  storage.setItem(medicalIdKey('u'), JSON.stringify({ bloodType: 'A-', passport: 'X', extra: 1 }));
  assert.deepEqual(loadMedicalId('u', storage), { ...emptyMedicalId, bloodType: 'A-' });
  saveMedicalId('u', { ...emptyMedicalId }, storage);
  assert.equal(storage.getItem(medicalIdKey('u')), null, 'an empty medical ID is not stored');
  assert.equal(saveMedicalId('u', emptyMedicalId, null), false);
});

test('Lao emergency numbers are listed and all pending MoPS confirmation', () => {
  assert.deepEqual(
    emergencyNumbers.map((n) => [n.id, n.number]),
    [
      ['police', '1191'],
      ['fire', '1190'],
      ['ambulance', '1195'],
    ],
  );
  for (const n of emergencyNumbers) {
    assert.equal(n.status, 'unconfirmed');
    assert.equal(n.source, 'Commonly published; pending MoPS confirmation');
  }
});
