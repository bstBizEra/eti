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

test('ADR-093 takes use the small limiter pool and fall back to a memory window when the store is down', async () => {
  const limiter = new SharedLimiter('test.fallback', 2, 60_000);
  const key = randomUUID();
  const before = one.pool.totalCount;
  assert.equal(await limiter.take(one, key), true);
  assert.equal(one.pool.totalCount, before, 'the main pool is not used');
  assert.ok(one.limiterPool.totalCount >= 1);
  // A Database whose limiter store cannot be reached still limits, per instance.
  const down = new Database({ ...loadConfig(), databaseUrl: 'postgres://nobody@127.0.0.1:1/none' });
  try {
    let clock = 1_000_000;
    limiter.now = () => clock;
    assert.equal(await limiter.take(down, key), true);
    assert.equal(await limiter.take(down, key), true);
    assert.equal(await limiter.take(down, key), false, 'fails closed past the limit');
    assert.equal(await limiter.take(down, randomUUID(), 3), false, 'a batch over the limit');
    clock += 60_000;
    assert.equal(await limiter.take(down, key), true, 'the memory window resets');
  } finally {
    await down.onModuleDestroy();
  }
});

test('ADR-093 limits count the edge client header only when configured, and IPv6 per /64', async () => {
  const { clientAddress, limitKey } = await import('../server/clientAddress.js');
  const { clientIpHeader } = await import('../server/config.js');
  const req = (ip: string, headers: Record<string, string> = {}) =>
    ({ ip, headers }) as unknown as import('express').Request;
  assert.equal(limitKey('203.0.113.7'), '203.0.113.7');
  assert.equal(limitKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(limitKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(limitKey('2001:DB8:1:2:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
  assert.equal(limitKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(limitKey('::1'), '0:0:0:0::/64');
  assert.equal(limitKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(limitKey(''), 'unknown');
  assert.equal(limitKey('not-an-ip'), 'unknown');
  // Edge header: used when named and valid; otherwise req.ip.
  const edge = '10.0.0.5';
  assert.equal(clientAddress(req(edge, { 'do-connecting-ip': '198.51.100.9' })), edge);
  assert.equal(
    clientAddress(req(edge, { 'do-connecting-ip': '198.51.100.9' }), 'do-connecting-ip'),
    '198.51.100.9',
  );
  assert.equal(
    clientAddress(
      req(edge, { 'do-connecting-ip': '2001:db8:9:9::7, 10.0.0.1' }),
      'do-connecting-ip',
    ),
    '2001:db8:9:9::/64',
  );
  assert.equal(clientAddress(req(edge, { 'do-connecting-ip': 'junk' }), 'do-connecting-ip'), edge);
  assert.equal(clientAddress(req(edge), 'do-connecting-ip'), edge);
  // The header is refused without a trusted proxy, and must be one header name.
  assert.equal(clientIpHeader(undefined, 0), undefined);
  assert.equal(clientIpHeader('DO-Connecting-IP', 1), 'do-connecting-ip');
  assert.throws(() => clientIpHeader('do-connecting-ip', 0), /TRUST_PROXY_HOPS/);
  assert.throws(() => clientIpHeader('x: y', 1), /CLIENT_IP_HEADER/);
});
