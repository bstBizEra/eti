import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eligibleProducts, priceFor, products } from '../shared/products.js';
import {
  validateSubmission,
  validateInsuranceSubmission,
  validateLegacyGroupSubmission,
  insuredHash,
  encrypt,
  decrypt,
  parseManifest,
  reviewerProjection,
} from '../server/domain.js';
import { referenceErrors } from '../server/references.js';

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
    assert.match(result.errors[0].message, /four-column template/);
  }
  const reordered = parseManifest(
    '\uFEFFdocumentNumber,name,birthDate,nationality\nTEST-A,Synthetic A,1990-01-01,LA\n',
  );
  assert.equal(reordered.errors.length, 0);
  assert.equal(reordered.rows[0].documentNumber, 'TEST-A');
});
test('optional gender and several travel places remain informational', () => {
  const catalog = JSON.parse(readFileSync('public/reference/lao-places.json', 'utf8'));
  const place = (village: (typeof catalog.villages)[number]) => {
    const district = catalog.districts.find((row: { did: number }) => row.did === village.did);
    const province = catalog.provinces.find((row: { pid: number }) => row.pid === district.pid);
    const selected = (row: { name_lo: string; name_en: string }, id: number) => ({
      id: String(id),
      lo: row.name_lo,
      en: row.name_en,
    });
    return {
      catalogVersion: catalog.version,
      province: selected(province, province.pid),
      district: selected(district, district.did),
      village: selected(village, village.vid),
    };
  };
  const base = {
    kind: 'individual',
    destination: 'Laos',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    travellers: [
      {
        name: 'Synthetic Person',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-1',
        gender: 'F',
      },
    ],
    travelPlaces: [place(catalog.villages[0]), place(catalog.villages[1])],
    itinerary: [],
  };
  assert.deepEqual(validateInsuranceSubmission(base), []);
  assert.notEqual(
    insuredHash(base.travellers),
    insuredHash([{ ...base.travellers[0], gender: 'M' }]),
  );
  assert.deepEqual(
    validateInsuranceSubmission({
      ...base,
      travelPlaces: [base.travelPlaces[0], base.travelPlaces[0]],
    }).map((error) => error.path),
    ['travelPlaces'],
  );
});
test('four-column manifest accepts 10,000 rows under 2 MB and rejects excess', () => {
  const header = 'name,nationality,birthDate,documentNumber\n';
  const rows = Array.from(
    { length: 10000 },
    (_, index) => `Synthetic Person ${index},LA,1990-01-01,TEST-${index}\n`,
  );
  const csv = header + rows.join('');
  assert.ok(Buffer.byteLength(csv) < 2_000_000);
  const valid = parseManifest(csv);
  assert.equal(valid.errors.length, 0);
  assert.equal(valid.rows.length, 10000);
  assert.equal(parseManifest(csv + rows[0]).rows.length, 0);
  assert.match(parseManifest(csv + rows[0]).errors[0].message, /10,000/);
  assert.equal(parseManifest(csv + ' '.repeat(2_000_001)).rows.length, 0);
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

test('officer projection indexes a 10,000-person manifest without repeated roster scans', () => {
  const travellers = Array.from({ length: 10_000 }, (_, index) => ({
    membershipId: `synthetic-member-${index}`,
    name: `Synthetic ${index}`,
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-${index}`,
  }));
  const started = performance.now();
  const projected = reviewerProjection({
    kind: 'group',
    startDate: '2026-11-01',
    endDate: '2026-11-01',
    destination: 'Synthetic',
    travellers,
    itinerary: [],
    vehicles: [
      {
        number: 'TEST-BUS',
        expiresOn: '2027-01-01',
        capacity: 10_000,
        travellerIds: travellers.map((row) => row.membershipId),
      },
    ],
  });
  assert.deepEqual(projected.vehicles?.[0].travellerIndexes.slice(-2), [9998, 9999]);
  assert.ok(performance.now() - started < 300, 'projection must stay linear at the local cap');
});

test('QA-25 encryption is bound to tenant and resource', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const sealed = encrypt({ name: 'Synthetic' }, 'tenant-a:case-a', key);
  assert.deepEqual(decrypt(sealed, 'tenant-a:case-a', key), { name: 'Synthetic' });
  assert.throws(() => decrypt(sealed, 'tenant-b:case-a', key));
  assert.ok(!sealed.includes('Synthetic'));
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
test('long Platinum demonstration bands use the matching Gold duration proposal', () => {
  assert.equal(
    products.find((product) => product.id === 'platinum-demo')?.termsVersion,
    'proposed-2026-11-06-matching-bands',
  );
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2026-12-04', 1), 21250000);
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2026-12-08', 1), 35000000);
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2026-12-15', 1), 133670000);
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2027-01-01', 1), 199670000);
  assert.equal(priceFor('platinum-demo', '2026-12-01', '2026-12-15', 2), 267340000);
});
