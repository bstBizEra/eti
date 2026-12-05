import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeCursor,
  encodeCursor,
  notificationParams,
  notificationQuery,
} from '../server/notifications.js';
import { notificationKinds } from '../shared/contracts.js';

const id = '00000000-0000-4000-8000-000000000abc';

test('notification cursors round-trip and reject anything else', () => {
  const cursor = encodeCursor('2026-12-03T10:15:30.123456Z', id);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/, 'opaque and URL-safe');
  assert.deepEqual(decodeCursor(cursor), { createdAt: '2026-12-03T10:15:30.123456Z', id });
  for (const bad of [
    '',
    'abc',
    'not base64!',
    Buffer.from(`2026-12-03T10:15:30Z|${id}`).toString('base64url'),
    Buffer.from('2026-12-03T10:15:30.123456Z|not-a-uuid').toString('base64url'),
    Buffer.from(`2026-13-45T99:99:99.000000Z|${id}`).toString('base64url'),
    Buffer.from(`2026-12-03T10:15:30.123456Z|${id}' OR 1=1`).toString('base64url'),
    'x'.repeat(121),
  ])
    assert.equal(decodeCursor(bad), null, bad);
});

test('notification params keep only the system case reference', () => {
  assert.deepEqual(notificationParams({ reference: 'ET-2026-1A2B3C4D' }), {
    reference: 'ET-2026-1A2B3C4D',
  });
  assert.deepEqual(notificationParams({ reference: 'ET-LEGACY-DESKTOP' }), {
    reference: 'ET-LEGACY-DESKTOP',
  });
  for (const reference of ['Synthetic Traveller', 'TEST-1234', 'et-2026-1a2b', '', 42, null])
    assert.deepEqual(notificationParams({ reference }), {}, String(reference));
  const extra = notificationParams({
    reference: 'ET-2026-1A2B3C4D',
    name: 'Synthetic Traveller',
  } as { reference: string });
  assert.deepEqual(Object.keys(extra), ['reference']);
});

test('notification query accepts a bounded limit and nothing unknown', () => {
  assert.deepEqual(notificationQuery.parse({}), { limit: 20 });
  assert.deepEqual(notificationQuery.parse({ limit: '5', cursor: 'abc' }), {
    limit: 5,
    cursor: 'abc',
  });
  for (const input of [{ limit: '0' }, { limit: '51' }, { limit: '2.5' }, { other: '1' }])
    assert.throws(() => notificationQuery.parse(input), JSON.stringify(input));
  assert.throws(() => notificationQuery.parse({ cursor: ['a', 'b'] }));
});

test('notification kinds match the migration list', async () => {
  const { readFileSync } = await import('node:fs');
  // Migration 030 (TeleTour upgrade) redefines the kind list.
  const sql = readFileSync('server/migrations/030_teletour_v2.sql', 'utf8');
  for (const kind of notificationKinds) assert.ok(sql.includes(`'${kind}'`), kind);
});
