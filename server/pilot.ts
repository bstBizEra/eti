import { createHmac, hkdfSync } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { pilotBatchMax, pilotEventNames } from '../shared/pilot.js';

/** Flag that switches funnel events on for an actor (ADR-032, migration 026). */
export const pilotAnalyticsFlag = 'pilot.analytics';

// Closed property set: enums, booleans and small integers only. `.strict()` rejects any
// other key, so free text, names, document numbers and coordinates are refused with 400.
const props = z
  .object({
    lang: z.enum(['en', 'lo']),
    online: z.boolean(),
    standalone: z.boolean(),
    viewport: z.enum(['phone', 'tablet', 'desktop']),
    tab: z.enum(['home', 'trips', 'sos', 'claims', 'me']),
    travellers: z.number().int().min(1).max(50),
    elapsed_s: z.number().int().min(0).max(86400),
  })
  .partial()
  .strict();

export const pilotEventBatch = z
  .object({
    events: z
      .array(z.object({ name: z.enum(pilotEventNames), props: props.default({}) }).strict())
      .min(1)
      .max(pilotBatchMax),
    // navigator.sendBeacon cannot set headers, so a beacon may carry the CSRF token and the
    // selected tenant in the body. They are checked exactly like the headers (server/app.ts).
    csrf: z.string().max(100).optional(),
    tenantId: z.string().uuid().optional(),
  })
  .strict();

/**
 * Pseudonym for one user: HMAC-SHA256 of the user id under a key derived by HKDF from
 * DATA_ENCRYPTION_KEY with its own label, so it is stable across events and pilots on one
 * key but cannot be reversed or joined to user ids without that key. Rotating the data key
 * changes every pseudonym; that only breaks linkage of old events, which is acceptable.
 */
export class Pseudonymiser {
  private readonly key: Buffer;
  constructor(dataKeyBase64: string) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(dataKeyBase64, 'base64'),
        Buffer.alloc(0),
        'etravel-pilot-analytics-v1',
        32,
      ),
    );
  }
  actor(userId: string) {
    return createHmac('sha256', this.key).update(userId).digest('hex');
  }
}

/**
 * Per-actor event budget, in memory per API process: `limit` events per rolling window.
 * One instance keeps a pilot client stuck in a loop from filling the table; the global
 * per-IP request limit (server/app.ts) still applies first.
 */
export class EventLimiter {
  private readonly buckets = new Map<string, { count: number; until: number }>();
  constructor(
    readonly limit = 60,
    readonly windowMs = 60_000,
  ) {}
  take(key: string, count: number, now = Date.now()) {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.until < now) {
      bucket = { count: 0, until: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (this.buckets.size > 10_000)
      for (const [k, v] of this.buckets) if (v.until < now) this.buckets.delete(k);
    if (bucket.count + count > this.limit) return false;
    bucket.count += count;
    return true;
  }
}

/** Appends events in the actor's tenant. RLS allows INSERT only; no row is read back. */
export async function recordPilotEvents(
  db: PoolClient,
  ctx: Pick<Context, 'tenantId'>,
  actorHash: string,
  events: z.infer<typeof pilotEventBatch>['events'],
) {
  await db.query(
    `INSERT INTO pilot_events(tenant_id,actor_hash,event,props)
     SELECT $1,$2,e.name,e.props FROM jsonb_to_recordset($3::jsonb) AS e(name text,props jsonb)`,
    [ctx.tenantId, actorHash, JSON.stringify(events)],
  );
}
