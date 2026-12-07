// Ringed rollout tool (ADR-046): manifest, gates, scoping, kill switch and the append-only
// feature_flag_changes record (migration 041).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import pg from 'pg';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { flagRuleRoles, releaseManifestSchema, unmetGates } from '../shared/release.js';
import {
  PilotRefused,
  manifest,
  parseArgs,
  runPilot,
  summary,
  type PilotOptions,
} from '../scripts/pilot.js';
import { metManifest, withTestFlags } from './fixtures/release.js';

const origin = 'http://127.0.0.1:5180';
const t1 = '00000000-0000-4000-8000-000000000106';
const t2 = '00000000-0000-4000-8000-000000000101';
let app: INestApplication, db: Database;

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
});
after(async () => {
  await app?.close();
});

const refusal = (fn: () => unknown, message: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof PilotRefused && message.test(e.message));
const audit = ['--operator', 'ops.test', '--reason', 'Release tool test run'];

/** Flag keys seeded by the migrations, read from the SQL files themselves. */
function migrationFlags() {
  const keys = new Set<string>();
  for (const file of readdirSync('server/migrations').filter((f) => f.endsWith('.sql'))) {
    const sql = readFileSync(`server/migrations/${file}`, 'utf8');
    // A statement ends at `);` at the end of a line; descriptions may contain `;`.
    for (const block of sql.matchAll(
      /INSERT INTO feature_flags\s*\(key,description\)\s*VALUES([\s\S]*?)\);\s*$/gm,
    ))
      for (const key of block[1].matchAll(/^\s*\(\s*'([a-z0-9][a-z0-9._-]+)'\s*,/gm))
        keys.add(key[1]);
  }
  return keys;
}

// ---------------------------------------------------------------- manifest

test('release manifest: rings 0-5 as planned, every gate open, flags exist in the migrations', async () => {
  assert.equal(releaseManifestSchema.safeParse(manifest).success, true);
  assert.deepEqual(
    manifest.rings.map((r) => [r.ring, r.scope, r.flags]),
    [
      [0, 'tenant', []],
      [1, 'role', ['admin.console', 'rules.config', 'ui.notifications', 'admin.settings']],
      [
        2,
        'tenant',
        [
          'agency.workspace',
          'insurer.workspace',
          'teletour.v2',
          'portal.border',
          'portal.hospital',
          'gov.dashboard',
        ],
      ],
      [
        3,
        'tenant',
        [
          'traveller.app',
          'traveller.signin',
          'pilot.analytics',
          'platform.uploads',
          'traveller.public-verify',
          'traveller.signin.google',
          'traveller.signin.microsoft',
          'traveller.signin.facebook',
          'traveller.signin.line',
          'traveller.signin.wechat',
        ],
      ],
      [
        4,
        'tenant',
        [
          'refund.cancel',
          'claims',
          'finance.console',
          'support.desk',
          'group.checkout',
          'bind.delegated',
        ],
      ],
      [5, 'tenant', ['gop', 'sos.desk', 'sos.live_alert']],
    ],
  );
  assert.deepEqual(manifest.rings[1].roles, ['staff', 'admin', 'finance']);
  for (const ring of manifest.rings)
    for (const gate of ring.gates) {
      assert.equal(gate.status, 'open', gate.id);
      assert.equal(gate.evidence, null, gate.id);
      assert.ok(gate.owner && gate.description, gate.id);
    }
  assert.deepEqual(manifest.rings[5].gates.find((g) => g.id === 'live-drill')?.flags, [
    'sos.live_alert',
  ]);
  // Version 2 gates (version 3 adds the staging waiver): hosting and staff sign-in before anything, Lao wording and SMS before the pilot.
  // Version 4 (ADR-054): the five traveller social sign-in flags join ring 2 with flag-scoped gates.
  // Version 5 (ADR-056): group tour insurance checkout joins ring 4 (money).
  // Version 6 (ADR-060): Admin Settings joins ring 1 (staff dogfood).
  // Version 7 (ADR-058): the government oversight dashboard joins ring 3 (partner portals).
  // Version 8 (ADR-034 amendment): issue after payment (bind.delegated) joins ring 4.
  // Version 9 (ADR-078, owner decision 7 December 2026): partner portals (ring 2) before the
  // traveller pilot (ring 3), so one agency, insurer and ministry office can start first.
  assert.equal(manifest.version, 9);
  const gateIds = (ring: number) => manifest.rings[ring].gates.map((g) => g.id);
  for (const id of ['hosting-contract', 'identity-broker']) assert.ok(gateIds(0).includes(id), id);
  for (const id of ['lao-wording', 'sms-gateway']) assert.ok(gateIds(3).includes(id), id);
  const outside = manifest.outsideRings.map((o) => o.flag);
  assert.deepEqual(outside, ['ui.portal-accent-band']);

  // Every manifest flag is seeded by a migration, and every seeded flag is placed somewhere.
  const seeded = migrationFlags();
  const listed = [...manifest.rings.flatMap((r) => r.flags), ...outside];
  assert.deepEqual(
    listed.filter((f) => !seeded.has(f)),
    [],
  );
  assert.deepEqual(
    [...seeded].filter((f) => !listed.includes(f)),
    [],
  );
  // The migrated database agrees, and every real flag is still off by default with no seed rule.
  const flags = (
    await db.pool.query<{ key: string; default_enabled: boolean }>(
      "SELECT key,default_enabled FROM feature_flags WHERE key NOT LIKE 'test.%'",
    )
  ).rows;
  assert.deepEqual(
    listed.filter((f) => !flags.some((r) => r.key === f)),
    [],
  );
  // Shipped dark: the column defaults to false and no migration seeds or sets a default on.
  // Read from the schema and the SQL, not the live rows: sign-in test files switch global
  // defaults on while they run (traveller.signin, traveller.signin.<provider>), in parallel.
  assert.equal(
    (
      await db.pool.query<{ d: string }>(
        `SELECT column_default AS d FROM information_schema.columns
         WHERE table_name='feature_flags' AND column_name='default_enabled'`,
      )
    ).rows[0].d,
    'false',
  );
  for (const file of readdirSync('server/migrations').filter((f) => f.endsWith('.sql')))
    assert.doesNotMatch(
      readFileSync(`server/migrations/${file}`, 'utf8'),
      /SET\s+default_enabled\s*=\s*true|INSERT INTO feature_flags\s*\([^)]*default_enabled/i,
      file,
    );
  // Role names the schema accepts match the feature_flag_rules CHECK.
  const check = (
    await db.pool.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conrelid='feature_flag_rules'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%role%customer%'`,
    )
  ).rows[0].def;
  assert.deepEqual(
    [...check.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort(),
    [...flagRuleRoles].sort(),
  );
});

test('release manifest: schema refuses evidence-free met gates, duplicates and role rings without roles', () => {
  const bad = (mutate: (m: typeof manifest) => void) => {
    const copy = structuredClone(manifest);
    mutate(copy);
    return releaseManifestSchema.safeParse(copy).success;
  };
  assert.equal(
    bad((m) => {
      m.rings[2].gates[0].status = 'met';
    }),
    false,
  );
  assert.equal(
    bad((m) => {
      m.rings[2].gates[0].evidence = 'https://example.invalid/x';
    }),
    false,
  );
  assert.equal(
    bad((m) => {
      m.rings[2].flags.push('traveller.app');
    }),
    false,
  );
  assert.equal(
    bad((m) => {
      delete m.rings[1].roles;
    }),
    false,
  );
  assert.equal(
    bad((m) => {
      m.rings[2].gates.push({ ...m.rings[1].gates[0] });
    }),
    false,
  );
  assert.equal(
    bad((m) => {
      m.rings[4].gates[0].flags = ['gop'];
    }),
    false,
  );
  assert.equal(
    bad(() => {}),
    true,
  );
});

// ---------------------------------------------------------------- gates and scoping

test('release gates: enable refused while a gate of the ring or a lower ring is open', () => {
  // The repository manifest: every gate open.
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--tenants', t1], {}),
    /Release gate\(s\) not met: ring 0 environment-contract/,
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1], {}),
    /Release gate/,
  );
  // Ring 2's own gates met, ring 0 still open: refused, naming only the lower ring.
  const ring2Only = metManifest(
    manifest.rings.filter((r) => r.ring !== 2).flatMap((r) => r.gates.map((g) => g.id)),
  );
  assert.throws(
    () => parseArgs(['enable', '--ring', '2', '--tenants', t1], {}, ring2Only),
    (e: Error) =>
      /ring 0 /.test(e.message) && /ring 1 /.test(e.message) && !/ring 2 /.test(e.message),
  );
  // One ring-1 gate open blocks ring 2 and ring 1, but not ring 0's gates being met.
  const oneOpen = metManifest(['notification-copy']);
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--tenants', t1], {}, oneOpen),
    /^Release gate\(s\) not met: ring 1 notification-copy\./,
  );
  refusal(
    () => parseArgs(['enable', '--ring', '1', '--roles', 'staff'], {}, oneOpen),
    /ring 1 notification-copy/,
  );
  // A higher ring's open gate never blocks a lower ring.
  const ring5Open = metManifest(manifest.rings[5].gates.map((g) => g.id));
  assert.deepEqual(
    parseArgs(['enable', '--ring', '4', '--tenants', t1], {}, ring5Open).flags,
    manifest.rings[4].flags,
  );
  assert.equal(unmetGates(ring5Open, ['claims']).length, 0);
  // ADR-078: the pilot agency, insurer and ministry office (ring 2) can start while every
  // traveller pilot gate (ring 3) is still open.
  const travellerOpen = metManifest(manifest.rings[3].gates.map((g) => g.id));
  assert.deepEqual(
    parseArgs(
      ['enable', '--flags', 'agency.workspace,insurer.workspace,gov.dashboard', '--tenants', t1],
      {},
      travellerOpen,
    ).flags,
    ['agency.workspace', 'insurer.workspace', 'gov.dashboard'],
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.app', '--tenants', t1], {}, travellerOpen),
    /^Release gate\(s\) not met: ring 3 /,
  );
  // Ring 0 holds gates only.
  refusal(() => parseArgs(['status', '--ring', '0'], {}), /no flags/);
  refusal(() => parseArgs(['enable', '--ring', '6', '--tenants', t1], {}), /--ring must be/);
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--flags', 'gop', '--tenants', t1], {}),
    /not in ring 2/,
  );
});

test('release gates: social sign-in gates guard only their provider flags (ADR-054)', () => {
  const providers = ['google', 'microsoft', 'facebook', 'line', 'wechat'];
  const all = providers.map((p) => `traveller.signin.${p}`);
  const ring3 = manifest.rings[3];
  const scoped = (id: string) => ring3.gates.find((g) => g.id === id)?.flags;
  for (const id of ['traveller-broker', 'social-consent-copy', 'privacy-notice-social'])
    assert.deepEqual(scoped(id), all, id);
  // Every ring-3 gate without a flag list is a pilot gate; every scoped one is a social gate.
  assert.equal(ring3.gates.filter((g) => g.flags).length, 11);
  const perProvider: Record<string, string[]> = {
    google: ['google-app-verified'],
    microsoft: ['microsoft-app-registered'],
    facebook: ['meta-business-verified', 'facebook-data-deletion'],
    line: ['line-token-proof', 'line-email-permission'],
    wechat: ['wechat-website-app-approved', 'wechat-identifier-proof'],
  };
  for (const [provider, ids] of Object.entries(perProvider))
    for (const id of ids) assert.deepEqual(scoped(id), [`traveller.signin.${provider}`], id);
  const shared = ['traveller-broker', 'social-consent-copy', 'privacy-notice-social'];
  const social = [...shared, ...Object.values(perProvider).flat()];
  // Social gates open: the pilot flags of ring 3 can still be switched on...
  const socialOpen = metManifest(social);
  for (const flag of ['traveller.app', 'traveller.signin', 'pilot.analytics'])
    assert.equal(
      parseArgs(['enable', '--flags', flag, '--tenants', t1], {}, socialOpen).flags[0],
      flag,
    );
  // ...but no provider flag.
  for (const flag of all)
    refusal(
      () => parseArgs(['enable', '--flags', flag, '--tenants', t1], {}, socialOpen),
      /Release gate\(s\) not met: ring 3 /,
    );
  // One provider's open gate blocks only that provider.
  const lineOpen = metManifest(['line-token-proof']);
  assert.deepEqual(
    parseArgs(
      ['enable', '--flags', 'traveller.signin.google,traveller.signin.wechat', '--tenants', t1],
      {},
      lineOpen,
    ).flags,
    ['traveller.signin.google', 'traveller.signin.wechat'],
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'traveller.signin.line', '--tenants', t1], {}, lineOpen),
    /^Release gate\(s\) not met: ring 3 line-token-proof\./,
  );
  assert.deepEqual(
    unmetGates(metManifest(['facebook-data-deletion']), ['traveller.signin.facebook']).map(
      (u) => u.gate.id,
    ),
    ['facebook-data-deletion'],
  );
  // A shared gate blocks every provider and nothing else.
  const sharedOpen = metManifest(['privacy-notice-social']);
  for (const flag of all)
    assert.deepEqual(
      unmetGates(sharedOpen, [flag]).map((u) => u.gate.id),
      ['privacy-notice-social'],
    );
  assert.deepEqual(unmetGates(sharedOpen, ['traveller.app']), []);
});

test('release gates: sos.live_alert also needs the ring-5 live drill', () => {
  const noDrill = metManifest(['live-drill']);
  assert.deepEqual(
    parseArgs(['enable', '--flags', 'gop,sos.desk', '--tenants', t1], {}, noDrill).flags,
    ['gop', 'sos.desk'],
  );
  refusal(
    () => parseArgs(['enable', '--flags', 'sos.live_alert', '--tenants', t1], {}, noDrill),
    /^Release gate\(s\) not met: ring 5 live-drill\./,
  );
  refusal(
    () => parseArgs(['enable', '--ring', '5', '--tenants', t1], {}, noDrill),
    /ring 5 live-drill/,
  );
  assert.deepEqual(parseArgs(['enable', '--ring', '5', '--tenants', t1], {}, metManifest()).flags, [
    'gop',
    'sos.desk',
    'sos.live_alert',
  ]);
});

test('release scoping: role rules only for a role-scoped ring and its listed roles', () => {
  const met = metManifest();
  const staff = parseArgs(['enable', '--ring', '1', '--roles', 'staff,admin'], {}, met);
  assert.deepEqual([staff.roles, staff.tenants], [['staff', 'admin'], []]);
  assert.deepEqual(
    parseArgs(['enable', '--ring', '1', '--roles', 'finance', '--tenants', t1], {}, met).tenants,
    [t1],
  );
  refusal(
    () => parseArgs(['enable', '--ring', '1', '--roles', 'customer'], {}, met),
    /not listed for this ring: customer/,
  );
  refusal(() => parseArgs(['enable', '--ring', '1', '--tenants', t1], {}, met), /role-scoped/);
  refusal(() => parseArgs(['enable', '--ring', '1', '--roles', 'root'], {}, met), /Unknown role/);
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--tenants', t1, '--roles', 'customer'], {}, met),
    /only for a ring the manifest scopes by role/,
  );
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--roles', 'customer'], {}, met),
    /only for a ring the manifest scopes by role/,
  );
  refusal(
    () =>
      parseArgs(['enable', '--flags', 'admin.console,traveller.app', '--roles', 'staff'], {}, met),
    /different scopes/,
  );
  // Tenant cohorts keep the caps.
  const many = Array.from({ length: 61 }, () => randomUUID());
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--tenants', many.join(',')], {}, met),
    /cohort cap of 60/,
  );
  refusal(
    () => parseArgs(['enable', '--ring', '2', '--tenants', t1, '--max', '501'], {}, met),
    /--max/,
  );
});

test('release kill switch: disable is never gated and --apply needs an operator and reason', () => {
  // Every gate open in the repository manifest; disabling still parses.
  for (const args of [
    ['disable', '--ring', '5', '--all'],
    ['disable', '--ring', '2', '--tenants', `${t1},${t2}`],
    ['disable', '--ring', '1', '--roles', 'staff'],
    ['disable', '--flags', 'sos.live_alert', '--all', ...audit, '--apply'],
  ])
    assert.equal(parseArgs(args, {}).command, 'disable');
  refusal(() => parseArgs(['disable', '--ring', '5', '--all', '--apply'], {}), /--operator/);
  refusal(
    () => parseArgs(['disable', '--ring', '5', '--all', '--operator', 'ops.test', '--apply'], {}),
    /--operator/,
  );
  refusal(
    () =>
      parseArgs(
        [
          'disable',
          '--ring',
          '5',
          '--all',
          '--operator',
          'ops.test',
          '--reason',
          'short',
          '--apply',
        ],
        {},
      ),
    /10-500/,
  );
  refusal(
    () =>
      parseArgs(
        ['disable', '--ring', '5', '--all', '--operator', 'x', '--reason', 'long enough reason'],
        {},
      ),
    /--operator must be/,
  );
  refusal(() => parseArgs(['disable', '--ring', '5'], {}), /--all/);
  refusal(() => parseArgs(['enable', '--ring', '5', '--all'], {}), /only for disable/);
  refusal(
    () => parseArgs(['disable', '--ring', '5', '--all', '--tenants', t1], {}),
    /do not combine/,
  );
  // Production guard unchanged for the kill switch too.
  const prod = { NODE_ENV: 'production', ETRAVEL_ENVIRONMENT: 'pilot-vte' };
  refusal(() => parseArgs(['disable', '--ring', '5', '--all'], prod), /production/);
  assert.equal(
    parseArgs(
      [
        'disable',
        '--ring',
        '5',
        '--all',
        '--i-understand-production',
        '--environment',
        'pilot-vte',
      ],
      prod,
    ).environment,
    'pilot-vte',
  );
});

test('release CLI: a gate refusal exits 2 before any database connection', async () => {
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
          '--ring',
          '2',
          '--tenants',
          t1,
          ...audit,
          '--apply',
        ],
        {
          env: {
            ...process.env,
            NODE_ENV: 'test',
            DATABASE_URL: `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel`,
          },
          timeout: 10000,
        },
      ),
      (error: { code?: number; stderr?: string }) =>
        error.code === 2 && String(error.stderr).includes('Refused: Release gate(s) not met'),
    );
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ---------------------------------------------------------------- audit record

test('release audit: each written rule leaves one change row in the same transaction', async () => {
  const id = randomUUID().slice(0, 8);
  const tenantFlag = `test.ring-tenant-${id}`;
  const roleFlag = `test.ring-role-${id}`;
  const tenantRings = withTestFlags(2, [tenantFlag]);
  const roleRings = withTestFlags(1, [roleFlag]);
  const tenants = [randomUUID(), randomUUID(), randomUUID()];
  for (const key of [tenantFlag, roleFlag])
    await db.pool.query("INSERT INTO feature_flags(key,description) VALUES($1,'release test')", [
      key,
    ]);
  for (const t of tenants)
    await db.pool.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Release test','individual')",
      [t],
    );
  const client = new pg.Client({ connectionString: loadConfig().databaseUrl });
  await client.connect();
  const rules = async (flag: string) =>
    (
      await db.pool.query(
        'SELECT tenant_id::text AS tenant,role,enabled FROM feature_flag_rules WHERE flag_key=$1 ORDER BY tenant_id,role',
        [flag],
      )
    ).rows;
  const changes = async (flag: string) =>
    (
      await db.pool.query(
        `SELECT run_id,tenant_id::text AS tenant,role,enabled_before,enabled_after,ring,manifest_version,
          operator,reason,environment FROM feature_flag_changes WHERE flag_key=$1 ORDER BY created_at,tenant_id`,
        [flag],
      )
    ).rows;
  const tenantArgs = (command: string, list: string[], apply: boolean, extra: string[] = []) =>
    parseArgs(
      [
        command,
        '--flags',
        tenantFlag,
        '--tenants',
        list.join(','),
        ...extra,
        ...(apply ? [...audit, '--apply'] : []),
      ],
      { ETRAVEL_ENVIRONMENT: 'local-test' },
      tenantRings,
    );
  try {
    // Dry run: nothing written, no change row.
    const dry = await runPilot(client, tenantArgs('enable', tenants.slice(0, 2), false));
    assert.equal(dry.written, 0);
    assert.equal((await rules(tenantFlag)).length, 0);
    assert.equal((await changes(tenantFlag)).length, 0);

    // Apply: two rules, two change rows sharing one run id.
    const applied = await runPilot(client, tenantArgs('enable', tenants.slice(0, 2), true));
    assert.equal(applied.written, 2);
    const first = await changes(tenantFlag);
    assert.equal(first.length, 2);
    assert.equal(first[0].run_id, first[1].run_id);
    for (const row of first)
      assert.deepEqual(
        [
          row.role,
          row.enabled_before,
          row.enabled_after,
          row.ring,
          row.manifest_version,
          row.operator,
          row.reason,
          row.environment,
        ],
        [null, null, true, 2, manifest.version, 'ops.test', 'Release tool test run', 'local-test'],
      );

    // Re-run: nothing changes, no change row.
    assert.equal(
      (await runPilot(client, tenantArgs('enable', tenants.slice(0, 2), true))).written,
      0,
    );
    assert.equal((await changes(tenantFlag)).length, 2);

    // A refused run (cohort cap) writes neither rules nor change rows.
    await assert.rejects(
      runPilot(client, tenantArgs('enable', [tenants[2]], true, ['--max', '2'])),
      /over the cap of 2/,
    );
    assert.equal((await rules(tenantFlag)).length, 2);
    assert.equal((await changes(tenantFlag)).length, 2);

    // Atomic: if the change row cannot be written, the rule write rolls back with it.
    const broken: PilotOptions = {
      ...tenantArgs('enable', [tenants[2]], true),
      reason: 'too short',
    };
    await assert.rejects(runPilot(client, broken), /check constraint/);
    assert.equal((await rules(tenantFlag)).length, 2, 'no rule without its change row');
    assert.equal((await changes(tenantFlag)).length, 2);

    // Role-scoped ring: a role-wide rule with its change row.
    await runPilot(
      client,
      parseArgs(
        ['enable', '--flags', roleFlag, '--roles', 'staff', ...audit, '--apply'],
        {},
        roleRings,
      ),
    );
    assert.deepEqual(await rules(roleFlag), [{ tenant: null, role: 'staff', enabled: true }]);
    assert.deepEqual(
      (await changes(roleFlag)).map((c) => [c.tenant, c.role, c.ring, c.enabled_after]),
      [[null, 'staff', 1, true]],
    );

    // Kill switch with every gate open again: --all turns every enabled rule off.
    const openRings = withTestFlags(2, [tenantFlag], false);
    assert.ok(unmetGates(openRings, [tenantFlag]).length > 0);
    const off = await runPilot(
      client,
      parseArgs(['disable', '--flags', tenantFlag, '--all', ...audit, '--apply'], {}, openRings),
    );
    assert.equal(off.written, 2);
    assert.deepEqual(
      (await rules(tenantFlag)).map((r) => r.enabled),
      [false, false],
    );
    const killed = (await changes(tenantFlag)).slice(2);
    assert.deepEqual(
      killed.map((c) => [c.enabled_before, c.enabled_after]),
      [
        [true, false],
        [true, false],
      ],
    );
    // ...and the role ring's kill switch works the same way.
    await runPilot(
      client,
      parseArgs(
        ['disable', '--flags', roleFlag, '--all', ...audit, '--apply'],
        {},
        withTestFlags(1, [roleFlag], false),
      ),
    );
    assert.deepEqual(await rules(roleFlag), [{ tenant: null, role: 'staff', enabled: false }]);

    // Status shows rules, gates and the last changes.
    const statusOptions = parseArgs(
      ['status', '--flags', tenantFlag, '--limit', '3'],
      {},
      openRings,
    );
    const status = await runPilot(client, statusOptions);
    assert.equal(status.plan.changes?.length, 3);
    const text = summary(statusOptions, status.plan, 0, openRings);
    assert.match(text, /Ring 2 Partner portals/);
    assert.match(text, /Enable blocked by \d+ open gate/);
    assert.match(text, /ops\.test .* true -> false: Release tool test run/);

    // The record is append-only: no update, delete or truncate, even for the owner.
    for (const sql of [
      'UPDATE feature_flag_changes SET reason=reason WHERE flag_key=$1',
      'DELETE FROM feature_flag_changes WHERE flag_key=$1',
    ])
      await assert.rejects(db.pool.query(sql, [tenantFlag]), /Immutable record/);
    await assert.rejects(db.pool.query('TRUNCATE feature_flag_changes'), /Immutable record/);
    // The runtime role cannot read or write it.
    for (const sql of [
      'SELECT * FROM feature_flag_changes',
      `INSERT INTO feature_flag_changes(id,run_id,flag_key,role,enabled_after,operator,reason,environment)
       VALUES(gen_random_uuid(),gen_random_uuid(),'traveller.app','customer',true,'x1','runtime attempt','x')`,
    ])
      await assert.rejects(
        db.tx({ userId: '00000000-0000-4000-8000-000000000006', tenantId: t1 }, (c) =>
          c.query(sql),
        ),
        /permission denied/,
        sql,
      );
  } finally {
    await client.end();
    await db.pool.query('DELETE FROM feature_flags WHERE key = ANY($1)', [[tenantFlag, roleFlag]]);
    await db.pool.query('DELETE FROM organisations WHERE id = ANY($1)', [tenants]);
  }
});
