import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { runGovRollup, vientianeMonth } from './govRollup.js';
import { alertOperations } from './notifyDelivery.js';
import { errorClass, errorCode, log as writeLog, metrics } from './observability.js';

// Nightly government count job (ADR-070; owner decision 7 December 2026: "run nightly").
// A long-running worker that sleeps until the next run time in Vientiane (UTC+7, no daylight
// saving) and rebuilds the current month and the months before it, so late corrections
// (a bind decided after the trip started, a hospital notice entered late) land in the right
// month. It connects with a login that holds only etravel_gov_job (infra/staging); the
// runtime API login can never run it. Logs counts per month only, never a source id.

/** Hour of the day in Vientiane the job starts (02:00, after the evening's activity). */
export const defaultNightlyHour = 2;
/** The current month and the two before it: three months absorb late corrections. */
export const nightlyMonths = 3;
const vientianeOffsetMs = 7 * 3600 * 1000;

/** The next run time strictly after `now`, at `hour`:00 Vientiane time. */
export function nextNightlyRun(now: Date, hour = defaultNightlyHour): Date {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error('hour must be 0 to 23');
  const local = new Date(now.getTime() + vientianeOffsetMs);
  let at =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) -
    vientianeOffsetMs;
  if (at <= now.getTime()) at += 24 * 3600 * 1000;
  return new Date(at);
}

/** The months one nightly run rebuilds, newest first (YYYY-MM-01). */
export const nightlyPeriods = (now: Date, months = nightlyMonths) =>
  Array.from({ length: months }, (_, i) => vientianeMonth(i, now));

const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(
    JSON.stringify({ at: new Date().toISOString(), job: 'gov_rollup', event, ...fields }),
  );

/**
 * A failed night (NT6): counted in etravel_job_failures_total{job="gov_rollup"}, logged with
 * the error class and code only (ADR-048), and one in-app notice to operations admins.
 */
export async function reportNightlyFailure(pool: pg.Pool, error: unknown) {
  metrics.jobFailures.inc({ job: 'gov_rollup' });
  let alerted = false;
  try {
    const client = await pool.connect();
    try {
      alerted = await alertOperations(client, 'rollup', 'etravel_gov_job');
    } finally {
      client.release();
    }
  } catch {
    // The database is unreachable: the log line is the only signal.
  }
  writeLog('error', 'gov_rollup.failed', {
    job: 'gov_rollup',
    errorClass: errorClass(error),
    code: errorCode(error),
    alerted,
  });
  return alerted;
}

/** One run on a fresh connection. A failure is reported and the next night tries again. */
export async function runNightlyOnce(pool: pg.Pool, now = new Date()) {
  const client = await pool.connect();
  try {
    const results = await runGovRollup(client, nightlyPeriods(now));
    for (const r of results) log('month_done', { period: r.period.slice(0, 7), cells: r.cells });
    return results;
  } finally {
    client.release();
  }
}

/**
 * The start hour from Admin Settings (ADR-083 service times), else GOV_ROLLUP_HOUR, else 02:00.
 * Read before each sleep, so an approved change applies from the next night without a restart.
 */
export async function nightlyHour(pool: pg.Pool, envHour = process.env.GOV_ROLLUP_HOUR) {
  const fallback = Number(envHour ?? defaultNightlyHour);
  try {
    const row = (
      await pool.query<{ body: { govRollupHour?: unknown } }>(
        "SELECT body FROM settings_public('service_times')",
      )
    ).rows[0];
    const hour = row?.body.govRollupHour;
    if (Number.isInteger(hour) && (hour as number) >= 0 && (hour as number) <= 23)
      return hour as number;
  } catch (error) {
    log('settings_unreadable', { errorClass: errorClass(error), code: errorCode(error) });
  }
  return fallback;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to the gov job login (member of etravel_gov_job).');
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  let stopping = false;
  let wake: (() => void) | undefined;
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      stopping = true;
      wake?.();
    });
  // Run once at start so a fresh deploy fills the dashboard without waiting for the night.
  let next = new Date();
  while (!stopping) {
    const wait = Math.max(0, next.getTime() - Date.now());
    if (wait > 0) log('sleeping', { nextRun: next.toISOString() });
    await new Promise<void>((done) => {
      const timer = setTimeout(done, wait);
      wake = () => {
        clearTimeout(timer);
        done();
      };
    });
    if (stopping) break;
    try {
      await runNightlyOnce(pool);
    } catch (error) {
      await reportNightlyFailure(pool, error);
    }
    next = nextNightlyRun(new Date(), await nightlyHour(pool));
  }
  await pool.end();
  log('stopped');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
