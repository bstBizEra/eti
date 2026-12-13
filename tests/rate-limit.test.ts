import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { SharedLimiter } from '../server/rateLimit.js';

// Shared rate limits (ADR-088, migration 074). Two Database pools stand in for two API
// instances behind the load balancer; every take runs as the runtime role.

let one: Database, two: Database;
before(() => {
  one = new Database(loadConfig());
  two = new Database(loadConfig());
});
after(async () => {
  await one.pool.query("DELETE FROM rate_limit_windows WHERE scope LIKE 'test.%'");
  await one.onModuleDestroy();
  await two.onModuleDestroy();
});

test('ADR-088 one limit holds across API instances, and a refused take uses nothing', async () => {
  const limiter = new SharedLimiter('test.shared', 5, 60_000);
  const key = randomUUID();
  assert.equal(await limiter.take(one, key, 3), true);
  assert.equal(await limiter.take(two, key, 2), true);
  // Full: the other instance is refused too.
  assert.equal(await limiter.take(one, key), false);
  assert.equal(await limiter.take(two, key), false);
  // A batch larger than the limit is refused outright.
  assert.equal(await limiter.take(one, randomUUID(), 6), false);
  // Another key has its own window.
  assert.equal(await limiter.take(two, randomUUID(), 5), true);
  const stored = await one.pool.query(
    "SELECT used FROM rate_limit_windows WHERE scope='test.shared' ORDER BY used",
  );
  assert.deepEqual(
    stored.rows.map((r) => r.used),
    [5, 5],
  );
});

test('ADR-088 concurrent takes from two instances never pass the limit', async () => {
  const limiter = new SharedLimiter('test.race', 10, 60_000);
  const key = randomUUID();
  const results = await Promise.all(
    Array.from({ length: 30 }, (_, i) => limiter.take(i % 2 ? one : two, key)),
  );
  assert.equal(results.filter(Boolean).length, 10);
});

test('ADR-088 a window that has ended starts again', async () => {
  const limiter = new SharedLimiter('test.reset', 1, 1000);
  const key = randomUUID();
  assert.equal(await limiter.take(one, key), true);
  assert.equal(await limiter.take(one, key), false);
  await one.pool.query(
    "UPDATE rate_limit_windows SET until=now()-interval '1 second' WHERE scope='test.reset'",
  );
  assert.equal(await limiter.take(two, key), true);
});

test('ADR-088 keys are stored only as a keyed hash and the runtime role cannot read windows', async () => {
  const limiter = new SharedLimiter('test.hash', 3, 60_000);
  const address = '203.0.113.7';
  assert.equal(await limiter.take(one, address), true);
  const rows = await one.pool.query(
    "SELECT key_hash FROM rate_limit_windows WHERE scope='test.hash'",
  );
  assert.equal(rows.rowCount, 1);
  assert.match(rows.rows[0].key_hash, /^[0-9a-f]{64}$/);
  assert.ok(!rows.rows[0].key_hash.includes(address));
  await assert.rejects(
    one.tx(undefined, (c) => c.query('SELECT * FROM rate_limit_windows')),
    /permission denied/,
  );
  await assert.rejects(
    one.tx(undefined, (c) =>
      c.query("SELECT rate_limit_take('test.hash',repeat('a',64),1,0,60000)"),
    ),
    /RATE_LIMIT_ARGUMENTS/,
  );
  // The pool stays usable after a refused call.
  assert.equal(await limiter.take(one, address), true);
  assert.throws(() => new SharedLimiter("x'; DROP TABLE users; --", 1, 60_000));
});
