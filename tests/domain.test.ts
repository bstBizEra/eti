import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSubmission,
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
});
test('QA-25 encryption is bound to tenant and resource', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const sealed = encrypt({ name: 'Synthetic' }, 'tenant-a:case-a', key);
  assert.deepEqual(decrypt(sealed, 'tenant-a:case-a', key), { name: 'Synthetic' });
  assert.throws(() => decrypt(sealed, 'tenant-b:case-a', key));
  assert.ok(!sealed.includes('Synthetic'));
});
