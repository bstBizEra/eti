import { createHmac, hkdfSync } from 'node:crypto';
import type { Database } from './database.js';
import { log } from './observability.js';

/**
 * Fixed-window rate limit shared by every API instance (ADR-088, migration 074). Windows live
 * in Postgres, so a limit holds however many instances run behind the load balancer and
 * survives a restart. Keys (client addresses, user ids, actor pseudonyms) are stored only as a
 * keyed HMAC. A request that would pass the limit is refused and uses nothing; the window
 * resets `windowMs` after it opened.
 *
 * The values stay in code on purpose (owner decision, 12 December 2026: security limits are
 * not Settings data).
 *
 * ADR-093: takes use the database's small limiter pool, not the main pool. When that pool or
 * the database cannot answer, the limit is kept per instance in memory with the same limit
 * and window, so an outage or a flood never switches limiting off (it was fail-open before).
 */
const subKeys = new Map<string, Buffer>();
/**
 * HMAC key for limit keys, derived from the data key with HKDF (S10, ADR-097) as OTP, storage
 * and the pilot pseudonyms already do, so the AES data key is never used as an HMAC key too.
 * Changing it only starts every window afresh.
 */
export function rateLimitKey(dataKeyBase64: string) {
  let key = subKeys.get(dataKeyBase64);
  if (!key) {
    key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(dataKeyBase64, 'base64'),
        Buffer.alloc(0),
        'etravel-rate-limit-key-v1',
        32,
      ),
    );
    subKeys.set(dataKeyBase64, key);
  }
  return key;
}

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
  /** Per-instance windows used only while the shared store is unreachable. */
  private readonly fallback = new Map<string, { until: number; used: number }>();
  /** Last time a fallback was logged, so an outage writes one line a minute, not one a request. */
  private warnedAt = 0;
  /** Clock for the memory fallback; tests may replace it. */
  now = () => Date.now();
  private keyHash(db: Database, key: string) {
    return createHmac('sha256', rateLimitKey(db.config.key))
      .update(`etravel-rate-limit-v1\0${this.scope}\0${key}`)
      .digest('hex');
  }
  /** True when `cost` more uses fit in the key's current window (and records them). */
  async take(db: Database, key: string, cost = 1): Promise<boolean> {
    if (!Number.isInteger(cost) || cost < 1) throw new Error('Invalid rate limit cost.');
    if (!Number.isInteger(this.limit) || this.limit < 1) throw new Error('Invalid rate limit.');
    const keyHash = this.keyHash(db, key);
    try {
      return await this.takeShared(db, keyHash, cost);
    } catch (error) {
      if (this.now() - this.warnedAt > 60_000) {
        this.warnedAt = this.now();
        // Scope names are code constants; the error class says which failure without its text.
        log('warn', 'rate_limit.fallback', {
          mode: this.scope,
          errorClass: (error as Error)?.name ?? 'Error',
        });
      }
      return this.takeMemory(keyHash, cost);
    }
  }
  /** Same rule as rate_limit_take, in this process only. */
  takeMemory(keyHash: string, cost: number): boolean {
    const now = this.now();
    if (this.fallback.size >= 10_000) {
      for (const [k, w] of this.fallback) if (w.until <= now) this.fallback.delete(k);
      // Still full: drop the oldest windows rather than grow without bound.
      for (const k of this.fallback.keys()) {
        if (this.fallback.size < 10_000) break;
        this.fallback.delete(k);
      }
    }
    let window = this.fallback.get(keyHash);
    if (!window || window.until <= now) {
      window = { until: now + this.windowMs, used: 0 };
      this.fallback.set(keyHash, window);
    }
    if (window.used + cost > this.limit) return false;
    window.used += cost;
    return true;
  }
  private async takeShared(db: Database, keyHash: string, cost: number): Promise<boolean> {
    // One round trip: every value is a validated constant, an integer or hex, so the statement
    // can be sent as simple text. It runs as the runtime role, like every API query.
    const client = await db.limiterPool.connect();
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
    this.fallback.clear();
    await db.pool.query('DELETE FROM rate_limit_windows WHERE scope=$1', [this.scope]);
  }
}
