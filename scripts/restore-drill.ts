import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';

const config = loadConfig(),
  source = new URL(config.databaseUrl);
if (
  config.production ||
  source.hostname !== '127.0.0.1' ||
  source.port !== '55438' ||
  source.pathname !== '/etravel'
)
  throw new Error('Restore drill only accepts the isolated local eTravel database.');
const local = resolve('.local'),
  workspace = resolve('.');
mkdirSync(local, { recursive: true });
const contained = (parent: string, child: string) => {
  const path = relative(realpathSync(parent), realpathSync(child));
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};
if (!contained(workspace, local)) throw new Error('Restore directory escaped the workspace.');
const folder = mkdtempSync(join(local, 'restore-drill-'));
if (!contained(local, folder)) throw new Error('Temporary restore path escaped .local.');
const archive = join(folder, 'backup.dump');
const name = `etravel_restore_${process.pid}_${randomBytes(4).toString('hex')}`;
if (!/^etravel_restore_\d+_[0-9a-f]{8}$/.test(name))
  throw new Error('Invalid restore database name.');
const target = new URL(source);
target.pathname = '/' + name;
const adminUrl = new URL(source);
adminUrl.pathname = '/postgres';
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
      env: { ...process.env, PGPASSWORD: decodeURIComponent(source.password) },
    },
  );
const admin = new pg.Pool({ connectionString: adminUrl.href });
let created = false;
async function fingerprint(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  const tables = [
    'cases',
    'snapshots',
    'profile_versions',
    'import_batches',
    'review_grants',
    'decisions',
    'quotes',
    'payments',
    'provisional_confirmations',
    'insurer_tasks',
    'notification_records',
    'bind_attempts',
    'trip_memberships',
    'verification_handles',
    'audit_events',
    'outbox_events',
  ];
  try {
    const result: Record<string, string> = {};
    for (const table of tables) {
      const rows = (await pool.query(`SELECT * FROM ${table}`)).rows;
      result[table] = JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
    }
    return result;
  } finally {
    await pool.end();
  }
}
try {
  const before = await fingerprint(source.href);
  command('pg_dump', ['--format=custom', '--file=' + archive, '--dbname=etravel']);
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  command('pg_restore', ['--exit-on-error', '--dbname=' + name, archive]);
  const restored = new Database({ ...config, databaseUrl: target.href });
  try {
    await restored.verifyRole();
  } finally {
    await restored.onModuleDestroy();
  }
  const current = await fingerprint(source.href),
    after = await fingerprint(target.href);
  for (const table of Object.keys(before))
    if (before[table] !== current[table])
      throw new Error(`Source changed during restore drill: ${table}. Retry without local writes.`);
  for (const table of Object.keys(before))
    if (before[table] !== after[table]) throw new Error(`Restore mismatch: ${table}`);
  console.log(
    `PASS: isolated restore matched ${Object.keys(before).length} tables and retained the non-bypass runtime role.`,
  );
} finally {
  try {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  } finally {
    await admin.end();
    if (contained(local, folder)) rmSync(folder, { recursive: true, force: true });
  }
}
