import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { Integrations, loadIntegrationSettings } from './integrations.js';
import { deliveryAdapters, deliveryPolicy, runDeliveryBatch } from './notifyDelivery.js';

// Notification delivery worker (ADR-096). A long-running process: every few seconds it claims
// a batch of due deliveries and settles them through the channel adapters. It connects with a
// login that holds only etravel_notify_job (infra/staging/bootstrap-notify-job.sql), and it
// needs the data key to open sealed destinations. Logs counts only, never a destination.

const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(
    JSON.stringify({ at: new Date().toISOString(), job: 'notify_delivery', event, ...fields }),
  );

/** Seconds between polls when the queue is empty (5 to 300, default 15). */
export function pollSeconds(value = process.env.NOTIFY_POLL_SECONDS) {
  const seconds = Number(value ?? 15);
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 300 ? seconds : 15;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error('Set DATABASE_URL to the notify job login (member of etravel_notify_job).');
  const dataKey = process.env.DATA_ENCRYPTION_KEY ?? '';
  if (Buffer.from(dataKey, 'base64').length !== 32)
    throw new Error('DATA_ENCRYPTION_KEY (32 bytes, base64) is required to open destinations.');
  const production = process.env.NODE_ENV === 'production';
  const integrations = new Integrations({
    production,
    integrations: loadIntegrationSettings(process.env),
  });
  const adapters = deliveryAdapters(integrations, { production });
  log('started', {
    channels: Object.fromEntries(
      (['email', 'sms', 'push'] as const).map((c) => [c, adapters[c] ? 'synthetic' : 'off']),
    ),
  });

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  let stopping = false;
  let wake: (() => void) | undefined;
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      stopping = true;
      wake?.();
    });
  while (!stopping) {
    let full = false;
    try {
      const client = await pool.connect();
      try {
        const result = await runDeliveryBatch(client, { dataKey, adapters });
        if (result.claimed) log('batch', result);
        full = result.claimed >= deliveryPolicy.batchSize;
      } finally {
        client.release();
      }
    } catch (error) {
      log('failed', { errorClass: error instanceof Error ? error.name : 'unknown' });
    }
    if (full || stopping) continue;
    await new Promise<void>((done) => {
      const timer = setTimeout(done, pollSeconds() * 1000);
      wake = () => {
        clearTimeout(timer);
        done();
      };
    });
  }
  await pool.end();
  log('stopped');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
