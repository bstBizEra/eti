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
  const { readFileSync, readdirSync } = await import('node:fs');
  // The latest migration that (re)defines the kind CHECK holds the current list (016, then
  // later migrations that drop and re-add notifications_kind_check).
  const latest = readdirSync('server/migrations')
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
    .map((f) => readFileSync('server/migrations/' + f, 'utf8'))
    .filter((sql) =>
      /CREATE TABLE notifications\b|ADD CONSTRAINT notifications_kind_check/.test(sql),
    )
    .at(-1)!;
  const list = latest.slice(
    latest.search(/kind text NOT NULL CHECK|ADD CONSTRAINT notifications_kind_check/),
  );
  const kinds = list.slice(0, list.indexOf('))')).match(/'[a-z.]+'/g) ?? [];
  assert.deepEqual(kinds.map((k) => k.slice(1, -1)).sort(), [...notificationKinds].sort());
});

/** Title key → English text, read from a source file (titles may wrap onto a second line). */
async function titlePairs(file: string) {
  const { readFileSync } = await import('node:fs');
  return new Map(
    [...readFileSync(file, 'utf8').matchAll(/'(notifications\.[a-z.]+)':\s*'([^']+)'/g)].map(
      (m) => [m[1], m[2]] as const,
    ),
  );
}

test('the native app names every web notification title with the same English text', async () => {
  const web = await titlePairs('src/Notifications.tsx');
  const mobile = await titlePairs('mobile/src/notifications.ts');
  assert.ok(web.size >= 7);
  // ops.* notices go to operations admins only (ADR-098), never to a traveller in the app.
  for (const [key, text] of web)
    if (!key.startsWith('notifications.ops.')) assert.equal(mobile.get(key), text, key);
});

test('NT9: every notification kind has a web title and every title has a Lao entry', async () => {
  const web = await titlePairs('src/Notifications.tsx');
  assert.deepEqual(
    [...web.keys()].sort(),
    notificationKinds.map((kind) => `notifications.${kind}`).sort(),
  );
  const { LO } = await import('../src/i18n.lo.js');
  const missing = [...web.values()].filter((english) => !LO[english]?.trim());
  assert.deepEqual(missing, [], 'Lao drafts missing for these notification titles');
  // Lao text must be Lao script, not a copy of the English.
  for (const english of web.values()) assert.match(LO[english], /[\u0E80-\u0EFF]/, english);
});
