import test from 'node:test';
import assert from 'node:assert/strict';
import { date, dateTime } from '../src/lib.js';
import { countryName } from '../src/countries.js';
import { setLang } from '../src/i18n.js';

test('one date and time format on the Vientiane clock (finding 12)', () => {
  // 04:31 UTC is 11:31 in Vientiane (UTC+7), whatever the machine's zone.
  assert.equal(dateTime('2026-12-06T04:31:23Z'), '6 Dec 2026, 11:31');
  assert.equal(dateTime(new Date('2026-12-06T18:05:00Z')), '7 Dec 2026, 01:05');
  assert.equal(date('2026-12-09'), '9 Dec 2026');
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
