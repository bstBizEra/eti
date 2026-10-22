import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const config = resolve(root, 'deploy/nginx.synthetic.conf');
assert.ok(existsSync(config), `Missing synthetic ingress config: ${config}`);

const engine = process.env.CONTAINER_ENGINE || (process.platform === 'win32' ? 'podman' : 'docker');
const name = `eti-ingress-${process.pid}-${Date.now().toString(36)}`;
const nginxImage =
  'docker.io/library/nginx@sha256:47928bf67eb62a1863cb08d9ecb52d3e704304ba614eaee17884204677702951';
const databaseUrl = 'postgresql://postgres:synthetic-ci-only@eti-db:5432/etravel_test';
const key = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const containers = [];
let networkCreated = false;
let summary;

function run(...args) {
  return execFileSync(engine, args, { cwd: root, encoding: 'utf8' }).trim();
}

function servedUpstreams(logs) {
  return new Set(
    [...logs.matchAll(/^\S+ status=200 upstream=(127\.0\.0\.1:418[01])$/gm)].map(
      (match) => match[1],
    ),
  );
}

assert.deepEqual(
  [
    ...servedUpstreams(
      '127.0.0.1 status=200 upstream=127.0.0.1:4180, 127.0.0.1:4181\n127.0.0.1 status=200 upstream=127.0.0.1:4181',
    ),
  ],
  ['127.0.0.1:4181'],
  'A failed upstream attempt must not count as a serving replica',
);

async function ready(check, label) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      if (await check()) return;
    } catch {
      // Container startup and DNS are not instant.
    }
    await delay(250);
  }
  throw new Error(`${label} did not become ready`);
}

function start(suffix, args, network = name) {
  const container = `${name}-${suffix}`;
  run('create', '--name', container, '--network', network, ...args);
  containers.push(container);
  run('start', container);
  return container;
}

try {
  run('network', 'create', name);
  networkCreated = true;

  const database = start('db', [
    '--network-alias',
    'eti-db',
    '--env',
    'POSTGRES_PASSWORD=synthetic-ci-only',
    '--env',
    'POSTGRES_DB=etravel_test',
    'docker.io/library/postgres:17-alpine',
  ]);
  await ready(
    () =>
      run('exec', database, 'pg_isready', '-U', 'postgres', '-d', 'etravel_test').includes(
        'accepting connections',
      ),
    'PostgreSQL',
  );
  run(
    'run',
    '--rm',
    '--network',
    name,
    '--env',
    `DATABASE_URL=${databaseUrl}`,
    '--entrypoint',
    'node',
    'etravel:ci',
    'dist/server/migrate.js',
  );

  run(
    'run',
    '--rm',
    '--network',
    name,
    '--volume',
    `${config}:/etc/nginx/nginx.conf:ro`,
    nginxImage,
    'nginx',
    '-t',
  );
  const ingress = start('edge', [
    '--publish',
    '127.0.0.1::8080',
    '--volume',
    `${config}:/etc/nginx/nginx.conf:ro`,
    nginxImage,
  ]);

  for (const replica of [1, 2]) {
    const app = start(
      `app-${replica}`,
      [
        '--env',
        `DATABASE_URL=${databaseUrl}`,
        '--env',
        `DATA_ENCRYPTION_KEY=${key}`,
        '--env',
        'APP_ORIGIN=http://127.0.0.1:5180',
        '--env',
        'NODE_ENV=test',
        '--env',
        'DEV_LOGIN=false',
        '--env',
        `PORT=${4179 + replica}`,
        'etravel:ci',
      ],
      `container:${ingress}`,
    );
    assert.doesNotMatch(run('port', app), /418[01]\/tcp/, 'API ports must not be published');
    await ready(
      () =>
        run(
          'exec',
          app,
          'node',
          '-e',
          `fetch("http://127.0.0.1:${4179 + replica}/api/v1/health/live").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`,
        ) === '',
      `API replica ${replica}`,
    );
  }

  const port = run('port', ingress, '8080/tcp').match(/:(\d+)$/)?.[1];
  assert.ok(port, 'Ingress did not publish its test port');
  const url = `http://127.0.0.1:${port}/api/v1/health/live`;
  try {
    await ready(async () => (await fetch(url)).ok, 'Ingress');
  } catch (error) {
    console.error(`Ingress URL: ${url}; port mapping: ${run('port', ingress)}`);
    console.error(run('logs', ingress));
    throw error;
  }

  for (let i = 0; i < 6; i++) {
    assert.equal((await fetch(url)).status, 200);
    await delay(250);
  }
  const upstreams = servedUpstreams(run('logs', ingress));
  assert.equal(upstreams.size, 2, 'Both private API replicas must serve through the ingress');

  await delay(2500);
  const burst = await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      fetch(url, { headers: { 'X-Forwarded-For': `198.51.100.${index + 1}` } }),
    ),
  );
  const allowed = burst.filter((response) => response.status === 200).length;
  const limited = burst.filter((response) => response.status === 429).length;
  assert.ok(
    allowed > 0 && limited >= 20,
    `Expected a shared ingress limit; got ${allowed} allowed and ${limited} limited`,
  );
  assert.equal(allowed + limited, burst.length, 'Burst responses must be allowed or rate limited');
  const rejected = burst.find((response) => response.status === 429);
  assert.equal(rejected.headers.get('retry-after'), '1');
  assert.equal(rejected.headers.get('cache-control'), 'no-store');
  assert.equal((await rejected.json()).error.code, 'RATE_LIMIT');
  summary = `PASS: two private replicas, one ingress, spoofed-header burst ${allowed} allowed / ${limited} limited.`;
} finally {
  let cleanupFailed = false;
  for (const container of containers.reverse()) {
    try {
      run('rm', '-f', '-v', container);
    } catch (error) {
      cleanupFailed = true;
      console.error(`Cleanup failed for ${container}: ${error.message}`);
    }
  }
  if (networkCreated) {
    try {
      run('network', 'rm', name);
    } catch (error) {
      cleanupFailed = true;
      console.error(`Cleanup failed for ${name}: ${error.message}`);
    }
  }
  assert.equal(cleanupFailed, false, 'Disposable ingress resources must be removed');
}
console.log(summary);
