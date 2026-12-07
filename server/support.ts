import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context, Traveller } from '../shared/contracts.js';
import {
  supportLimits,
  supportReplyChannels,
  supportTopics,
  type PublicVerification,
  type SupportRequest,
} from '../shared/support.js';
import { fail } from './auth.js';
import { decrypt, encrypt } from './domain.js';

export type { PublicVerification } from '../shared/support.js';

// Phase 1 step 8 (ADR-031): contact requests to the pilot team and the public QR view.

export const supportFlag = 'traveller.app';
export const publicVerifyFlag = 'traveller.public-verify';

/** A fixed-window counter per key, held in memory by one API process. */
export class WindowLimiter {
  private readonly windows = new Map<string, { count: number; until: number }>();
  constructor(
    public limit: number,
    private readonly windowMs: number,
  ) {}
  take(key: string, now = Date.now()) {
    let window = this.windows.get(key);
    if (!window || window.until <= now) {
      window = { count: 0, until: now + this.windowMs };
      this.windows.set(key, window);
    }
    if (this.windows.size > 10000)
      for (const [k, v] of this.windows) if (v.until <= now) this.windows.delete(k);
    return ++window.count <= this.limit;
  }
  reset() {
    this.windows.clear();
  }
}

/** Calendar date in Laos, where trips are taken, as YYYY-MM-DD. */
export const vientianeDate = (now: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/**
 * First letter of each word and a fixed three asterisks, so the mask reveals neither the
 * full name nor its length: "Synthetic Traveller" becomes "S*** T***".
 */
export const maskName = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (Array.from(word)[0] ?? '').toLocaleUpperCase('en') + '***')
    .join(' ');

export function publicView(
  result: {
    statuses: { insurance: { status: string }; teletour: { status: string } };
    traveller: Traveller | null;
    trip: { startDate: string; endDate: string } | null;
    issue?: { by: string; onBehalfOf: string } | null;
  },
  today: string,
): PublicVerification {
  const validity =
    !result.traveller || !result.trip
      ? 'CANNOT_CONFIRM'
      : result.trip.endDate < today
        ? 'EXPIRED'
        : 'VALID';
  const confirmed = validity !== 'CANNOT_CONFIRM';
  return {
    validity,
    traveller: confirmed ? { maskedName: maskName(result.traveller!.name) } : null,
    trip: confirmed ? { startDate: result.trip!.startDate, endDate: result.trip!.endDate } : null,
    insurance: { status: result.statuses.insurance.status },
    teletour: { status: result.statuses.teletour.status },
    ...(confirmed && result.issue
      ? { issue: { by: result.issue.by, onBehalfOf: result.issue.onBehalfOf } }
      : {}),
    checkedAt: new Date().toISOString(),
    demonstration: true,
    noCoverage: true,
    noPermit: true,
  };
}

const supportInput = z
  .object({
    topic: z.enum(supportTopics),
    message: z.string().trim().min(supportLimits.messageMin).max(supportLimits.messageMax),
    caseReference: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^ET-[A-Z0-9-]{1,40}$/, 'Use a case reference such as ET-2026-ABCD1234.')
      .or(z.literal(''))
      .optional(),
    replyChannel: z.enum(supportReplyChannels),
  })
  .strict();

type SupportRow = {
  id: string;
  tenant_id: string;
  topic: SupportRequest['topic'];
  message_cipher: string;
  case_reference: string | null;
  reply_channel: SupportRequest['replyChannel'];
  status: 'RECEIVED';
  created_at: Date;
};
const view = (row: SupportRow, key: string): SupportRequest => ({
  id: row.id,
  topic: row.topic,
  message: decrypt<string>(row.message_cipher, `${row.tenant_id}:${row.id}`, key),
  caseReference: row.case_reference,
  replyChannel: row.reply_channel,
  status: row.status,
  createdAt: new Date(row.created_at).toISOString(),
});

/**
 * Stores one contact request for the sender. Serialised per sender so the hourly and daily
 * limits hold under concurrent submits. RLS only lets the sender insert and count their own rows.
 */
export async function createSupportRequest(
  db: PoolClient,
  ctx: Context,
  input: unknown,
  key: string,
): Promise<SupportRequest> {
  const body = supportInput.parse(input);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,25))', [
    `support:${ctx.tenantId}:${ctx.userId}`,
  ]);
  const counts = (
    await db.query<{ hour: string; day: string }>(
      `SELECT count(*) FILTER (WHERE created_at > now()-interval '1 hour') AS hour,
              count(*) AS day
         FROM support_requests WHERE created_at > now()-interval '1 day'`,
    )
  ).rows[0];
  if (Number(counts.hour) >= supportLimits.perHour || Number(counts.day) >= supportLimits.perDay)
    fail(
      429,
      'SUPPORT_RATE_LIMIT',
      'You have sent several requests recently. Wait before sending another.',
    );
  const id = randomUUID();
  const row = (
    await db.query<SupportRow>(
      `INSERT INTO support_requests(id,tenant_id,user_id,topic,message_cipher,case_reference,reply_channel)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        id,
        ctx.tenantId,
        ctx.userId,
        body.topic,
        encrypt(body.message, `${ctx.tenantId}:${id}`, key),
        body.caseReference || null,
        body.replyChannel,
      ],
    )
  ).rows[0];
  return view(row, key);
}

/** The sender's own recent requests in the selected tenant (RLS enforces ownership). */
export async function listSupportRequests(db: PoolClient, key: string) {
  const rows = (
    await db.query<SupportRow>(
      'SELECT * FROM support_requests ORDER BY created_at DESC,id DESC LIMIT 20',
    )
  ).rows;
  return { items: rows.map((row) => view(row, key)) };
}
