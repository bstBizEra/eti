import pg from 'pg';
import { runGovRollup, vientianeMonth } from '../server/govRollup.js';

// `npm run gov:rollup [-- --months N]`: rebuilds the government dashboard's activity cells
// for the current Vientiane month and the N-1 before it (default: the policy's months_shown).
// Connect with a login that holds etravel_gov_job (ADR-070); the job switches to that role
// for every month and can do nothing else. Prints counts per month only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL to the database the job should update.');
const arg = process.argv.indexOf('--months');
const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
try {
  let months = arg > 0 ? Number(process.argv[arg + 1]) : NaN;
  if (!Number.isInteger(months)) {
    const { rows } = await client.query<{ months_shown: number }>(
      'SELECT months_shown FROM gov_dashboard_policy',
    );
    months = rows[0]?.months_shown ?? 6;
  }
  if (months < 1 || months > 24) throw new Error('--months must be from 1 to 24.');
  const periods = Array.from({ length: months }, (_, i) => vientianeMonth(i));
  for (const row of await runGovRollup(client, periods))
    console.log(`${row.period.slice(0, 7)}  ${row.cells} cells`);
} finally {
  client.release();
  await pool.end();
}
