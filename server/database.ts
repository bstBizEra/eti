import pg, { type PoolClient } from 'pg';
import type { Context } from '../shared/contracts.js';
import type { Config } from './config.js';
export class Database {
  readonly pool: pg.Pool;
  /**
   * Small separate pool for rate-limit windows (ADR-093), so a flood that fills the main pool
   * cannot also stall the limiter. Short timeouts: a slow limiter falls back to memory.
   */
  readonly limiterPool: pg.Pool;
  constructor(readonly config: Config) {
    this.pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 12,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    });
    this.limiterPool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 3,
      connectionTimeoutMillis: 1000,
      statement_timeout: 2000,
    });
  }
  async tx<T>(
    context: Pick<Context, 'userId' | 'tenantId'> | undefined,
    fn: (db: PoolClient) => Promise<T>,
    consistentRead = false,
  ): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      if (consistentRead) await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await db.query('SET LOCAL ROLE etravel_runtime');
      await db.query(
        "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
        [context?.userId ?? '', context?.tenantId ?? ''],
      );
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  async verifyRole() {
    await this.tx(undefined, async (db) => {
      const r = (
        await db.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')
      ).rows[0];
      if (r.rolsuper || r.rolbypassrls) throw new Error('Runtime role must enforce RLS.');
    });
    if (this.config.production) {
      const r = (
        await this.pool.query(
          "SELECT rolsuper,rolbypassrls,EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS owns_tables FROM pg_roles WHERE rolname=current_user",
        )
      ).rows[0];
      if (r.rolsuper || r.rolbypassrls || r.owns_tables)
        throw new Error(
          'Production connection must not be a privileged migration identity or table owner.',
        );
    }
  }
  async onModuleDestroy() {
    await Promise.all([this.pool.end(), this.limiterPool.end()]);
  }
}
