import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { decrypt } from './domain.js';
import type { Integrations } from './integrations.js';
import { pushTokenAad } from './pushDevices.js';

// External notification delivery (ADR-096, migration 078). The worker claims due rows from
// notification_deliveries, opens the sealed destination, renders a short message and hands it
// to the channel adapter, then settles the row. Adapters are chosen per channel by the
// integration registry (ADR-047): synthetic outside production (sends nothing), off in
// production until a provider contract and a reviewed live adapter exist (Wave 2).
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
  /** Opaque data a push carries so the app can open its inbox. No personal data. */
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
  send(message: DeliveryMessage): Promise<{ providerRef: string }>;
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

/** The adapters this deployment wires: synthetic where the registry says so, none when off. */
export function deliveryAdapters(integrations: Integrations, config: { production: boolean }) {
  const adapters: Partial<Record<DeliveryChannel, DeliveryAdapter>> = {};
  for (const channel of deliveryChannels)
    if (integrations.mode(integrationFor[channel]) === 'synthetic')
      adapters[channel] = new SyntheticDeliveryAdapter(channel, config);
  // A live mode is refused at startup (no live adapter exists), so nothing else is wired.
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
};

type Settle = {
  status: 'SENT' | 'FAILED' | 'SKIPPED' | 'PENDING';
  outcome: string | null;
  providerRef?: string;
  synthetic?: boolean;
  retrySeconds?: number;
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
  const result: BatchResult = { claimed: rows.length, sent: 0, retried: 0, failed: 0, skipped: 0 };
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
  }
  return result;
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
  for (const target of targets) {
    try {
      const { providerRef } = await withTimeout(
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
      refs.push(providerRef);
    } catch (error) {
      const failure = asDeliveryError(error);
      errors.push(failure);
      if (failure.deviceGone && target.deviceId)
        await asWorker(client, () =>
          client.query('SELECT notify_device_gone($1)', [target.deviceId]),
        );
    }
  }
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
  return { status: 'FAILED', outcome: code };
}
