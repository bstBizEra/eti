import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibleProducts, priceFor } from '../shared/products.js';
import {
  validateSubmission,
  validateInsuranceSubmission,
  validateLegacyGroupSubmission,
  insuredHash,
  encrypt,
  decrypt,
  parseManifest,
} from '../server/domain.js';

test('QA-05/06 multilingual CSV previews duplicates and invalid rows', () => {
  const result = parseManifest(
    'name,nationality,birthDate,documentNumber\n"ທ້າວ ສົມ, ດີ",LA,1990-01-01,TEST-A\nAnother,LA,1990-01-01,TEST-A\n',
  );
  assert.equal(result.rows[0].name, 'ທ້າວ ສົມ, ດີ');
  assert.ok(result.errors.some((e) => e.message.includes('Duplicate')));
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
test('QA-25 encryption is bound to tenant and resource', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const sealed = encrypt({ name: 'Synthetic' }, 'tenant-a:case-a', key);
  assert.deepEqual(decrypt(sealed, 'tenant-a:case-a', key), { name: 'Synthetic' });
  assert.throws(() => decrypt(sealed, 'tenant-b:case-a', key));
  assert.ok(!sealed.includes('Synthetic'));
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
