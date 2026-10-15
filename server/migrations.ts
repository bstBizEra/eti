import { readdirSync, readFileSync } from 'node:fs';
import type { Pool } from 'pg';
export async function migrate(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(7934612)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const file of readdirSync('server/migrations')
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .sort()) {
      const version = Number(file.split('_')[0]);
      if (
        (await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version])).rowCount
      )
        continue;
      await client.query(readFileSync('server/migrations/' + file, 'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [version]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
