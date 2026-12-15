import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Facility, FacilityDirectory } from '../shared/contracts.js';
import {
  cacheKey,
  formatDistance,
  haversineKm,
  openingHours,
  saveDirectory,
  savedDirectory,
  sortFacilities,
  telHref,
} from '../src/traveller/hospitalList.js';
import { NoMapProvider, mapProvider } from '../src/traveller/map.js';
import { setLang } from '../src/i18n.js';

const place = { id: '1', en: 'Synthetic', lo: 'ຈຳລອງ' };
const facility = (id: string, extra: Partial<Facility> = {}): Facility => ({
  id,
  nameEn: `Synthetic ${id} (sample)`,
  nameLo: `ຈຳລອງ ${id}`,
  kind: 'clinic',
  province: place,
  district: place,
  address: '',
  phone: null,
  openingHours: '',
  openingHoursLo: '',
  emergency24h: false,
  latitude: null,
  longitude: null,
  insurerNetworks: [],
  source: 'Synthetic',
  verifiedOn: null,
  active: true,
  updatedAt: '2026-12-01T00:00:00Z',
  ...extra,
});

test('haversine distance matches known great-circle values', () => {
  assert.equal(haversineKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0 }), 0);
  // One degree of latitude is about 111.2 km.
  const degree = haversineKm({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
  assert.ok(Math.abs(degree - 111.195) < 0.01, String(degree));
  // Symmetric, and Vientiane to Luang Prabang is roughly 210 km in a straight line.
  const a = { latitude: 17.966, longitude: 102.613 };
  const b = { latitude: 19.886, longitude: 102.135 };
  assert.equal(haversineKm(a, b), haversineKm(b, a));
  assert.ok(Math.abs(haversineKm(a, b) - 219) < 10, String(haversineKm(a, b)));
  // Antipodes stay finite (half the circumference).
  const half = haversineKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 180 });
  assert.ok(Math.abs(half - Math.PI * 6371.0088) < 0.01);
});

test('without a position: 24-hour emergency first, then by name in the current language', () => {
  const items = [facility('b'), facility('a'), facility('c', { emergency24h: true })];
  assert.deepEqual(
    sortFacilities(items, null, 'en').map((x) => x.facility.id),
    ['c', 'a', 'b'],
  );
  assert.ok(sortFacilities(items, null, 'en').every((x) => x.distanceKm === null));
});

test('with a position: nearest first and facilities without coordinates last', () => {
  const here = { latitude: 17.96, longitude: 102.6 };
  const items = [
    facility('far', { latitude: 19.9, longitude: 102.1 }),
    facility('unknown', { emergency24h: true }),
    facility('near', { latitude: 17.97, longitude: 102.61 }),
  ];
  const sorted = sortFacilities(items, here, 'en');
  assert.deepEqual(
    sorted.map((x) => x.facility.id),
    ['near', 'far', 'unknown'],
  );
  assert.ok(sorted[0].distanceKm! < 2);
  assert.equal(sorted[2].distanceKm, null);
});

test('distances and tel links are formatted plainly', () => {
  assert.equal(formatDistance(0.004), '10 m');
  assert.equal(formatDistance(0.846), '850 m');
  assert.equal(formatDistance(2.345), '2.3 km');
  assert.equal(formatDistance(219.4), '219 km');
  assert.equal(telHref('+856 00 (000) 0101'), 'tel:+856000000101');
});

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

test('the saved directory round-trips per province and tolerates bad storage', () => {
  const storage = new MemoryStorage() as unknown as Storage;
  const directory: FacilityDirectory = {
    catalogVersion: 'v',
    provinces: [place],
    province: '1',
    items: [facility('a')],
  };
  assert.equal(savedDirectory('1', storage), null);
  saveDirectory('1', directory, new Date('2026-12-03T08:00:00Z'), storage);
  const saved = savedDirectory('1', storage)!;
  assert.equal(saved.savedAt, '2026-12-03T08:00:00.000Z');
  assert.deepEqual(saved.directory, directory);
  assert.equal(savedDirectory('6', storage), null);
  storage.setItem(cacheKey, 'not json');
  assert.equal(savedDirectory('1', storage), null);
  // Blocked storage never throws.
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  } as unknown as Storage;
  saveDirectory('1', directory, new Date(), blocked);
  assert.equal(savedDirectory('1', blocked), null);
});

test('the map stub renders a plain note, no map, and makes no network call', (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  setLang('en');
  assert.equal(mapProvider, NoMapProvider);
  assert.equal(NoMapProvider.available, false);
  assert.equal(NoMapProvider.id, 'none');
  const html = renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      NoMapProvider.render({
        label: 'Map of facilities',
        markers: [
          { id: 'a', label: 'Synthetic', latitude: 17.9, longitude: 102.6, emergency24h: true },
        ],
        position: { latitude: 17.9, longitude: 102.6 },
      }),
    ),
  );
  assert.match(html, /Map view is not available yet/);
  assert.match(html, /aria-label="Map of facilities"/);
  assert.doesNotMatch(html, /<(img|iframe|canvas|script)\b/);
  // No URL anywhere except the inline SVG namespace.
  assert.doesNotMatch(html.replaceAll('http://www.w3.org/2000/svg', ''), /https?:\/\//);
  assert.doesNotMatch(html, /\b(src|href)=/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('ADR-086 opening hours follow the reader language; an empty line falls back to the other', () => {
  const both = facility('h', {
    openingHours: 'Daily 08:00–16:00',
    openingHoursLo: 'ທຸກມື້ 08:00–16:00',
  });
  assert.equal(openingHours(both, 'en'), 'Daily 08:00–16:00');
  assert.equal(openingHours(both, 'lo'), 'ທຸກມື້ 08:00–16:00');
  const english = facility('e', { openingHours: 'Daily 08:00–16:00' });
  assert.equal(openingHours(english, 'lo'), 'Daily 08:00–16:00');
  const lao = facility('l', { openingHoursLo: 'ທຸກມື້ 08:00–16:00' });
  assert.equal(openingHours(lao, 'en'), 'ທຸກມື້ 08:00–16:00');
  assert.equal(openingHours(facility('n'), 'lo'), '');
});
