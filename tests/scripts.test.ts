import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readdirSync } from 'node:fs';
import pg from 'pg';
import { benchmarkPageMatches, benchmarkRequest } from '../scripts/bench-mix.js';

test('unsafe seed and unknown commands are refused before opening any database connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const local = `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel_check_123_abcdef`;
  try {
    for (const [command, environment, target, message] of [
      ['seed', 'production', local, 'Explicit seed requires'],
      [
        'seed',
        'test',
        local.replace('/etravel_check_123_abcdef', '/etravel'),
        'Explicit seed requires',
      ],
      [
        'seed',
        'test',
        'postgresql://synthetic:synthetic@invalid.example/etravel_check_123_abcdef',
        'Explicit seed requires',
      ],
      ['unknown', 'test', local, 'Choose setup, migrate, seed or stop'],
    ]) {
      await assert.rejects(
        promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/database.ts', command], {
          env: { ...process.env, NODE_ENV: environment, DATABASE_URL: target },
          windowsHide: true,
          timeout: 10000,
        }),
        (error: unknown) => String((error as { stderr: string }).stderr).includes(message),
      );
    }
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('invalid benchmark parameters are refused before opening a database connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    for (const args of [['bench'], ['bench', '0', '1'], ['bench', '30', '901']]) {
      await assert.rejects(
        promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/check.ts', ...args], {
          env: {
            ...process.env,
            NODE_ENV: 'test',
            DATABASE_URL: `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel`,
          },
          windowsHide: true,
          timeout: 10000,
        }),
        (error: unknown) =>
          String((error as { stderr: string }).stderr).includes('Benchmark requires integer'),
      );
    }
    await assert.rejects(
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/bench-server.ts'], {
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DATABASE_URL: `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel_check_123_abcdef`,
        },
        windowsHide: true,
        timeout: 10000,
      }),
      (error: unknown) =>
        String((error as { stderr: string }).stderr).includes(
          'Benchmark API requires a local disposable synthetic database',
        ),
    );
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('synthetic benchmark distributes the proposed mix across 100 customer contexts', () => {
  const requests = Array.from({ length: 2000 }, (_, index) => benchmarkRequest(index, 100));
  assert.deepEqual(
    ['read', 'write', 'quote', 'import'].map(
      (kind) => requests.filter((request) => request.kind === kind).length,
    ),
    [1200, 500, 200, 100],
  );
  for (const kind of ['read', 'write', 'quote', 'import'])
    assert.deepEqual(
      [
        ...new Set(requests.filter((request) => request.kind === kind).map((r) => r.actorIndex)),
      ].sort((a, b) => a - b),
      Array.from({ length: 100 }, (_, index) => index),
    );
});

test('concurrent benchmark reads require only the seeded cases for that tenant', () => {
  const own = { total: 2, items: [{ id: 'draft-a' }, { id: 'submitted-a' }] };
  assert.equal(benchmarkPageMatches(own, 'draft-a', 'submitted-a'), true);
  assert.equal(benchmarkPageMatches(own, 'draft-b', 'submitted-b'), false);
  assert.equal(
    benchmarkPageMatches(
      { total: 2, items: [{ id: 'draft-a' }, { id: 'draft-a' }] },
      'draft-a',
      'submitted-a',
    ),
    false,
  );
  assert.equal(
    benchmarkPageMatches({ total: 3, items: own.items }, 'draft-a', 'submitted-a'),
    false,
  );
});

test('restore drill rejects unapproved source names before opening a connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    await assert.rejects(
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/restore-drill.ts'], {
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DATABASE_URL: `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel_check_invalid`,
        },
        windowsHide: true,
        timeout: 10000,
      }),
      (error: unknown) =>
        String((error as { stderr: string }).stderr).includes(
          'Restore drill only accepts the isolated local or disposable eTravel database',
        ),
    );
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('delayed and interrupted disposable restores remove their databases and archives', async (t) => {
  const configured = process.env.DATABASE_URL;
  if (!configured || !/^\/etravel_check_\d+_[0-9a-f]+$/.test(new URL(configured).pathname)) {
    t.skip('requires the disposable API check database');
    return;
  }
  const adminUrl = new URL(configured);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Pool({ connectionString: adminUrl.href });
  const databases = async (pid: number, baseline: Set<string>) =>
    (
      await admin.query(
        'SELECT datname FROM pg_database WHERE starts_with(datname, $1) OR starts_with(datname, $2)',
        [`etravel_check_${pid}_`, `etravel_restore_${pid}_`],
      )
    ).rows
      .map((row: { datname: string }) => row.datname)
      .filter((name: string) => !baseline.has(name));
  const archives = (pid: number) =>
    existsSync('.local')
      ? readdirSync('.local').filter((name) => name.startsWith(`restore-drill-${pid}-`))
      : [];
  const runRestore = (extraEnv: Record<string, string>) =>
    promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/check.ts', 'restore'], {
      env: { ...process.env, ...extraEnv },
      windowsHide: true,
      timeout: 60000,
    });
  try {
    const baseline = new Set<string>(
      (
        await admin.query(
          "SELECT datname FROM pg_database WHERE starts_with(datname, 'etravel_check_') OR starts_with(datname, 'etravel_restore_')",
        )
      ).rows.map((row: { datname: string }) => row.datname),
    );
    const delayed = runRestore({ RESTORE_DRILL_TEST_DELAYED_TARGET_CLOSE: '1' });
    assert.match((await delayed).stdout, /PASS: isolated restore matched \d+ tables/);
    assert.deepEqual(await databases(delayed.child.pid!, baseline), []);
    assert.deepEqual(archives(delayed.child.pid!), []);
    const interrupted = runRestore({ RESTORE_DRILL_TEST_INTERRUPT_AFTER_CREATE: '1' });
    await assert.rejects(interrupted, (error: unknown) =>
      String((error as { stderr: string }).stderr).includes('Restore drill interrupted'),
    );
    assert.deepEqual(await databases(interrupted.child.pid!, baseline), []);
    assert.deepEqual(archives(interrupted.child.pid!), []);
  } finally {
    await admin.end();
  }
});
test('bundle budget counts only what index.html loads before lazy portals', async () => {
  const { initialAssets } = await import('../scripts/bundle-budget.js');
  const html = `<script type="module" crossorigin src="/assets/index-a.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-b.js">
    <link rel="stylesheet" crossorigin href="/assets/index-c.css">
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" href="/icons/icon.svg" type="image/svg+xml" />`;
  assert.deepEqual(initialAssets(html), {
    scripts: ['/assets/index-a.js', '/assets/vendor-b.js'],
    styles: ['/assets/index-c.css'],
  });
});
test('Lighthouse gate fails a missed budget and tolerates the removed PWA category', async () => {
  const { check } = await import('../scripts/lighthouse.js');
  const audits = (lcp: number) => ({
    'largest-contentful-paint': { numericValue: lcp },
    'total-blocking-time': { numericValue: 0 },
    'cumulative-layout-shift': { numericValue: 0.01 },
  });
  const categories = (performance: number) => ({
    performance: { score: performance },
    accessibility: { score: 1 },
    'best-practices': { score: 0.96 },
  });
  const pass = check({ categories: categories(0.99), audits: audits(2000) });
  assert.deepEqual(pass.failures, []);
  assert.equal(pass.scores.pwa, null);
  assert.deepEqual(check({ categories: categories(0.8), audits: audits(3000) }).failures, [
    'performance 0.8 < 0.85',
    'largest-contentful-paint 3000 > 2500',
  ]);
  const { accessibility: _missing, ...partial } = categories(0.99);
  assert.deepEqual(check({ categories: partial, audits: audits(2000) }).failures, [
    'accessibility missing < 0.95',
  ]);
});
