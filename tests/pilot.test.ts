import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import request from 'supertest';
import pg from 'pg';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { EventLimiter, Pseudonymiser } from '../server/pilot.js';
import {
  PilotRefused,
  defaultMaxTenants,
  manifest,
  parseArgs,
  pilotFlags,
  runPilot,
  summary,
} from '../scripts/pilot.js';
import { eventForRoute, viewportClass } from '../src/pilot.js';
import { metManifest, withTestFlags } from './fixtures/release.js';
import { releaseManifestSchema, unmetGates } from '../shared/release.js';
import { installabilityFailures, pages, slow3g } from '../scripts/lighthouse.js';

const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenantA = '00000000-0000-4000-8000-000000000106'; // Dao, customer
const tenantMali = '00000000-0000-4000-8000-000000000101'; // Mali, customer
const tenantOps = '00000000-0000-4000-8000-000000000102'; // Phet, preparer
let app: INestApplication, db: Database;
const flagRules: string[] = [];

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const tenant of [tenantA, tenantOps]) {
    const id = randomUUID();
    flagRules.push(id);
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'pilot.analytics',$2,true)",
      [id, tenant],
    );
  }
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id = ANY($1)', [flagRules]);
  await app?.close();
});

async function actor(n: number, tenant?: string) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(n) })
    .expect(201);
  const me = agent.get('/api/v1/me');
  if (tenant) me.set('X-Tenant-ID', tenant);
  const { body } = await me.expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string };
}
const post = (a: Awaited<ReturnType<typeof actor>>, body: unknown, tenant = a.tenant) =>
  a.agent
    .post('/api/v1/events')
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', tenant)
    .send(body as object);
const count = async (tenant: string) =>
  Number(
    (await db.pool.query('SELECT count(*) FROM pilot_events WHERE tenant_id=$1', [tenant])).rows[0]
      .count,
  );

// ---------------------------------------------------------------- funnel analytics API

test('pilot events: allow-listed events land pseudonymised and tenant-scoped', async () => {
  const dao = await actor(6);
  const before = await count(tenantA);
  await post(dao, {
    events: [
      { name: 'app_opened', props: { lang: 'lo', online: true, standalone: false } },
      { name: 'trip_started', props: { tab: 'trips', viewport: 'phone' } },
      { name: 'quote_viewed', props: { travellers: 3, elapsed_s: 42 } },
    ],
  }).expect(204);
  assert.equal(await count(tenantA), before + 3);
  const rows = (
    await db.pool.query(
      'SELECT actor_hash,event,props FROM pilot_events WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 3',
      [tenantA],
    )
  ).rows;
  const expected = new Pseudonymiser(loadConfig().key).actor(user(6));
  for (const row of rows) {
    assert.equal(row.actor_hash, expected);
    assert.ok(!row.actor_hash.includes(user(6)), 'raw user id must not be stored');
  }
  assert.deepEqual(rows.map((r) => r.event).sort(), ['app_opened', 'quote_viewed', 'trip_started']);
});

test('pilot events: unknown names and PII-shaped or free-text props are rejected', async () => {
  const dao = await actor(6);
  const before = await count(tenantA);
  const bad: unknown[] = [
    { events: [{ name: 'page_view' }] },
    { events: [{ name: 'app_opened', props: { name: 'Somchai Synthetic' } }] },
    { events: [{ name: 'app_opened', props: { documentNumber: 'TEST-123' } }] },
    { events: [{ name: 'app_opened', props: { phone: '+856 20 0000 0000' } }] },
    { events: [{ name: 'hospital_list_opened', props: { lat: 17.97, lng: 102.6 } }] },
    { events: [{ name: 'app_opened', props: { lang: 'Somchai' } }] },
    { events: [{ name: 'quote_viewed', props: { travellers: '3' } }] },
    { events: [{ name: 'quote_viewed', props: { travellers: 3.5 } }] },
    { events: [{ name: 'quote_viewed', props: { travellers: 51 } }] },
    { events: [{ name: 'app_opened', props: { tab: 'home', note: 'free text' } }] },
    { events: [{ name: 'app_opened', userId: user(6) }] },
    { events: [] },
    { events: Array.from({ length: 21 }, () => ({ name: 'app_opened' })) },
    { events: [{ name: 'app_opened' }], extra: true },
  ];
  for (const body of bad) await post(dao, body).expect(400);
  assert.equal(await count(tenantA), before, 'a rejected batch stores nothing');
  // The database refuses the same shapes even if the API check were bypassed.
  await assert.rejects(
    db.tx({ userId: user(6), tenantId: tenantA }, (c) =>
      c.query(
        `INSERT INTO pilot_events(tenant_id,actor_hash,event,props) VALUES($1,$2,'app_opened','{"name":"x"}')`,
        [tenantA, 'a'.repeat(64)],
      ),
    ),
    /check constraint/,
  );
});

test('pilot events: flag off answers 204 and stores nothing', async () => {
  const mali = await actor(1, tenantMali);
  const before = await count(tenantMali);
  await post(mali, { events: [{ name: 'app_opened' }] }).expect(204);
  // Silently disabled: even an invalid batch is not inspected while the flag is off.
  await post(mali, { events: [{ name: 'page_view' }] }).expect(204);
  assert.equal(await count(tenantMali), before);
});

test('pilot events: no cross-tenant insert, no runtime SELECT, auth and CSRF required', async () => {
  const dao = await actor(6);
  const beforeMali = await count(tenantMali);
  // A tenant the actor does not belong to is refused before anything is written.
  await post(dao, { events: [{ name: 'app_opened' }] }, tenantMali).expect(403);
  // A body tenant never overrides the header-selected, membership-checked tenant.
  const beforeA = await count(tenantA);
  await post(dao, { events: [{ name: 'app_opened' }], tenantId: tenantMali }).expect(204);
  assert.equal(await count(tenantMali), beforeMali);
  assert.equal(await count(tenantA), beforeA + 1);
  // RLS: the runtime role can append only in the selected tenant where it is a member.
  const hash = 'b'.repeat(64);
  await assert.rejects(
    db.tx({ userId: user(6), tenantId: tenantA }, (c) =>
      c.query("INSERT INTO pilot_events(tenant_id,actor_hash,event) VALUES($1,$2,'app_opened')", [
        tenantMali,
        hash,
      ]),
    ),
    /row-level security/,
  );
  await assert.rejects(
    db.tx({ userId: user(6), tenantId: tenantMali }, (c) =>
      c.query("INSERT INTO pilot_events(tenant_id,actor_hash,event) VALUES($1,$2,'app_opened')", [
        tenantMali,
        hash,
      ]),
    ),
    /row-level security/,
  );
  for (const sql of [
    'SELECT * FROM pilot_events',
    'UPDATE pilot_events SET event=event',
    'DELETE FROM pilot_events',
    'SELECT pilot_events_purge()',
  ])
    await assert.rejects(
      db.tx({ userId: user(6), tenantId: tenantA }, (c) => c.query(sql)),
      /permission denied/,
      sql,
    );
  // Signed out → 401; signed in without CSRF → 403.
  await request(app.getHttpServer())
    .post('/api/v1/events')
    .set('Origin', origin)
    .send({ events: [{ name: 'app_opened' }] })
    .expect(401);
  await dao.agent
    .post('/api/v1/events')
    .set('Origin', origin)
    .send({ events: [{ name: 'app_opened' }] })
    .expect(403);
  // A sendBeacon-style request carries CSRF and tenant in the body instead of headers.
  await dao.agent
    .post('/api/v1/events')
    .set('Origin', origin)
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ events: [{ name: 'sos_opened' }], csrf: dao.csrf, tenantId: tenantA }))
    .expect(204);
  assert.equal(await count(tenantA), beforeA + 2);
});

test('pilot events: per-actor budget answers 429 and stores nothing past it', async () => {
  const phet = await actor(7);
  assert.equal(phet.tenant, tenantOps);
  const batch = { events: Array.from({ length: 20 }, () => ({ name: 'app_opened' })) };
  const before = await count(tenantOps);
  for (let i = 0; i < 3; i++) await post(phet, batch).expect(204);
  const limited = await post(phet, batch).expect(429);
  assert.equal(limited.body.error.code, 'RATE_LIMIT');
  assert.equal(await count(tenantOps), before + 60);
  const limiter = new EventLimiter(5, 1000);
  assert.ok(limiter.take('x', 5, 0));
  assert.ok(!limiter.take('x', 1, 10));
  assert.ok(limiter.take('x', 1, 1001), 'the window resets');
});

test('pilot events: retention purge removes only rows older than the window', async () => {
  const hash = 'c'.repeat(64);
  await db.pool.query(
    `INSERT INTO pilot_events(tenant_id,actor_hash,event,created_at) VALUES
     ($1,$2,'help_opened',now()-interval '91 days'),($1,$2,'help_opened',now()-interval '89 days')`,
    [tenantMali, hash],
  );
  const removed = Number((await db.pool.query('SELECT pilot_events_purge() AS n')).rows[0].n);
  assert.ok(removed >= 1);
  const left = (
    await db.pool.query('SELECT created_at FROM pilot_events WHERE actor_hash=$1', [hash])
  ).rows;
  assert.equal(left.length, 1);
  await assert.rejects(db.pool.query("SELECT pilot_events_purge(interval '1 hour')"), /one day/);
  await db.pool.query('DELETE FROM pilot_events WHERE actor_hash=$1', [hash]);
});

test('traveller routes map to funnel events; unknown routes emit nothing', () => {
  assert.equal(eventForRoute('new', true), 'trip_started');
  assert.equal(eventForRoute('sos', true), 'sos_opened');
  assert.equal(eventForRoute('hospitals', true), 'hospital_list_opened');
  assert.equal(eventForRoute('wallet', true), 'wallet_opened');
  assert.equal(eventForRoute('wallet', false), 'wallet_opened_offline');
  assert.equal(eventForRoute('home', true), null);
  assert.equal(eventForRoute('case/123', true), null);
  assert.equal(viewportClass(390), 'phone');
  assert.equal(viewportClass(800), 'tablet');
  assert.equal(viewportClass(1440), 'desktop');
});

// ---------------------------------------------------------------- pilot cohort CLI

const t1 = '00000000-0000-4000-8000-000000000106';
const t2 = '00000000-0000-4000-8000-000000000101';
const refusal = (fn: () => unknown, message: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof PilotRefused && message.test(e.message));

// The repository manifest keeps every gate open (ADR-046); these tests use a copy with gates met.
const met = metManifest();

test('pilot CLI: dry run by default, explicit apply, unknown flags and bad ids refused', () => {
  const dry = parseArgs(
    ['enable', '--flags', 'traveller.app', '--tenants', `${t1},${t2},${t1}`],
    {},
    met,
  );
  assert.equal(dry.apply, false);
  assert.deepEqual(dry.tenants, [t1, t2], 'duplicates collapse');
  assert.equal(dry.max, defaultMaxTenants);
  assert.equal(
    parseArgs(
      [
        'enable',
        '--flags=traveller.app',
        `--tenants=${t1}`,
        '--operator=ops.test',
        '--reason=Pilot cohort test',
        '--apply',
      ],
      {},
      met,
    ).apply,
    true,
  );
  // The allow-list is the flags of the manifest rings (release/rings.json).
  assert.ok(pilotFlags.includes('traveller.app') && pilotFlags.includes('pilot.analytics'));
  assert.ok(pilotFlags.includes('traveller.signin'));
  assert.ok(pilotFlags.includes('traveller.public-verify'));
  refusal(
    () => parseArgs(['enable', '--flags', 'ui.portal-accent-band', '--tenants', t1], {}, met),
    /Unknown pilot flag/,
  );
  // ui.notifications is in the role-scoped staff ring: a tenant cohort alone is refused.
  refusal(
    () => parseArgs(['enable', '--flags', 'ui.notifications', '--tenants', t1], {}, met),
    /role-scoped: name --roles/,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', 'everyone'], {}, met),
    /Not a tenant id/,
  );
  refusal(() => parseArgs(['enable', '--flags', 'traveller.app'], {}, met), /Name the cohort/);
  refusal(() => parseArgs(['enable', '--tenants', t1], {}, met), /at least one flag/);
  refusal(
    () =>
      parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1, '--apply', '--dry-run']),
    /Choose/,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1, '--role', 'customer']),
    /Unknown option/,
  );
  refusal(() => parseArgs(['wipe']), /Usage/);
  // Ring flags beyond the original two are accepted once their gates are met.
  assert.deepEqual(
    parseArgs(['enable', '--flags', 'traveller.signin', '--tenants', t1], {}, met).flags,
    ['traveller.signin'],
  );
  // A tenants file allows comments and blank lines.
  const fromFile = parseArgs(
    ['disable', '--flags', 'traveller.app', '--tenants-file', 'cohort.txt'],
    {},
    undefined,
    () => `# pilot cohort\n${t1}  # Dao\n\n${t2.toUpperCase()}\n`,
  );
  assert.deepEqual(fromFile.tenants, [t1, t2]);
});

test('pilot CLI: cohort cap and production guard', () => {
  const many = Array.from(
    { length: 61 },
    (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', many.join(',')], {}, met),
    /exceed the cohort cap of 60/,
  );
  assert.equal(
    parseArgs(
      ['enable', '--flags', 'traveller.app', '--tenants', many.join(','), '--max', '61'],
      {},
      met,
    ).max,
    61,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1, '--max', '0']),
    /--max/,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1, '--max', '9999']),
    /--max/,
  );
  // Disabling a large cohort (rollback) is never capped.
  assert.equal(
    parseArgs(['disable', '--flags', 'traveller.app', '--tenants', many.join(',')]).tenants.length,
    61,
  );
  const args = ['enable', '--flags', 'traveller.app', '--tenants', t1];
  const prod = { NODE_ENV: 'production', ETRAVEL_ENVIRONMENT: 'pilot-vte' };
  refusal(() => parseArgs(args, prod), /production/);
  refusal(() => parseArgs([...args, '--i-understand-production'], prod), /production/);
  refusal(() => parseArgs([...args, '--environment', 'pilot-vte'], prod), /production/);
  refusal(
    () => parseArgs([...args, '--i-understand-production', '--environment', 'staging'], prod),
    /production/,
  );
  refusal(
    () =>
      parseArgs([...args, '--i-understand-production', '--environment', 'pilot-vte'], {
        NODE_ENV: 'production',
      }),
    /production/,
  );
  assert.equal(
    parseArgs([...args, '--i-understand-production', '--environment', 'pilot-vte'], prod, met)
      .tenants[0],
    t1,
  );
  // With every guard passed, the repository manifest's open gates still refuse the enable.
  refusal(
    () => parseArgs([...args, '--i-understand-production', '--environment', 'pilot-vte'], prod),
    /Release gate\(s\) not met/,
  );
});

test('release gates: kill-switch rehearsal is waived on confirmed staging only, never elsewhere', () => {
  const ring1 = ['enable', '--flags', 'ui.notifications', '--roles', 'staff'];
  const confirm = ['--i-understand-production', '--environment'];
  // Every gate met except the rehearsal, which cannot be rehearsed before something is on.
  const almost = metManifest(['kill-switch-rehearsal']);
  const staging = { NODE_ENV: 'production', ETRAVEL_ENVIRONMENT: 'staging' };
  const options = parseArgs([...ring1, ...confirm, 'staging'], staging, almost);
  assert.equal(options.gateEnvironment, 'staging');
  assert.deepEqual(options.flags, ['ui.notifications']);
  // Production (any other confirmed environment) still needs it.
  refusal(
    () =>
      parseArgs(
        [...ring1, ...confirm, 'pilot-vte'],
        { NODE_ENV: 'production', ETRAVEL_ENVIRONMENT: 'pilot-vte' },
        almost,
      ),
    /ring 0 kill-switch-rehearsal/,
  );
  // A local run that only claims staging gets no waiver.
  refusal(
    () =>
      parseArgs([...ring1, '--environment', 'staging'], { ETRAVEL_ENVIRONMENT: 'staging' }, almost),
    /ring 0 kill-switch-rehearsal/,
  );
  // The waiver covers only that gate: another open gate still refuses on staging.
  refusal(
    () =>
      parseArgs(
        [...ring1, ...confirm, 'staging'],
        staging,
        metManifest(['kill-switch-rehearsal', 'monitoring']),
      ),
    /Release gate\(s\) not met: ring 0 monitoring\./,
  );
  assert.equal(unmetGates(almost, ['ui.notifications'], 'staging').length, 0);
  assert.deepEqual(
    unmetGates(almost, ['ui.notifications'], 'production').map((u) => u.gate.id),
    ['kill-switch-rehearsal'],
  );
  // The schema accepts only staging as a waiver environment.
  const bad = structuredClone(manifest) as unknown as {
    rings: { gates: { waivedIn?: string[] }[] }[];
  };
  bad.rings[0].gates[0].waivedIn = ['production'];
  assert.equal(releaseManifestSchema.safeParse(bad).success, false);
});

test('pilot CLI: production refusal happens before any database connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    await assert.rejects(
      promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/pilot.ts',
          'enable',
          '--flags',
          'traveller.app',
          '--tenants',
          t1,
          '--apply',
        ],
        {
          env: {
            ...process.env,
            NODE_ENV: 'production',
            DATABASE_URL: `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel`,
          },
          timeout: 10000,
        },
      ),
      (error: { code?: number; stderr?: string }) =>
        error.code === 2 && String(error.stderr).includes('Refused: NODE_ENV=production'),
    );
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('pilot CLI: idempotent tenant-scoped writes, dry run writes nothing, cap counts the cohort', async () => {
  const flag = `test.pilot-${randomUUID().slice(0, 8)}`;
  const allowed = withTestFlags(2, [flag, 'test.absent']);
  const tenants = [randomUUID(), randomUUID(), randomUUID()];
  await db.pool.query("INSERT INTO feature_flags(key,description) VALUES($1,'pilot CLI test')", [
    flag,
  ]);
  for (const id of tenants)
    await db.pool.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Pilot test','individual')",
      [id],
    );
  const client = new pg.Client({ connectionString: loadConfig().databaseUrl });
  await client.connect();
  const rules = async () =>
    (
      await db.pool.query(
        'SELECT tenant_id::text AS tenant,role,enabled,updated_at FROM feature_flag_rules WHERE flag_key=$1 ORDER BY tenant_id',
        [flag],
      )
    ).rows;
  const opts = (
    command: 'enable' | 'disable' | 'status',
    list: string[],
    apply: boolean,
    max = 60,
  ) =>
    parseArgs(
      [
        command,
        '--flags',
        flag,
        '--tenants',
        list.join(','),
        '--max',
        String(max),
        ...(apply ? ['--operator', 'ops.test', '--reason', 'pilot CLI test', '--apply'] : []),
      ],
      {},
      allowed,
    );
  try {
    const dry = await runPilot(client, opts('enable', tenants.slice(0, 2), false));
    assert.equal(dry.written, 0);
    assert.deepEqual(
      dry.plan.rows.map((r) => r.action),
      ['create', 'create'],
    );
    assert.match(summary(opts('enable', tenants.slice(0, 2), false), dry.plan, 0), /DRY RUN/);
    assert.equal((await rules()).length, 0, 'a dry run writes nothing');

    const applied = await runPilot(client, opts('enable', tenants.slice(0, 2), true));
    assert.equal(applied.written, 2);
    const first = await rules();
    assert.deepEqual(
      first.map((r) => [r.role, r.enabled]),
      [
        [null, true],
        [null, true],
      ],
    );
    assert.ok(
      first.every((r) => tenants.includes(r.tenant)),
      'only tenant-scoped rules',
    );

    const again = await runPilot(client, opts('enable', tenants.slice(0, 2), true));
    assert.equal(again.written, 0);
    assert.deepEqual(
      again.plan.rows.map((r) => r.action),
      ['unchanged', 'unchanged'],
    );
    assert.deepEqual(
      (await rules()).map((r) => String(r.updated_at)),
      first.map((r) => String(r.updated_at)),
    );

    // Two already on + one more would be three: over a cap of two.
    await assert.rejects(
      runPilot(client, opts('enable', [tenants[2]], true, 2)),
      /over the cap of 2/,
    );
    assert.equal((await rules()).length, 2, 'a refused run writes nothing');

    const off = await runPilot(client, opts('disable', [tenants[0]], true));
    assert.equal(off.written, 1);
    assert.deepEqual(off.plan.cohortAfter, { [flag]: 1 });
    assert.deepEqual((await rules()).map((r) => r.enabled).sort(), [false, true]);
    const status = await runPilot(client, parseArgs(['status', '--flags', flag], {}, allowed));
    assert.equal(status.plan.status?.length, 2);

    await assert.rejects(runPilot(client, opts('enable', [randomUUID()], true)), /Unknown tenant/);
    await assert.rejects(
      runPilot(
        client,
        parseArgs(['enable', '--flags', 'test.absent', '--tenants', tenants[0]], {}, allowed),
      ),
      /not defined in this database/,
    );
  } finally {
    await client.end();
    await db.pool.query('DELETE FROM feature_flags WHERE key=$1', [flag]);
    await db.pool.query('DELETE FROM organisations WHERE id = ANY($1)', [tenants]);
  }
});

test('Lighthouse audits the signed-in traveller app and ignores only the incognito install note', () => {
  assert.ok(pages.includes('/app'));
  assert.equal(slow3g.limitMs, 5000);
  assert.deepEqual(installabilityFailures([{ errorId: 'in-incognito' }]), []);
  assert.deepEqual(
    installabilityFailures([{ errorId: 'in-incognito' }, { errorId: 'no-manifest' }]),
    ['no-manifest'],
  );
});
