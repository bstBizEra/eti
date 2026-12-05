import 'dotenv/config';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { contentHash, decrypt, encrypt } from '../server/domain.js';
import { applicationSchema } from '../shared/contracts.js';

const config = loadConfig(),
  source = new URL(config.databaseUrl);
const disposable =
  process.env.NODE_ENV === 'test' && /^\/etravel_check_\d+_[0-9a-f]+$/.test(source.pathname);
// Staging drill (ADR-049): run by an operator against the synthetic-only staging cluster with
// the migrator identity. Read-only on the source; the copy is a disposable database on the same
// cluster that is dropped afterwards. Never production: config.production refuses below.
const staging = process.env.RESTORE_DRILL_TARGET === 'staging';
if (staging) {
  if (
    config.production ||
    process.env.ETRAVEL_ENVIRONMENT !== 'staging' ||
    ['127.0.0.1', 'localhost'].includes(source.hostname) ||
    source.pathname !== '/etravel' ||
    source.searchParams.get('sslmode') !== 'verify-full' ||
    !source.searchParams.get('sslrootcert')
  )
    throw new Error(
      'Staging restore drill requires ETRAVEL_ENVIRONMENT=staging, NODE_ENV other than production and a DATABASE_URL for the etravel database with sslmode=verify-full and sslrootcert.',
    );
} else if (
  config.production ||
  source.hostname !== '127.0.0.1' ||
  (!disposable && (source.port !== '55438' || source.pathname !== '/etravel'))
)
  throw new Error('Restore drill only accepts the isolated local or disposable eTravel database.');
const local = resolve('.local'),
  workspace = resolve('.');
mkdirSync(local, { recursive: true });
const contained = (parent: string, child: string) => {
  const path = relative(realpathSync(parent), realpathSync(child));
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};
if (!contained(workspace, local)) throw new Error('Restore directory escaped the workspace.');
const folder = mkdtempSync(join(local, `restore-drill-${process.pid}-`));
if (!contained(local, folder)) throw new Error('Temporary restore path escaped .local.');
const archive = join(folder, 'backup.dump');
const name = `etravel_restore_${process.pid}_${randomBytes(4).toString('hex')}`;
if (!/^etravel_restore_\d+_[0-9a-f]{8}$/.test(name))
  throw new Error('Invalid restore database name.');
const target = new URL(source);
target.pathname = '/' + name;
const adminUrl = new URL(source);
// Managed clusters (DigitalOcean) expose `defaultdb` as the maintenance database.
adminUrl.pathname = staging ? '/defaultdb' : '/postgres';
const bin =
  process.env.PG_BIN ??
  (process.platform === 'win32' ? 'C:\\laragon\\bin\\postgresql\\postgresql-17.10\\bin' : '');
const pgArgs = [
  '--host=' + source.hostname,
  '--port=' + source.port,
  '--username=' + decodeURIComponent(source.username),
];
const command = (tool: string, args: string[]) =>
  execFileSync(
    bin ? join(bin, tool + (process.platform === 'win32' ? '.exe' : '')) : tool,
    [...pgArgs, ...args],
    {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        PGPASSWORD: decodeURIComponent(source.password),
        // pg_dump/pg_restore get host, port and user as arguments; carry the URL's TLS policy.
        ...(source.searchParams.get('sslmode')
          ? { PGSSLMODE: source.searchParams.get('sslmode')! }
          : {}),
        ...(source.searchParams.get('sslrootcert')
          ? { PGSSLROOTCERT: source.searchParams.get('sslrootcert')! }
          : {}),
      },
    },
  );
const admin = new pg.Pool({ connectionString: adminUrl.href });
let created = false,
  interrupted = false,
  completedTables: number | undefined,
  checkedEncryptedPayloads = 0,
  held: pg.Client | undefined,
  observedHeldSession: boolean | undefined;
const onInterrupt = () => {
  interrupted = true;
  process.exitCode = 130;
};
const onTerminate = () => {
  interrupted = true;
  process.exitCode = 143;
};
process.once('SIGINT', onInterrupt);
process.once('SIGTERM', onTerminate);
async function fingerprint(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  try {
    const result: Record<string, string> = {};
    const tables = (
      await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows;
    for (const { tablename } of tables) {
      const rows = (await pool.query(`SELECT * FROM "${tablename.replaceAll('"', '""')}"`)).rows;
      result[tablename] = JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
    }
    return result;
  } finally {
    await pool.end();
  }
}
try {
  const probe = disposable
    ? {
        id: randomUUID(),
        tenantId: '00000000-0000-4000-8000-000000000101',
        ownerId: '00000000-0000-4000-8000-000000000001',
        payload: applicationSchema.parse({
          kind: 'individual',
          startDate: '2026-11-01',
          endDate: '2026-11-02',
          destination: 'Synthetic restore',
          travellers: [
            {
              name: 'Synthetic Restore Traveller',
              nationality: 'LA',
              birthDate: '1990-01-01',
              documentNumber: 'TEST-RESTORE',
            },
          ],
          itinerary: [],
        }),
      }
    : null;
  if (probe) {
    const seed = new pg.Pool({ connectionString: source.href });
    try {
      await seed.query(
        "INSERT INTO memberships(user_id,tenant_id,role) VALUES('00000000-0000-4000-8000-000000000006',$1,'customer')",
        [probe.tenantId],
      );
      await seed.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,'individual','DRAFT',$5)",
        [
          probe.id,
          probe.tenantId,
          probe.ownerId,
          `RESTORE-${probe.id}`,
          encrypt(probe.payload, `${probe.tenantId}:${probe.id}`, config.key),
        ],
      );
    } finally {
      await seed.end();
    }
  }
  const before = await fingerprint(source.href);
  command('pg_dump', [
    '--format=custom',
    '--file=' + archive,
    '--dbname=' + source.pathname.slice(1),
  ]);
  if (interrupted) throw new Error('Restore drill interrupted.');
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  if (disposable && process.env.RESTORE_DRILL_TEST_INTERRUPT_AFTER_CREATE === '1')
    process.emit('SIGINT');
  if (interrupted) throw new Error('Restore drill interrupted.');
  command('pg_restore', ['--exit-on-error', '--dbname=' + name, archive]);
  if (interrupted) throw new Error('Restore drill interrupted.');
  const restored = new Database({ ...config, databaseUrl: target.href });
  try {
    await restored.verifyRole();
    const schema = (
      await restored.pool.query(
        `SELECT
          EXISTS(SELECT 1 FROM schema_migrations WHERE version=12) AS migrated,
          EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='snapshots'::regclass AND attname='case_reference' AND attnotnull) AS reference_required,
          EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='snapshots'::regclass AND tgname='snapshot_reference' AND tgenabled='O') AS reference_trigger`,
      )
    ).rows[0];
    if (!schema.migrated || !schema.reference_required || !schema.reference_trigger)
      throw new Error('Restored migration 012 reference schema is incomplete.');
    const encryptedRows = (
      await restored.pool.query(`
        SELECT tenant_id::text || ':' || id::text AS aad, payload AS cipher FROM cases
        UNION ALL SELECT tenant_id::text || ':' || id::text, payload FROM snapshots
        UNION ALL SELECT tenant_id::text || ':' || kind || ':' || owner_id::text || ':' || version::text, payload FROM profile_versions
        UNION ALL SELECT tenant_id::text || ':' || id::text, token_cipher FROM verification_handles
      `)
    ).rows;
    for (const { aad, cipher } of encryptedRows) {
      try {
        decrypt(cipher, aad, config.key);
      } catch {
        throw new Error('Restored encrypted payload cannot be opened with the configured key.');
      }
    }
    checkedEncryptedPayloads = encryptedRows.length;
    if (probe) {
      const ciphertext = await restored.tx(
        { userId: probe.ownerId, tenantId: probe.tenantId },
        async (db) =>
          (await db.query('SELECT payload FROM cases WHERE id=$1', [probe.id])).rows[0]?.payload,
      );
      if (!ciphertext) throw new Error('Restored synthetic case is not readable by its owner.');
      assert.equal(
        contentHash(decrypt(ciphertext, `${probe.tenantId}:${probe.id}`, config.key)),
        contentHash(probe.payload),
      );
      assert.throws(() =>
        decrypt(ciphertext, `${probe.tenantId}:${probe.id}`, randomBytes(32).toString('base64')),
      );
      for (const context of [
        { userId: probe.ownerId, tenantId: '00000000-0000-4000-8000-000000000102' },
        { userId: '00000000-0000-4000-8000-000000000006', tenantId: probe.tenantId },
      ]) {
        const result = await restored.tx(
          context,
          async (db) =>
            (
              await db.query(
                'SELECT EXISTS(SELECT 1 FROM memberships WHERE user_id=$1 AND tenant_id=$2 AND active) AS member, EXISTS(SELECT 1 FROM cases WHERE id=$3) AS visible',
                [context.userId, context.tenantId, probe.id],
              )
            ).rows[0],
        );
        assert.equal(result.member, true, 'Synthetic account lacks its selected membership.');
        assert.equal(result.visible, false, 'Restored case crossed its owner or tenant boundary.');
      }
    }
  } finally {
    await restored.onModuleDestroy();
  }
  const current = await fingerprint(source.href),
    after = await fingerprint(target.href);
  if (Object.keys(before).join() !== Object.keys(after).join())
    throw new Error('Restored table set differs from the source.');
  for (const table of Object.keys(before))
    if (before[table] !== current[table])
      throw new Error(`Source changed during restore drill: ${table}. Retry without local writes.`);
  for (const table of Object.keys(before))
    if (before[table] !== after[table]) throw new Error(`Restore mismatch: ${table}`);
  completedTables = Object.keys(before).length;
  if (disposable && process.env.RESTORE_DRILL_TEST_DELAYED_TARGET_CLOSE === '1') {
    const testClient = new pg.Client({ connectionString: target.href });
    await testClient.connect();
    held = testClient;
  }
} finally {
  try {
    if (created) {
      // pg Pool.end() can resolve before its last socket has closed.
      let sessions = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname=$1 LIMIT 1', [
        name,
      ]);
      if (held) {
        observedHeldSession = Boolean(sessions.rowCount);
        const closing = held;
        held = undefined;
        if (observedHeldSession)
          setTimeout(() => void closing.end().catch(() => (process.exitCode = 1)), 250);
        else await closing.end();
      }
      for (let attempt = 0; sessions.rowCount && attempt < 20; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        sessions = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname=$1 LIMIT 1', [
          name,
        ]);
      }
      if (sessions.rowCount)
        throw new Error(
          `Restore cleanup blocked for disposable database ${name}: active sessions remain.`,
        );
      await admin.query(`DROP DATABASE "${name}"`);
    }
  } finally {
    if (held) await held.end().catch(() => (process.exitCode = 1));
    await admin.end();
    if (contained(local, folder)) rmSync(folder, { recursive: true, force: true });
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  }
}
if (observedHeldSession === false)
  throw new Error('Test target session was not observed during cleanup.');
if (completedTables !== undefined)
  console.log(
    `PASS: ${staging ? 'staging' : 'isolated'} restore matched ${completedTables} tables, retained the non-bypass runtime role and decrypted ${checkedEncryptedPayloads} payload${checkedEncryptedPayloads === 1 ? '' : 's'}${disposable ? ' including an owner-scoped synthetic case with denied foreign-owner and foreign-tenant reads' : ''}.`,
  );
