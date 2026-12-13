import { createHmac } from 'node:crypto';
import type { Database } from './database.js';

/**
 * Fixed-window rate limit shared by every API instance (ADR-088, migration 074). Windows live
 * in Postgres, so a limit holds however many instances run behind the load balancer and
 * survives a restart. Keys (client addresses, user ids, actor pseudonyms) are stored only as a
 * keyed HMAC. A request that would pass the limit is refused and uses nothing; the window
 * resets `windowMs` after it opened.
 *
 * The values stay in code on purpose (owner decision, 12 December 2026: security limits are
 * not Settings data).
 */
export class SharedLimiter {
  constructor(
    readonly scope: string,
    public limit: number,
    readonly windowMs: number,
  ) {
    if (!/^[a-z][a-z0-9._-]{0,39}$/.test(scope)) throw new Error('Invalid rate limit scope.');
    if (!Number.isInteger(windowMs) || windowMs < 1000 || windowMs > 86_400_000)
      throw new Error('Invalid rate limit window.');
  }
  private keyHash(db: Database, key: string) {
    return createHmac('sha256', db.config.key)
      .update(`etravel-rate-limit-v1\0${this.scope}\0${key}`)
      .digest('hex');
  }
  /** True when `cost` more uses fit in the key's current window (and records them). */
  async take(db: Database, key: string, cost = 1): Promise<boolean> {
    if (!Number.isInteger(cost) || cost < 1) throw new Error('Invalid rate limit cost.');
    if (!Number.isInteger(this.limit) || this.limit < 1) throw new Error('Invalid rate limit.');
    const keyHash = this.keyHash(db, key);
    // One round trip: every value is a validated constant, an integer or hex, so the statement
    // can be sent as simple text. It runs as the runtime role, like every API query.
    const client = await db.pool.connect();
    try {
      const results = (await client.query(
        `BEGIN; SET LOCAL ROLE etravel_runtime; SELECT rate_limit_take('${this.scope}','${keyHash}',${cost},${this.limit},${this.windowMs}) AS ok; COMMIT;`,
      )) as unknown as { rows: { ok?: boolean }[] }[];
      return results[2]?.rows[0]?.ok === true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  /** Tests only: clears this scope's windows (needs the owner connection, not the runtime role). */
  async reset(db: Database) {
    await db.pool.query('DELETE FROM rate_limit_windows WHERE scope=$1', [this.scope]);
  }
}
