import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { Integrations, loadIntegrationSettings } from './integrations.js';
import {
  alertOperations,
  deliveryAdapters,
  deliveryPolicy,
  runDeliveryBatch,
  runReceiptCheck,
} from './notifyDelivery.js';
import { errorClass, errorCode, log as writeLog, metrics } from './observability.js';
import { sealKeyring } from './domain.js';

// Notification delivery worker (ADR-096). A long-running process: every few seconds it claims
// a batch of due deliveries and settles them through the channel adapters. It connects with a
// login that holds only etravel_notify_job (infra/staging/bootstrap-notify-job.sql), and it
// needs the data key to open sealed destinations. Logs go through the ADR-048 allow-list
// logger: counts, modes and error classes only, never a destination, token or provider key.
// A failed batch, or deliveries that ran out of retries, also count in
// etravel_job_failures_total and raise one in-app notice to operations admins (NT6).

const log = (level: 'info' | 'error', event: string, fields: Record<string, unknown> = {}) =>
  writeLog(level, `notify_delivery.${event}`, { job: 'notify_delivery', ...fields });

/** Push receipts are read at most this often (they become available after ~15 minutes). */
const receiptEveryMs = 5 * 60 * 1000;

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
  // A wrong sealing keyring fails here, not at the first destination it opens (ADR-105).
  sealKeyring();
  const production = process.env.NODE_ENV === 'production';
  const integrations = new Integrations({
    production,
    integrations: loadIntegrationSettings(process.env),
  });
  const adapters = deliveryAdapters(integrations, { production });
  const mode = (channel: 'email' | 'sms' | 'push') =>
    adapters[channel] ? (adapters[channel].synthetic ? 'synthetic' : 'live') : 'off';
  log('info', 'started', {
    emailMode: mode('email'),
    smsMode: mode('sms'),
    pushMode: mode('push'),
  });
  let receiptsAt = 0;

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
        if (result.claimed) log('info', 'batch', result);
        if (result.exhausted) log('error', 'exhausted', { exhausted: result.exhausted });
        full = result.claimed >= deliveryPolicy.batchSize;
        if (Date.now() - receiptsAt >= receiptEveryMs) {
          receiptsAt = Date.now();
          const receipts = await runReceiptCheck(client, adapters.push);
          if (receipts.checked) log('info', 'receipts', receipts);
        }
      } finally {
        client.release();
      }
    } catch (error) {
      metrics.jobFailures.inc({ job: 'notify_delivery' });
      let alerted = false;
      try {
        const client = await pool.connect();
        try {
          alerted = await alertOperations(client, 'delivery', 'etravel_notify_job');
        } finally {
          client.release();
        }
      } catch {
        // The database is unreachable: the log line below is the only signal.
      }
      log('error', 'failed', { errorClass: errorClass(error), code: errorCode(error), alerted });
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
  log('info', 'stopped');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
