import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../../server/config.js';

/**
 * Turns a dark feature flag on for one tenant while `run` executes, then removes the rule.
 * Only a validated disposable check database (scripts/check.ts) can be changed.
 */
export async function withTenantFlag<T>(
  flag: string,
  tenantId: string,
  run: (pool: pg.Pool) => Promise<T>,
): Promise<T> {
  const config = loadConfig();
  const database = new URL(config.databaseUrl);
  if (
    database.hostname !== '127.0.0.1' ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(database.pathname)
  )
    throw new Error('Flag fixtures require a disposable local database.');
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  await pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
    [randomUUID(), flag, tenantId],
  );
  try {
    return await run(pool);
  } finally {
    await pool.query('DELETE FROM feature_flag_rules WHERE flag_key=$1 AND tenant_id=$2', [
      flag,
      tenantId,
    ]);
    await pool.end();
  }
}

/** The second synthetic traveller's workspace (Dao), used by flagged traveller-app journeys. */
export const travellerTenant = '00000000-0000-4000-8000-000000000106';

/**
 * Sign-in step (ADR-025): turns a flag's global default on (what the welcome screen reads
 * before sign-in) and, optionally, other flags on for a role, while `run` executes.
 * Only a validated disposable check database can be changed.
 */
export async function withGlobalFlag<T>(
  flag: string,
  roleFlags: { flag: string; role: string }[],
  run: (pool: pg.Pool) => Promise<T>,
): Promise<T> {
  const config = loadConfig();
  const database = new URL(config.databaseUrl);
  if (
    database.hostname !== '127.0.0.1' ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(database.pathname)
  )
    throw new Error('Flag fixtures require a disposable local database.');
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  await pool.query('UPDATE feature_flags SET default_enabled=true WHERE key=$1', [flag]);
  for (const rule of roleFlags)
    await pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,role,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
      [randomUUID(), rule.flag, rule.role],
    );
  try {
    return await run(pool);
  } finally {
    await pool.query('UPDATE feature_flags SET default_enabled=false WHERE key=$1', [flag]);
    for (const rule of roleFlags)
      await pool.query(
        'DELETE FROM feature_flag_rules WHERE flag_key=$1 AND role=$2 AND tenant_id IS NULL',
        [rule.flag, rule.role],
      );
    await pool.end();
  }
}
