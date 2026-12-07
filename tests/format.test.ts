import test from 'node:test';
import assert from 'node:assert/strict';
import { date, dateTime } from '../src/lib.js';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { countryName } from '../src/countries.js';
import { setLang } from '../src/i18n.js';

test('one date and time format on the Vientiane clock (finding 12)', () => {
  // 04:31 UTC is 11:31 in Vientiane (UTC+7), whatever the machine's zone.
  assert.equal(dateTime('2026-12-06T04:31:23Z'), '6 Dec 2026, 11:31');
  assert.equal(dateTime(new Date('2026-12-06T18:05:00Z')), '7 Dec 2026, 01:05');
  assert.equal(date('2026-12-09'), '9 Dec 2026');
});

test('every screen clock shows Vientiane time, not the browser zone (retest 7 Dec)', () => {
  // A time-of-day written with toLocaleString/toLocaleTimeString must pin the zone, so an
  // insurer or officer whose browser runs in another zone reads the same time as the case.
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk('src');
  const unpinned: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/toLocale(?:Time)?String\([^)]*\{[^}]*hour:[^}]*\}/g))
      if (!/timeZone:/.test(match[0]))
        unpinned.push(`${file}:${text.slice(0, match.index).split('\n').length}`);
  }
  assert.deepEqual(unpinned, []);
});

test('Laos and its neighbours have Lao names in Lao mode', () => {
  setLang('lo');
  try {
    assert.equal(countryName('LA'), 'ລາວ');
    assert.equal(countryName('TH'), 'ໄທ');
  } finally {
    setLang('en');
  }
  assert.equal(countryName('LA'), 'Laos');
});
