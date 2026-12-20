import 'dotenv/config';
import pg from 'pg';
import { sealKeyring } from '../server/domain.js';
import { assertRotationRole, sealReport, sealRotate } from '../server/sealRotation.js';

// `npm run seal:rotate -- [--report | --verify | --apply] [--batch N] [--only table]` (ADR-105).
// Moves sealed values to the key version in DATA_SEAL_KEY_VERSION. Connect with the migration
// identity (table owner) and the API's DATA_ENCRYPTION_KEY, DATA_SEAL_KEYS and
// DATA_SEAL_KEY_VERSION. --report (default) counts values per key version; --verify opens every
// value; --apply re-seals, one batch transaction at a time, and can be run again safely. For a
// database that is not on this machine, --apply also needs SEAL_ROTATE_CONFIRM=<database name>.
// Prints counts only, never a value or an id. Runbook: docs/ENGINEERING.md, "Sealing keys".

const args = process.argv.slice(2);
const mode = args.includes('--apply') ? 'apply' : args.includes('--verify') ? 'verify' : 'report';
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const batch = Number(flag('--batch') ?? 500);
if (!Number.isInteger(batch) || batch < 1 || batch > 5000)
  throw new Error('--batch takes a whole number from 1 to 5000.');
const only = flag('--only');
const url = process.env.DATABASE_URL;
const key = process.env.DATA_ENCRYPTION_KEY ?? '';
if (!url) throw new Error('Set DATABASE_URL to the migration identity of the target database.');
if (Buffer.from(key, 'base64').length !== 32)
  throw new Error('Set DATA_ENCRYPTION_KEY to the 32-byte base64 key the API uses.');
const ring = sealKeyring();
const target = new URL(url);
const database = target.pathname.slice(1);
if (
  mode === 'apply' &&
  !['127.0.0.1', 'localhost'].includes(target.hostname) &&
  process.env.SEAL_ROTATE_CONFIRM !== database
)
  throw new Error(`Set SEAL_ROTATE_CONFIRM=${database} to re-seal a database on another host.`);

const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
try {
  await assertRotationRole(client);
  console.log(
    `Current key version: ${ring.current}. Configured: v1${[...ring.keys.keys()].map((v) => `, ${v}`).join('')}.`,
  );
  if (mode !== 'report') {
    const results = await sealRotate(client, key, mode, batch, only);
    for (const r of results)
      console.log(
        `${r.table}.${r.column}: ${r.done} ${mode === 'apply' ? 're-sealed' : 'open'}` +
          (mode === 'apply'
            ? `, ${r.current} already current, ${r.changed} changed meanwhile`
            : '') +
          `, ${r.unreadable} unreadable`,
      );
    const unreadable = results.reduce((n, r) => n + r.unreadable, 0);
    if (unreadable) {
      console.log(`${unreadable} values did not open: check the keys before retiring any.`);
      process.exitCode = 2;
    }
  }
  const counts = await sealReport(client);
  const left = new Map<string, number>();
  for (const c of counts) {
    console.log(`${c.table}.${c.column} ${c.version}: ${c.rows}`);
    if (c.version !== ring.current) left.set(c.version, (left.get(c.version) ?? 0) + c.rows);
  }
  console.log(
    left.size
      ? `Not yet at ${ring.current}: ${[...left].map(([v, n]) => `${v} ${n}`).join(', ')}. Keep those keys.`
      : `Every sealed value uses ${ring.current}. Older seal keys can be retired once backups that need them expire.`,
  );
} finally {
  client.release();
  await pool.end();
}
