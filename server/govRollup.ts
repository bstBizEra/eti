import type { PoolClient } from 'pg';
import { borders, checkpointProvinces, places } from './references.js';

// Government dashboard rollup job (ADR-070, migration 060). Turns eTravel activity into
// monthly count cells through gov_rollup_month, which runs as the table owner but may be
// called only by the etravel_gov_job role. This module never reads a source row itself.

/** First day of the month `offset` months before the current Vientiane month (YYYY-MM-01). */
export function vientianeMonth(offset: number, now = new Date()) {
  const local = new Date(now.getTime() + 7 * 3600 * 1000);
  const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - offset, 1));
  return d.toISOString().slice(0, 10);
}

export type RollupResult = { period: string; cells: number };

/**
 * Rebuilds the activity cells of each month, one transaction per month, as etravel_gov_job.
 * The caller owns the connection; nothing else runs on it meanwhile.
 */
export async function runGovRollup(client: PoolClient, periods: string[]) {
  const map = JSON.stringify(checkpointProvinces());
  const results: RollupResult[] = [];
  for (const period of periods) {
    if (!/^\d{4}-\d{2}-01$/.test(period)) throw new Error(`Not a month start: ${period}`);
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE etravel_gov_job');
      const { rows } = await client.query<{ cells: number }>(
        'SELECT gov_rollup_month($1::date,$2::jsonb,$3,$4) AS cells',
        [period, map, places.version, borders.version],
      );
      await client.query('COMMIT');
      results.push({ period, cells: rows[0].cells });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  return results;
}
