import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { decrypt } from './domain.js';
import type { Integrations } from './integrations.js';
import { liveDeliveryAdapter, type ReceiptOutcome } from './notifyProviders.js';
import { metrics } from './observability.js';
import { pushTokenAad } from './pushDevices.js';

// External notification delivery (ADR-096, migration 078). The worker claims due rows from
// notification_deliveries, opens the sealed destination, renders a short message and hands it
// to the channel adapter, then settles the row. Adapters are chosen per channel by the
// integration registry (ADR-047): synthetic outside production (sends nothing), off in
// production, and live only when deployment configuration names the contract and every
// provider setting (ADR-098, server/notifyProviders.ts).
//
// The message never carries claim, medical, payment or personal detail: it says only that
// there is an update on a case reference and asks the user to open the app, so a lock screen
// or a shared phone shows nothing sensitive. Logs carry counts and error classes only.

export const deliveryChannels = ['email', 'sms', 'push'] as const;
export type DeliveryChannel = (typeof deliveryChannels)[number];

export const deliveryPolicy = {
  /** Attempts before a retryable failure becomes FAILED. */
  maxAttempts: 5,
  /** Wait after attempt n (1-based) fails, in seconds: 1 min, 5 min, 30 min, 2 h. */
  backoffSeconds: [60, 300, 1800, 7200] as const,
  /** A notification older than this is not sent at all (it would only confuse). */
  maxAgeSeconds: 24 * 3600,
  /** Rows claimed per batch and how long a claim is held. */
  batchSize: 20,
  leaseSeconds: 120,
  /** One adapter call may take this long before it counts as a retryable timeout. */
  sendTimeoutMs: 10_000,
  /** Push receipts are read this long after the ticket (Expo recommends 15 minutes). */
  receiptDelaySeconds: 15 * 60,
} as const;

export const retryDelaySeconds = (attempt: number) =>
  deliveryPolicy.backoffSeconds[
    Math.min(Math.max(attempt, 1), deliveryPolicy.backoffSeconds.length) - 1
  ];

export type DeliveryMessage = {
  /** The delivery row id: adapters pass it to the provider as the idempotency key. */
  deliveryId: string;
  channel: DeliveryChannel;
  /** Email address, phone number or push token. Never logged. */
  destination: string;
  subject: string;
  text: string;
  /**
   * Opaque data a push carries so the app can open its inbox. No personal data. Email and SMS
   * adapters ignore it.
   */
  data: { notificationId: string; kind: string; reference?: string };
};

/** A provider answer the worker can act on. `code` is a short machine code, never provider text. */
export class DeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    /** The push token is no longer registered with the provider: stop using it. */
    readonly deviceGone = false,
  ) {
    super(code);
  }
}

export interface DeliveryAdapter {
  readonly channel: DeliveryChannel;
  /** True for the demonstration adapter: the row is settled with synthetic=true. */
  readonly synthetic: boolean;
  /** `ticketId`: a push ticket whose receipt is checked later (Expo). */
  send(message: DeliveryMessage): Promise<{ providerRef: string; ticketId?: string }>;
  /** Push receipts by ticket id; tickets without a receipt yet are left out. */
  receipts?(ids: string[]): Promise<Map<string, ReceiptOutcome>>;
}

/**
 * Demonstration adapter: sends nothing anywhere and answers with a synthetic reference. It
 * refuses to exist in production. It keeps the last 100 messages in memory only, so a local
 * tester or a test can see what would have gone out.
 */
export class SyntheticDeliveryAdapter implements DeliveryAdapter {
  readonly synthetic = true;
  readonly sent: DeliveryMessage[] = [];
  constructor(
    readonly channel: DeliveryChannel,
    config: { production: boolean },
  ) {
    if (config.production)
      throw new Error('The synthetic delivery adapter is not allowed in production.');
  }
  async send(message: DeliveryMessage) {
    this.sent.push(message);
    if (this.sent.length > 100) this.sent.shift();
    return { providerRef: `synthetic:${randomUUID()}` };
  }
}

const integrationFor = {
  email: 'notify.email',
  sms: 'notify.sms',
  push: 'notify.push',
} as const satisfies Record<DeliveryChannel, string>;

/**
 * The adapters this deployment wires: synthetic or live as the registry says, none when off.
 * A live mode exists only after loadIntegrationSettings accepted its contract reference and
 * provider settings, so building the live adapter here cannot meet a missing variable.
 */
export function deliveryAdapters(
  integrations: Integrations,
  config: { production: boolean },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
) {
  const adapters: Partial<Record<DeliveryChannel, DeliveryAdapter>> = {};
  for (const channel of deliveryChannels) {
    const mode = integrations.mode(integrationFor[channel]);
    if (mode === 'synthetic') adapters[channel] = new SyntheticDeliveryAdapter(channel, config);
    else if (mode === 'live')
      adapters[channel] = liveDeliveryAdapter(channel, env, config.production, fetchImpl);
  }
  return adapters;
}

/**
 * The text of every external message. Lao first, then English; no locale is stored per user
 * yet. The Lao lines are drafts for the Lao language review (ADR-096).
 */
export function deliveryText(reference: string | null) {
  const ref = reference && /^[A-Z]{2,3}-[A-Z0-9-]{1,40}$/.test(reference) ? reference : null;
  return {
    subject: ref ? `eTravel: update on ${ref}` : 'eTravel: new notification',
    text: ref
      ? `ມີການອັບເດດກ່ຽວກັບ ${ref}. ກະລຸນາເປີດ eTravel ເພື່ອອ່ານ.\nThere is an update on ${ref}. Open eTravel to read it.`
      : 'ທ່ານມີການແຈ້ງເຕືອນໃໝ່. ກະລຸນາເປີດ eTravel ເພື່ອອ່ານ.\nYou have a new notification. Open eTravel to read it.',
  };
}

type ClaimedRow = {
  id: string;
  channel: DeliveryChannel;
  attempts: number;
  notification_id: string;
  user_id: string;
  kind: string;
  reference: string | null;
  notified_at: Date;
  destination_sealed: string | null;
  devices: { id: string; platform: string; sealed: string }[] | null;
};

export type BatchResult = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
  /** Rows that failed for an operations reason (retries exhausted, credentials refused). */
  exhausted: number;
};

type Settle = {
  status: 'SENT' | 'FAILED' | 'SKIPPED' | 'PENDING';
  outcome: string | null;
  providerRef?: string;
  synthetic?: boolean;
  retrySeconds?: number;
  /** Operations must look: retries ran out or the provider refused our credentials. */
  alert?: boolean;
};

/** Runs `fn` in a short transaction as the worker role (ADR-096): nothing else is reachable. */
async function asWorker<T>(client: PoolClient, fn: () => Promise<T>) {
  await client.query('BEGIN');
  try {
    await client.query('SET LOCAL ROLE etravel_notify_job');
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

function withTimeout<T>(work: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DeliveryError('timeout', true)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const asDeliveryError = (error: unknown) =>
  error instanceof DeliveryError ? error : new DeliveryError('adapter_error', true);

/**
 * Claims one batch of due deliveries and settles each. Safe to run from several workers at
 * once (claims skip locked rows) and after a crash (an expired lease makes a row due again).
 */
export async function runDeliveryBatch(
  client: PoolClient,
  deps: {
    dataKey: string;
    adapters: Partial<Record<DeliveryChannel, DeliveryAdapter>>;
    now?: () => Date;
    limit?: number;
    sendTimeoutMs?: number;
  },
): Promise<BatchResult> {
  const now = deps.now ?? (() => new Date());
  const rows = await asWorker(
    client,
    async () =>
      (
        await client.query<ClaimedRow>('SELECT * FROM notify_delivery_claim($1,$2)', [
          deps.limit ?? deliveryPolicy.batchSize,
          deliveryPolicy.leaseSeconds,
        ])
      ).rows,
  );
  const result: BatchResult = {
    claimed: rows.length,
    sent: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
    exhausted: 0,
  };
  for (const row of rows) {
    const outcome = await deliver(row, deps, now(), client);
    await asWorker(client, () =>
      client.query('SELECT notify_delivery_settle($1,$2,$3,$4,$5,$6)', [
        row.id,
        outcome.status,
        outcome.outcome && /^[a-z][a-z_]{0,39}$/.test(outcome.outcome)
          ? outcome.outcome
          : outcome.outcome && 'adapter_error',
        outcome.providerRef ?? null,
        outcome.synthetic ?? null,
        outcome.retrySeconds ?? null,
      ]),
    );
    if (outcome.status === 'SENT') result.sent++;
    else if (outcome.status === 'PENDING') result.retried++;
    else if (outcome.status === 'FAILED') result.failed++;
    else result.skipped++;
    if (outcome.alert) result.exhausted++;
    metrics.notifyDeliveries.inc({ channel: row.channel, status: outcome.status.toLowerCase() });
  }
  // NT6: one in-app notice to operations admins (at most one per hour) when deliveries ran out
  // of retries or the provider refused our credentials. Never fails the batch.
  if (result.exhausted) {
    metrics.jobFailures.inc({ job: 'notify_delivery_exhausted' }, result.exhausted);
    await alertOperations(client, 'delivery.exhausted', 'etravel_notify_job');
  }
  return result;
}

/** Jobs that may raise an operations notice (migration 080, ops_job_failed). */
export type OperationsAlert = 'rollup' | 'delivery' | 'delivery.exhausted';

/**
 * Writes the operations notice for a failed job through ops_job_failed (migration 080), as
 * the job's own role. Returns false instead of throwing: a broken database must not turn a
 * job failure into a crash loop, and the log line and counter still report it.
 */
export async function alertOperations(
  client: PoolClient,
  job: OperationsAlert,
  role: 'etravel_notify_job' | 'etravel_gov_job',
) {
  try {
    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL ROLE ${role}`);
      await client.query('SELECT ops_job_failed($1)', [job]);
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } catch {
    return false;
  }
}

/**
 * Reads push receipts for tickets at least 15 minutes old (Expo) and revokes every device a
 * receipt reports gone (DeviceNotRegistered). Returns how many tickets were settled and how
 * many devices were pruned.
 */
export async function runReceiptCheck(
  client: PoolClient,
  adapter: DeliveryAdapter | undefined,
  limit = 300,
) {
  if (!adapter?.receipts) return { checked: 0, pruned: 0 };
  const tickets = await asWorker(client, async () =>
    (
      await client.query<{ ticket_id: string }>(
        'SELECT ticket_id FROM notify_push_receipts_due($1,$2)',
        [limit, deliveryPolicy.receiptDelaySeconds],
      )
    ).rows.map((r) => r.ticket_id),
  );
  if (!tickets.length) return { checked: 0, pruned: 0 };
  const receipts = await adapter.receipts(tickets);
  let pruned = 0;
  for (const [ticket, receipt] of receipts) {
    const gone = !receipt.ok && receipt.error.deviceGone;
    await asWorker(client, () =>
      client.query('SELECT notify_push_receipt_settle($1,$2,$3)', [
        ticket,
        receipt.ok ? 'ok' : receipt.error.code,
        gone,
      ]),
    );
    if (gone) pruned++;
  }
  if (pruned) metrics.pushDevicesPruned.inc({}, pruned);
  return { checked: receipts.size, pruned };
}

async function deliver(
  row: ClaimedRow,
  deps: Parameters<typeof runDeliveryBatch>[1],
  now: Date,
  client: PoolClient,
): Promise<Settle> {
  if (now.getTime() - new Date(row.notified_at).getTime() > deliveryPolicy.maxAgeSeconds * 1000)
    return { status: 'SKIPPED', outcome: 'expired' };
  const adapter = deps.adapters[row.channel];
  if (!adapter) return { status: 'SKIPPED', outcome: 'channel_off' };

  const targets: { destination: string; deviceId?: string }[] = [];
  try {
    if (row.channel === 'push') {
      for (const device of row.devices ?? [])
        targets.push({
          destination: decrypt<{ token: string }>(
            device.sealed,
            pushTokenAad(row.user_id),
            deps.dataKey,
          ).token,
          deviceId: device.id,
        });
    } else if (row.destination_sealed) {
      const sealed = decrypt<{ channel: string; destination: string }>(
        row.destination_sealed,
        `otp-destination:${row.user_id}`,
        deps.dataKey,
      );
      if (sealed.channel === row.channel) targets.push({ destination: sealed.destination });
    }
  } catch {
    // A destination sealed under another key cannot be opened; retrying would not help.
    return { status: 'FAILED', outcome: 'destination_unreadable' };
  }
  if (!targets.length) return { status: 'SKIPPED', outcome: 'no_destination' };

  const text = deliveryText(row.reference);
  const refs: string[] = [];
  const errors: DeliveryError[] = [];
  const tickets: { deviceId: string; ticketId: string }[] = [];
  for (const target of targets) {
    try {
      const sent = await withTimeout(
        adapter.send({
          deliveryId: row.id,
          channel: row.channel,
          destination: target.destination,
          ...text,
          data: {
            notificationId: row.notification_id,
            kind: row.kind,
            ...(row.reference ? { reference: row.reference } : {}),
          },
        }),
        deps.sendTimeoutMs ?? deliveryPolicy.sendTimeoutMs,
      );
      refs.push(sent.providerRef);
      if (sent.ticketId && target.deviceId)
        tickets.push({ deviceId: target.deviceId, ticketId: sent.ticketId });
    } catch (error) {
      const failure = asDeliveryError(error);
      errors.push(failure);
      if (failure.deviceGone && target.deviceId)
        await asWorker(client, () =>
          client.query('SELECT notify_device_gone($1)', [target.deviceId]),
        );
    }
  }
  // Push tickets are kept so their receipts can be read later (device pruning).
  for (const t of tickets)
    await asWorker(client, () =>
      client.query('SELECT notify_push_ticket($1,$2,$3)', [row.id, t.deviceId, t.ticketId]),
    );
  // One device reached is a delivered notification; the rest is the provider's housekeeping.
  if (refs.length)
    return {
      status: 'SENT',
      outcome: errors.length ? 'partial' : null,
      providerRef: refs.join(' ').slice(0, 200),
      synthetic: adapter.synthetic,
    };
  const retryable = errors.some((e) => e.retryable && !e.deviceGone);
  const code = (errors.find((e) => e.retryable) ?? errors[0]).code;
  if (retryable && row.attempts < deliveryPolicy.maxAttempts)
    return { status: 'PENDING', outcome: code, retrySeconds: retryDelaySeconds(row.attempts) };
  // A wrong address or a gone device is the user's; retries running out or refused
  // credentials are an operations problem.
  return {
    status: 'FAILED',
    outcome: code,
    alert: retryable || errors.some((e) => e.code === 'auth_rejected'),
  };
}
