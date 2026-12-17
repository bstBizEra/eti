import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rateLimitKey } from '../server/rateLimit.js';
import { eligibleProducts, priceFor } from '../shared/products.js';
import { insuranceStage } from '../shared/insuranceStage.js';
import {
  validateSubmission,
  validateInsuranceSubmission,
  validateLegacyGroupSubmission,
  insuredHash,
  encrypt,
  decrypt,
  parseManifest,
  encodeCursor,
  decodeCursor,
} from '../server/domain.js';
import { referenceErrors } from '../server/references.js';
import { defaultProductsSetting, productFromSetting } from '../shared/settings.js';

test('QA-05/06 multilingual CSV previews duplicates and invalid rows', () => {
  const result = parseManifest(
    'name,nationality,birthDate,documentNumber\n"ທ້າວ ສົມ, ດີ",LA,1990-01-01,TEST-A\nAnother,LA,1990-01-01,TEST-A\n',
  );
  assert.equal(result.rows[0].name, 'ທ້າວ ສົມ, ດີ');
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.sourceRows, [2]);
  assert.ok(result.errors.some((e) => e.message.includes('Duplicate')));
});
test('manifest preview rejects duplicate and unknown column headers', () => {
  for (const header of [
    'name,nationality,birthDate,documentNumber,documentNumber',
    'name,nationality,birthDate,passport',
  ]) {
    const result = parseManifest(`${header}\nSynthetic A,LA,1990-01-01,TEST-A\n`);
    assert.equal(result.rows.length, 0);
    assert.equal(result.errors[0].path, 'file');
    assert.match(result.errors[0].message, /supplied template/);
  }
  const reordered = parseManifest(
    '\uFEFFdocumentNumber,name,birthDate,nationality\nTEST-A,Synthetic A,1990-01-01,LA\n',
  );
  assert.equal(reordered.errors.length, 0);
  assert.equal(reordered.rows[0].documentNumber, 'TEST-A');
});
test('manifest errors identify each field without echoing invalid identity values', () => {
  const result = parseManifest(
    'name,nationality,birthDate,documentNumber\nSynthetic Valid,LA,1990-01-01,TEST-VALID\nX,11,not-a-date,TEST-PRIVATE-99\n',
  );
  assert.equal(result.rows.length, 1);
  assert.deepEqual(
    result.errors.map((error) => error.path),
    ['row 3.name', 'row 3.nationality', 'row 3.birthDate'],
  );
  assert.ok(!JSON.stringify(result.errors).includes('TEST-PRIVATE-99'));
});
test('manifest errors use original CSV lines after blanks and quoted multiline cells', () => {
  for (const [lineBreak, quotedBreak] of [
    ['\n', '\n'],
    ['\r\n', '\r\n'],
    ['\r', '\r'],
    ['\n', '\r\n'],
  ]) {
    const result = parseManifest(
      [
        '\uFEFFname,nationality,birthDate,documentNumber',
        '',
        `"Bad${quotedBreak}Name",11,1990-01-01,TEST-PRIVATE`,
        'Synthetic Valid,LA,1990-01-01,TEST-VALID',
        '',
        'Synthetic Duplicate,LA,1990-01-01,TEST-VALID',
      ].join(lineBreak),
    );
    assert.equal(result.rows.length, 1);
    assert.deepEqual(result.sourceRows, [5]);
    assert.deepEqual(
      result.errors.map((error) => error.path),
      ['row 3.nationality', 'row 7.documentNumber'],
    );
    assert.ok(!JSON.stringify(result.errors).includes('TEST-PRIVATE'));
  }
});
test('QA-10 canonical insured set is order independent but changes on material edit', () => {
  const a = {
    name: 'Synthetic A',
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: 'TEST-A',
  };
  const b = { ...a, name: 'Synthetic B', documentNumber: 'TEST-B' };
  assert.equal(insuredHash([a, b]), insuredHash([b, a]));
  assert.notEqual(insuredHash([a]), insuredHash([{ ...a, name: 'Changed' }]));
});
test('QA-08/09 group submission rejects missing licences, capacity and itinerary days', () => {
  const errors = validateSubmission({
    kind: 'group',
    startDate: '2026-11-01',
    endDate: '2026-11-02',
    destination: 'Laos',
    travellers: [],
    itinerary: [],
  });
  assert.ok(errors.some((e) => e.path === 'travellers'));
  assert.ok(errors.some((e) => e.path === 'companyLicence'));
  assert.ok(errors.some((e) => e.path === 'itinerary'));
  const insurance = validateInsuranceSubmission({
    kind: 'group',
    startDate: '2026-11-01',
    endDate: '2026-11-02',
    destination: 'Laos',
    travellers: [
      {
        name: 'Synthetic Person',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-01',
      },
    ],
    itinerary: [],
  });
  assert.deepEqual(insurance, []);
  const legacy = {
    kind: 'group',
    startDate: '2026-11-01',
    endDate: '2026-11-01',
    destination: 'Laos',
    travellers: [
      {
        name: 'Synthetic Person',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-01',
      },
    ],
    companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
    guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
    vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 2 },
    itinerary: [
      { date: '2026-11-01', route: 'Route', meals: 'Lunch', stay: 'Hotel', shopping: 'None' },
    ],
  };
  assert.deepEqual(validateLegacyGroupSubmission(legacy), []);
  assert.deepEqual(
    validateSubmission(legacy).map((e) => e.path),
    ['entryPoint', 'exitPoint'],
  );
});
test('TeleTour vehicle assignments cover stable members once within each capacity', () => {
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const third = '33333333-3333-4333-8333-333333333333';
  const trip = {
    kind: 'group',
    startDate: '2026-11-01',
    endDate: '2026-11-01',
    destination: 'Laos',
    entryPoint: 'Entry',
    exitPoint: 'Exit',
    travellers: [first, second].map((membershipId, i) => ({
      name: `Synthetic ${i}`,
      nationality: 'LA',
      birthDate: '1990-01-01',
      documentNumber: `TEST-${i}`,
      membershipId,
    })),
    companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
    guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
    itinerary: [
      { date: '2026-11-01', route: 'Route', meals: 'Lunch', stay: 'Hotel', shopping: 'None' },
    ],
    vehicles: [
      { number: 'TEST-CAR-A', expiresOn: '2027-01-01', capacity: 1, travellerIds: [first] },
      { number: 'TEST-CAR-B', expiresOn: '2027-01-01', capacity: 1, travellerIds: [second] },
    ],
  };
  assert.deepEqual(validateSubmission(trip), []);
  // M4 / ADR-100: meals and shopping may be blank unless Settings asks for them every day.
  const lightDay = { ...trip, itinerary: [{ ...trip.itinerary[0], meals: '', shopping: '' }] };
  assert.deepEqual(validateSubmission(lightDay), []);
  assert.ok(
    validateSubmission(lightDay, { requireMeals: true, requireShopping: false }).some(
      (error) => error.path === 'itinerary',
    ),
  );
  assert.ok(
    validateSubmission(lightDay, { requireMeals: false, requireShopping: true }).some(
      (error) => error.path === 'itinerary',
    ),
  );
  assert.ok(
    validateSubmission({ ...trip, itinerary: [{ ...trip.itinerary[0], route: '' }] }).some(
      (error) => error.path === 'itinerary',
    ),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      vehicles: [trip.vehicles[0], { ...trip.vehicles[1], number: ' test-car-a ' }],
    }).some((error) => error.path === 'vehicles.1.number'),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      vehicles: [{ ...trip.vehicles[0], travellerIds: [first, second] }],
    }).some((error) => error.path === 'vehicles.0.capacity'),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      vehicles: [trip.vehicles[0], { ...trip.vehicles[1], travellerIds: [first] }],
    }).some((error) => error.path === 'vehicles.1.travellerIds'),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      vehicles: [{ ...trip.vehicles[0], travellerIds: [first] }],
    }).some((error) => error.path === 'vehicles'),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      vehicles: [trip.vehicles[0], { ...trip.vehicles[1], travellerIds: [third] }],
    }).some((error) => error.path === 'vehicles.1.travellerIds'),
  );
  assert.ok(
    validateSubmission({
      ...trip,
      travellers: trip.travellers.map(({ membershipId, ...row }) => row),
    }).some((error) => error.path === 'travellers'),
  );
});

test('QA-25 encryption is bound to tenant and resource', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const sealed = encrypt({ name: 'Synthetic' }, 'tenant-a:case-a', key);
  assert.deepEqual(decrypt(sealed, 'tenant-a:case-a', key), { name: 'Synthetic' });
  assert.throws(() => decrypt(sealed, 'tenant-b:case-a', key));
  assert.ok(!sealed.includes('Synthetic'));
});
test('S10 (ADR-097): new sealed values carry v1 and a sub-key; old unprefixed values still open', () => {
  const key = Buffer.alloc(32, 9).toString('base64');
  const sealed = encrypt({ name: 'Synthetic' }, 'tenant-a:case-a', key);
  assert.match(sealed, /^v1:[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(decrypt(sealed, 'tenant-a:case-a', key), { name: 'Synthetic' });
  // v1 is not sealed with the data key itself: opening it as an old value fails.
  assert.throws(() => decrypt(sealed.slice(3), 'tenant-a:case-a', key));
  // A value written before ADR-097: AES-256-GCM with the data key, no prefix.
  const iv = Buffer.alloc(12, 1);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  cipher.setAAD(Buffer.from('tenant-a:case-a'));
  const body = Buffer.concat([
    cipher.update(JSON.stringify({ legacy: true }), 'utf8'),
    cipher.final(),
  ]);
  const legacy = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  assert.deepEqual(decrypt(legacy, 'tenant-a:case-a', key), { legacy: true });
  assert.throws(() => decrypt(legacy, 'tenant-b:case-a', key));
  // An unknown version is refused, never guessed.
  assert.throws(() => decrypt('v2:' + sealed.slice(3), 'tenant-a:case-a', key), /version/);
  // The rate-limit HMAC key is an HKDF sub-key, not the data key.
  const limitKey = rateLimitKey(key);
  assert.equal(limitKey.length, 32);
  assert.notDeepEqual(limitKey, Buffer.from(key, 'base64'));
  assert.deepEqual(rateLimitKey(key), limitKey);
});
test('Lao place and Border of Access references keep exact catalog hierarchy and labels', () => {
  const places = JSON.parse(readFileSync('public/reference/lao-places.json', 'utf8'));
  const borders = JSON.parse(readFileSync('public/reference/border-access.json', 'utf8'));
  const province = places.provinces[0];
  const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
  const otherDistrict = places.districts.find((row: { pid: number }) => row.pid !== province.pid);
  const village = places.villages.find((row: { did: number }) => row.did === district.did);
  const point = borders.checkpoints[0];
  const ref = (row: { name_lo: string; name_en: string }, id: number) => ({
    id: String(id),
    lo: row.name_lo,
    en: row.name_en,
  });
  const place = {
    catalogVersion: places.version,
    province: ref(province, province.pid),
    district: ref(district, district.did),
    village: ref(village, village.vid),
  };
  const border = {
    catalogVersion: borders.version,
    id: String(point.id),
    lo: point.name_lo,
    en: point.name_en,
    crossingType: point.crossing_type,
    province: point.province_en,
  };
  const application = {
    kind: 'group' as const,
    startDate: '2026-11-01',
    endDate: '2026-11-01',
    destination: 'Synthetic location',
    destinationPlace: place,
    entryPoint: point.name_en,
    entryBorder: border,
    exitPoint: 'Manual checkpoint',
    travellers: [],
    itinerary: [
      {
        date: '2026-11-01',
        route: 'Route',
        meals: 'Lunch',
        stay: 'Hotel',
        stayPlace: place,
        shopping: 'None',
      },
    ],
  };
  assert.deepEqual(referenceErrors(application, true), []);
  assert.deepEqual(
    referenceErrors(
      {
        ...application,
        destinationPlace: {
          ...place,
          district: ref(otherDistrict, otherDistrict.did),
        },
      },
      true,
    ).map((error) => error.path),
    ['destinationPlace'],
  );
  assert.deepEqual(
    referenceErrors({ ...application, entryBorder: { ...border, en: 'Changed' } }, true).map(
      (error) => error.path,
    ),
    ['entryBorder'],
  );
  assert.deepEqual(
    referenceErrors({ ...application, entryBorder: { ...border, en: 'Changed' } }, false).map(
      (error) => error.path,
    ),
    ['entryBorder'],
  );
  assert.deepEqual(
    referenceErrors({ ...application, exitBorder: { ...border, en: 'Changed' } }, false).map(
      (error) => error.path,
    ),
    ['exitBorder'],
  );
  assert.deepEqual(
    referenceErrors(
      {
        ...application,
        itinerary: [
          { ...application.itinerary[0], stayPlace: { ...place, catalogVersion: 'stale' } },
        ],
      },
      true,
    ).map((error) => error.path),
    ['itinerary.0.stayPlace'],
  );
});
test('proposed package bands use inclusive travel days and keep Platinum unavailable below four days', () => {
  assert.deepEqual(
    eligibleProducts('2026-12-01', '2026-12-01').map((p) => p.id),
    ['gold-demo'],
  );
  assert.equal(priceFor('gold-demo', '2026-12-01', '2026-12-01', 2), 13900000);
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2026-12-04', 1), 21250000);
  assert.equal(priceFor('gold-demo', '2026-12-01', '2027-01-29', 1), 67890000);
  assert.deepEqual(eligibleProducts('2026-12-01', '2027-01-30'), []);
  assert.equal(priceFor('gold-demo', '2026-12-02', '2026-12-01', 1), null);
  assert.deepEqual(eligibleProducts('2026-02-30', '2026-03-02'), []);
});

test('group insurance stage reports the furthest verified step', () => {
  const none = { quoteAccepted: false, paid: false, bound: false };
  assert.equal(insuranceStage(none), 'NOT_STARTED');
  assert.equal(insuranceStage({ ...none, quoteAccepted: true }), 'QUOTE_ACCEPTED');
  assert.equal(
    insuranceStage({ ...none, quoteAccepted: true, paid: true }),
    'PAID_AWAITING_INSURER',
  );
  assert.equal(
    insuranceStage({ quoteAccepted: true, paid: true, bound: true }),
    'INSURER_CONFIRMED_DEMO',
  );
});
test('audit cursor round-trips an opaque keyset position and rejects anything else', () => {
  const at = '2026-11-02T03:04:05.123456Z',
    id = '00000000-0000-4000-8000-000000000123';
  const token = encodeCursor(at, id);
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.ok(!token.includes(id), 'the token does not expose the raw position');
  assert.deepEqual(decodeCursor(token), { at, id });
  const encode = (text: string) => Buffer.from(text).toString('base64url');
  for (const bad of [
    '',
    'not a cursor',
    `${at}|${id}`,
    encode(`${at}|not-a-uuid`),
    encode(`2026-02-30T00:00:00.000000Z|${id}`),
    encode(`0000-01-01T00:00:00.000000Z|${id}`),
    encode(`2026-11-02T03:04:05.123Z|${id}`),
    encode(`${at}|${id}|extra`),
    'A'.repeat(201),
  ])
    assert.equal(decodeCursor(bad), null, bad);
  assert.throws(() => encodeCursor('yesterday', id));
});

test('H1/L1: trip start dates follow the Vientiane calendar and refuse a past start', async () => {
  const { addDays, startDateErrors, vientianeToday } = await import('../shared/tripDates.js');
  // 17:30 UTC on 13 Dec is 00:30 on 14 Dec in Vientiane.
  assert.equal(vientianeToday(new Date('2026-12-13T17:30:00Z')), '2026-12-14');
  assert.equal(vientianeToday(new Date('2026-12-13T16:59:00Z')), '2026-12-13');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(startDateErrors('2026-12-14', '2026-12-14'), []);
  assert.deepEqual(startDateErrors('2026-12-15', '2026-12-14'), []);
  assert.equal(startDateErrors('2026-12-13', '2026-12-14')[0].path, 'startDate');
});

test('H4/H6/M8: typed kip amounts and price band gaps', async () => {
  const { parseAmount, amountText } = await import('../shared/money.js');
  const { bandGaps } = await import('../shared/settings.js');
  assert.equal(parseAmount('69,500', 'LAK'), 6_950_000);
  assert.equal(parseAmount('1 500 000', 'LAK'), 150_000_000);
  assert.equal(parseAmount('69500.50', 'LAK'), null);
  assert.equal(amountText(6_950_000, 'LAK'), '69500');
  assert.deepEqual(
    bandGaps([
      { minDays: 1, maxDays: 3 },
      { minDays: 8, maxDays: 14 },
      { minDays: 4, maxDays: 6 },
    ]),
    [{ from: 7, to: 7 }],
  );
  assert.deepEqual(bandGaps([{ minDays: 2, maxDays: 5 }]), [{ from: 1, to: 1 }]);
  assert.deepEqual(bandGaps([{ minDays: 1, maxDays: 60 }]), []);
});

test('H5: the manifest takes an optional gender column, read in capitals', () => {
  const result = parseManifest(
    'name,nationality,birthDate,documentNumber,gender\n' +
      'Synthetic A,LA,1990-01-01,TEST-A,f\n' +
      'Synthetic B,TH,1991-02-02,TEST-B,\n' +
      'Synthetic C,VN,1992-03-03,TEST-C,Q\n',
  );
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].gender, 'F');
  assert.equal(result.rows[1].gender, undefined);
  assert.deepEqual(result.errors, [
    { path: 'row 4.gender', message: 'Use M, F or X for gender, or leave it empty.' },
  ]);
  // A four-column file still imports.
  assert.equal(
    parseManifest('name,nationality,birthDate,documentNumber\nSynthetic D,LA,1990-01-01,TEST-D\n')
      .rows.length,
    1,
  );
});
test('trip length: 1 to 60 days for every trip; 61 days is refused on the end date', () => {
  const trip = (endDate: string) =>
    validateInsuranceSubmission({
      kind: 'individual',
      startDate: '2027-03-01',
      endDate,
      destination: 'Laos',
      travellers: [
        {
          name: 'Synthetic Person',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-01',
        },
      ],
      itinerary: [],
    });
  assert.deepEqual(trip('2027-03-01'), []);
  assert.deepEqual(trip('2027-04-29'), []);
  const tooLong = trip('2027-04-30');
  assert.deepEqual(
    tooLong.map((e) => e.path),
    ['endDate'],
  );
  assert.match(tooLong[0].message, /1 to 60 days/);
  assert.deepEqual(eligibleProducts('2027-03-01', '2027-04-30'), []);
  assert.ok(eligibleProducts('2027-03-01', '2027-04-29').length > 0);
  const stored = defaultProductsSetting.products[0];
  const longer = productFromSetting({
    ...stored,
    bands: [
      { minDays: 1, maxDays: 90, amountMinor: 100000 },
      { minDays: 91, maxDays: 120, amountMinor: 200000 },
    ],
  });
  assert.deepEqual(longer.bands, [{ minDays: 1, maxDays: 60, amountMinor: 100000 }]);
});
