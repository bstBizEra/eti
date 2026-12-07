import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  formatShortRef,
  hashPrefixFromShortRef,
  parseShortRef,
  shortRefFromHash,
  shortRefFromToken,
} from '../shared/qrRef.js';
import { parseScan } from '../src/border/borderStore.js';

test('short QR reference: 8 Crockford characters from the token hash', async () => {
  // 40 zero bits and 40 one bits mark the alphabet's ends.
  assert.equal(shortRefFromHash('0000000000' + 'f'.repeat(54)), '00000000');
  assert.equal(shortRefFromHash('ffffffffff' + '0'.repeat(54)), 'ZZZZZZZZ');
  const token = createHash('sha256').update('synthetic-qr-ref').digest('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const ref = await shortRefFromToken(token);
  assert.equal(ref, shortRefFromHash(hash));
  assert.match(ref, /^[0-9A-HJKMNP-TV-Z]{8}$/);
  // As printed, the border app reads it back.
  assert.deepEqual(parseScan(formatShortRef(ref)), { ref });
});

test('typed short reference: forgiving input, exact 40-bit hash prefix', async () => {
  const token = createHash('sha256').update('synthetic-typed-ref').digest('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const ref = await shortRefFromToken(token);
  assert.equal(hashPrefixFromShortRef(ref), hash.slice(0, 10));
  assert.equal(parseShortRef(formatShortRef(ref).toLowerCase()), ref);
  assert.equal(parseShortRef(' ' + ref.slice(0, 4) + ' ' + ref.slice(4) + ' '), ref);
  assert.equal(parseShortRef('OILO-0000'), '01100000');
  assert.equal(hashPrefixFromShortRef('00000000'), '0000000000');
  assert.equal(hashPrefixFromShortRef('ZZZZZZZZ'), 'ffffffffff');
  for (const bad of ['', '1234567', '123456789', 'UUUU-UUUU', 'AB#D-EFGH', token])
    assert.equal(parseShortRef(bad), null, bad);
});
