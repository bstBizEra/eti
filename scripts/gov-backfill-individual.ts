import 'dotenv/config';
import pg from 'pg';
import { backfillIndividualTrips } from '../server/govBackfill.js';

// `npm run gov:backfill-individual [-- --dry-run]` (ADR-075): one-time backfill so individual
// policies bound before migration 063 are counted on the government dashboard. Connect with
// the migration identity (it reads every tenant's bound versions) and the same
// DATA_ENCRYPTION_KEY the API uses. Idempotent: a second run adds nothing. Prints counts and
// months only, never an id. Afterwards rebuild the months it names with npm run gov:rollup
// (or wait for the nightly job, which rebuilds the last three months).

const url = process.env.DATABASE_URL;
const key = process.env.DATA_ENCRYPTION_KEY ?? '';
if (!url) throw new Error('Set DATABASE_URL to the migration identity of the target database.');
if (Buffer.from(key, 'base64').length !== 32)
  throw new Error('Set DATA_ENCRYPTION_KEY to the 32-byte base64 key the API uses.');
const dryRun = process.argv.includes('--dry-run');
const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  let r;
  try {
    r = await backfillIndividualTrips(client, key);
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  console.log(
    `${dryRun ? 'Dry run: would add' : 'Added'} ${r.added} of ${r.candidates} confirmed individual policies without a trip row.`,
  );
  console.log(
    `Not counted: ${r.notCatalog} typed or out-of-catalog destinations, ${r.unreadable} unreadable.`,
  );
  if (r.months.length) {
    const [y, m] = r.months[0].split('-').map(Number);
    const now = new Date(Date.now() + 7 * 3600 * 1000);
    const back = (now.getUTCFullYear() - y) * 12 + now.getUTCMonth() + 1 - m + 1;
    console.log(`Trip months touched: ${r.months.map((d) => d.slice(0, 7)).join(', ')}.`);
    if (!dryRun)
      console.log(
        `Rebuild them: npm run gov:rollup -- --months ${Math.min(Math.max(back, 1), 24)} (as the gov job login).`,
      );
  }
} finally {
  client.release();
  await pool.end();
}
