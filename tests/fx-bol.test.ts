import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bolDraftBody,
  largestMove,
  parseBolExchangeRates,
  parseBolNumber,
} from '../server/fxBol.js';
import {
  bolRateSource,
  defaultExchangeRates,
  exchangeRatesSchema,
  exchangeRatesStale,
  vientianeToday,
} from '../shared/settings.js';

// Bank of the Lao PDR daily rates (ADR-072): parse BOL's public page into a draft body only.
const page = readFileSync(
  new URL('./fixtures/bol-exchange-rate-2026-12-07.html', import.meta.url),
  'utf8',
);

test('BOL numbers: dot for thousands, comma for decimals', () => {
  assert.equal(parseBolNumber('22.515'), 22515);
  assert.equal(parseBolNumber('668,40'), 668.4);
  assert.equal(parseBolNumber('0,8502'), 0.8502);
  assert.equal(parseBolNumber('3.359'), 3359);
  assert.equal(parseBolNumber(' 1.234.567,5 '), 1234567.5);
  for (const bad of ['', 'n/a', '22,515.00', '-5', '0', '1..2'])
    assert.equal(parseBolNumber(bad), null, bad);
});

test('BOL page: reads the date and the USD, THB and CNY buy/sell rows', () => {
  const bol = parseBolExchangeRates(page);
  assert.equal(bol.date, '2026-12-07');
  assert.deepEqual(bol.quotes.USD, { buy: 22515, sell: 22738, mid: 22626.5 });
  assert.deepEqual(bol.quotes.THB, { buy: 668.4, sell: 678.4, mid: 673.4 });
  assert.deepEqual(bol.quotes.CNY, { buy: 3359, sell: 3384, mid: 3371.5 });
});

test('BOL page: a changed layout fails loudly instead of guessing', () => {
  assert.throws(() => parseBolExchangeRates('<html>maintenance</html>'), /Date/);
  assert.throws(
    () => parseBolExchangeRates(page.replace(/<td>USD<\/td>/, '<td>XXX</td>')),
    /no USD row/,
  );
  assert.throws(() => parseBolExchangeRates(page.replace('22.738', '21.000')), /unreadable USD/);
});

test('draft body: mid rates, BOL source, daily cadence, valid for the settings schema', () => {
  const body = bolDraftBody(parseBolExchangeRates(page));
  assert.deepEqual(body, {
    rates: { USD: 22626.5, THB: 673.4, CNY: 3371.5 },
    source: bolRateSource,
    effectiveOn: '2026-12-07',
    cadence: 'daily',
  });
  assert.deepEqual(exchangeRatesSchema.parse(body), body);
  // A currency missing from the page keeps the previous rate.
  const noCny = parseBolExchangeRates(page.replace(/<td>CNY<\/td>/, '<td>KHR</td>'));
  assert.equal(
    bolDraftBody(noCny, { ...body, rates: { ...body.rates, CNY: 3300 } }).rates.CNY,
    3300,
  );
  assert.deepEqual(largestMove({ USD: 22000, THB: null, CNY: null }, body.rates), {
    currency: 'USD',
    percent: 2.85,
  });
});

test('defaults and staleness: BOL source pre-filled, daily rates go stale after 4 days', () => {
  assert.equal(defaultExchangeRates.source, bolRateSource);
  assert.equal(defaultExchangeRates.cadence, 'daily');
  // A version saved before ADR-072 has no cadence and reads as daily.
  const legacy = exchangeRatesSchema.parse({
    rates: { USD: 22600, THB: null, CNY: null },
    source: 'BOL',
    effectiveOn: '2026-12-01',
  });
  assert.equal(legacy.cadence, 'daily');
  assert.equal(exchangeRatesStale(legacy, '2026-12-05'), false);
  assert.equal(exchangeRatesStale(legacy, '2026-12-06'), true);
  assert.equal(exchangeRatesStale({ ...legacy, cadence: 'weekly' }, '2026-12-06'), false);
  assert.equal(exchangeRatesStale({ ...legacy, cadence: 'manual' }, '2027-06-01'), false);
  assert.equal(exchangeRatesStale(defaultExchangeRates, '2030-01-01'), false);
  // Vientiane is UTC+7: 18:00 UTC on 7 December is already 8 December there.
  assert.equal(vientianeToday(new Date('2026-12-07T18:00:00Z')), '2026-12-08');
});
