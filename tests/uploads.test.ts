import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  LocalObjectStorage,
  S3Storage,
  assertStorageKey,
  newStorageKey,
} from '../server/storage.js';
import {
  UploadInspector,
  UploadRejected,
  declaredMediaType,
  downloadName,
  matchesSignature,
  uploadQuery,
} from '../server/uploads.js';

// Synthetic bytes only: signatures plus filler, never a real document.
const pdf = Buffer.from('%PDF-1.4\nsynthetic\n%%EOF\n');
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8),
]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.alloc(8)]);
const dataKey = randomBytes(32).toString('base64');

async function drain(inspector: UploadInspector, chunks: Buffer[]) {
  const out: Buffer[] = [];
  Readable.from(chunks).pipe(inspector);
  for await (const chunk of inspector) out.push(chunk as Buffer);
  return Buffer.concat(out);
}

test('declared media types are allow-listed and normalised', () => {
  assert.equal(declaredMediaType('application/pdf'), 'application/pdf');
  assert.equal(declaredMediaType('IMAGE/PNG; charset=binary'), 'image/png');
  for (const bad of [undefined, '', 'text/html', 'image/svg+xml', 'application/octet-stream', 7])
    assert.equal(declaredMediaType(bad), null, String(bad));
});

test('magic bytes must match the declared type', () => {
  assert.ok(matchesSignature('application/pdf', pdf));
  assert.ok(matchesSignature('image/png', png));
  assert.ok(matchesSignature('image/jpeg', jpeg));
  assert.ok(!matchesSignature('application/pdf', png));
  assert.ok(!matchesSignature('image/png', jpeg));
  assert.ok(!matchesSignature('image/jpeg', pdf));
  assert.ok(!matchesSignature('image/png', png.subarray(0, 7)), 'truncated signature');
  assert.ok(!matchesSignature('application/pdf', Buffer.from('<html>%PDF-')));
});

test('the inspector hashes, counts and passes bytes split across tiny chunks', async () => {
  const inspector = new UploadInspector('image/png');
  const chunks = [...png].map((b) => Buffer.from([b]));
  const out = await drain(inspector, chunks);
  assert.deepEqual(out, png);
  assert.equal(inspector.bytes, png.length);
  assert.equal(inspector.sha256, createHash('sha256').update(png).digest('hex'));
});

test('the inspector rejects over-cap, mismatched and empty bodies', async () => {
  const reject = async (inspector: UploadInspector, chunks: Buffer[]) => {
    try {
      await drain(inspector, chunks);
    } catch (error) {
      assert.ok(error instanceof UploadRejected);
      return error;
    }
    assert.fail('expected a rejection');
  };
  const capped = await reject(new UploadInspector('application/pdf', 32), [
    pdf,
    Buffer.alloc(32 - pdf.length + 1),
  ]);
  assert.equal(capped.status, 413);
  // Exactly at the cap is accepted.
  const exact = Buffer.concat([pdf, Buffer.alloc(32 - pdf.length)]);
  assert.equal((await drain(new UploadInspector('application/pdf', 32), [exact])).length, 32);
  const mismatch = await reject(new UploadInspector('image/png'), [pdf]);
  assert.equal(mismatch.status, 415);
  const short = await reject(new UploadInspector('image/jpeg'), [Buffer.from([0xff, 0xd8])]);
  assert.equal(short.status, 415);
  const empty = await reject(new UploadInspector('application/pdf'), []);
  assert.equal(empty.status, 400);
});

test('storage keys are random fixed-width hex and nothing else is accepted', () => {
  const keys = new Set(Array.from({ length: 200 }, newStorageKey));
  assert.equal(keys.size, 200);
  for (const key of keys) assert.match(key, /^[0-9a-f]{64}$/);
  for (const bad of ['', '../etc/passwd', 'a'.repeat(63), 'A'.repeat(64), `${'a'.repeat(62)}/x`])
    assert.throws(() => assertStorageKey(bad), /Invalid storage key/);
});

test('upload metadata rejects unknown purposes, fields and file names', () => {
  assert.deepEqual(uploadQuery.parse({ purpose: 'licence' }), { purpose: 'licence' });
  for (const bad of [
    {},
    { purpose: 'passport' },
    { purpose: 'licence', caseId: 'x' },
    { purpose: 'licence', name: 'scan.pdf' },
  ])
    assert.throws(() => uploadQuery.parse(bad));
  assert.equal(
    downloadName('0123abcd-0000-4000-8000-000000000000', 'image/png'),
    'etravel-file-0123abcd.png',
  );
});

test('the local adapter seals, reads back, rejects tampering and deletes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'etravel-objects-unit-'));
  try {
    const storage = new LocalObjectStorage(root, dataKey);
    const key = newStorageKey();
    await storage.put(key, Readable.from([pdf.subarray(0, 5), pdf.subarray(5)]));
    const path = join(root, key.slice(0, 2), key);
    const sealed = await readFile(path);
    assert.ok(!sealed.includes(Buffer.from('synthetic')), 'stored encrypted');
    assert.deepEqual(await storage.get(key), pdf);
    // Another data key cannot open it.
    await assert.rejects(new LocalObjectStorage(root, randomBytes(32).toString('base64')).get(key));
    // A file copied under another key fails authentication (key is associated data).
    const other = newStorageKey();
    await storage.put(other, Readable.from([png]));
    await writeFile(join(root, other.slice(0, 2), other), sealed);
    await assert.rejects(storage.get(other));
    // A flipped byte fails authentication.
    const tampered = Buffer.from(sealed);
    tampered[20] ^= 1;
    await writeFile(path, tampered);
    await assert.rejects(storage.get(key));
    // Invalid keys never reach the file system.
    await assert.rejects(storage.get('../../outside'), /Invalid storage key/);
    await assert.rejects(storage.put('../x', Readable.from([pdf])), /Invalid storage key/);
    // A failed source leaves no object and no partial file.
    const failed = newStorageKey();
    const broken = new Readable({
      read() {
        this.destroy(new Error('source failed'));
      },
    });
    await assert.rejects(storage.put(failed, broken), /source failed/);
    await assert.rejects(storage.get(failed));
    const leftovers = (await readdir(join(root, failed.slice(0, 2)))).filter((f) =>
      f.includes(failed),
    );
    assert.deepEqual(leftovers, []);
    await storage.delete(key);
    await assert.rejects(storage.get(key));
    await storage.delete(key); // deleting again is harmless
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the S3-compatible adapter is a documented stub', () => {
  assert.throws(() => new S3Storage(), /ADR-023 PENDING/);
});
