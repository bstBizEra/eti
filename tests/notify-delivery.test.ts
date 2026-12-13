import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { encrypt } from '../server/domain.js';
import { Integrations } from '../server/integrations.js';
import {
  DeliveryError,
  SyntheticDeliveryAdapter,
  alertOperations,
  runReceiptCheck,
  deliveryAdapters,
  deliveryPolicy,
  deliveryText,
  retryDelaySeconds,
  runDeliveryBatch,
  type DeliveryAdapter,
  type DeliveryChannel,
} from '../server/notifyDelivery.js';
import type { ReceiptOutcome } from '../server/notifyProviders.js';
import { pollSeconds } from '../server/notifyWorker.js';
import { pushTokenHash } from '../server/pushDevices.js';

// External notification delivery (ADR-096, migration 078). Users and tenants are made per run;
// every check on the queue looks only at this file's notifications, because other test files
// share the database and may queue deliveries of their own.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const ids = { tenantA: randomUUID(), tenantB: randomUUID(), a: randomUUID(), b: randomUUID() };
const token = (n: number) => `ExponentPushToken[delivery-test-${n}-${randomUUID().slice(0, 8)}]`;
const phone = '+8562055500000';
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let a: Actor, b: Actor;
const notificationIds: string[] = [];

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const post = (actor: Actor, path: string, body: unknown) =>
  actor.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', actor.csrf)
    .set('X-Tenant-ID', actor.tenant)
    .send(body as object);

/** A notification written directly (as the owner), as any event path would write one. */
async function notification(userId: string, tenantId: string, reference = 'ET-TEST-DLV1') {
  const id = randomUUID();
  notificationIds.push(id);
  await db.pool.query(
    `INSERT INTO notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
     VALUES($1,$2,$3,NULL,'application.submitted','notifications.application.submitted',$4,$5)`,
    [id, userId, tenantId, randomUUID(), JSON.stringify({ reference })],
  );
  return id;
}
async function deliveries(notificationId: string) {
  return (
    await db.pool.query<{
      id: string;
      channel: DeliveryChannel;
      status: string;
      attempts: number;
      outcome: string | null;
      provider_ref: string | null;
      synthetic: boolean | null;
    }>(
      'SELECT id,channel,status,attempts,outcome,provider_ref,synthetic FROM notification_deliveries WHERE notification_id=$1 ORDER BY channel',
      [notificationId],
    )
  ).rows;
}
/** Runs batches until none of this file's rows is due. */
async function drain(adapters: Partial<Record<DeliveryChannel, DeliveryAdapter>>, now?: Date) {
  const client = await db.pool.connect();
  try {
    for (let i = 0; i < 20; i++) {
      await runDeliveryBatch(client, {
        dataKey: db.config.key,
        adapters,
        limit: 100,
        ...(now ? { now: () => now } : {}),
      });
      const due = await client.query(
        `SELECT 1 FROM notification_deliveries WHERE status='PENDING' AND next_attempt_at<=now()
          AND notification_id=ANY($1::uuid[])`,
        [notificationIds],
      );
      if (!due.rowCount) return;
    }
  } finally {
    client.release();
  }
}
const adapters = () => ({
  email: new SyntheticDeliveryAdapter('email', { production: false }),
  sms: new SyntheticDeliveryAdapter('sms', { production: false }),
  push: new SyntheticDeliveryAdapter('push', { production: false }),
});
/** Synthetic adapters that fail, in order, only for one notification (other files share the queue). */
function failingFor(
  notificationId: string,
  plan: Partial<Record<DeliveryChannel, DeliveryError[]>>,
) {
  const wired = adapters();
  for (const channel of Object.keys(plan) as DeliveryChannel[]) {
    const inner = wired[channel];
    const send = inner.send.bind(inner);
    inner.send = async (message) => {
      const next = message.data.notificationId === notificationId && plan[channel]!.shift();
      if (next) throw next;
      return send(message);
    };
  }
  return wired;
}
const makeDue = (notificationId: string) =>
  db.pool.query(
    "UPDATE notification_deliveries SET next_attempt_at=now() WHERE notification_id=$1 AND status='PENDING'",
    [notificationId],
  );

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [tenant, user] of [
    [ids.tenantA, ids.a],
    [ids.tenantB, ids.b],
  ]) {
    await db.pool.query("INSERT INTO organisations(id,name,kind) VALUES($1,$2,'individual')", [
      tenant,
      'Delivery test traveller',
    ]);
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Delivery test user')",
      [user, user],
    );
    await db.pool.query(
      "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')",
      [user, tenant],
    );
  }
  // User A signed up with a verified phone (migration 019); user B has no destination.
  await db.pool.query(
    "INSERT INTO otp_identities(user_id,channel,destination_hash,destination_sealed) VALUES($1,'sms',$2,$3)",
    [
      ids.a,
      randomUUID().replace(/-/g, '').repeat(2),
      encrypt({ channel: 'sms', destination: phone }, `otp-destination:${ids.a}`, config.key),
    ],
  );
  [a, b] = await Promise.all([signIn(ids.a), signIn(ids.b)]);
});
after(async () => {
  if (db) {
    await db.pool.query(
      'DELETE FROM push_receipts WHERE delivery_id IN (SELECT id FROM notification_deliveries WHERE notification_id=ANY($1::uuid[]))',
      [notificationIds],
    );
    await db.pool.query(
      'DELETE FROM notification_deliveries WHERE notification_id=ANY($1::uuid[])',
      [notificationIds],
    );
    await db.pool.query('DELETE FROM push_devices WHERE user_id=ANY($1::uuid[])', [[ids.a, ids.b]]);
  }
  await app?.close();
});

test('ADR-096: a push token is registered sealed, for the signed-in user only', async () => {
  const mine = token(1);
  const added = (
    await post(a, '/notifications/devices', { token: mine, platform: 'ios' }).expect(201)
  ).body;
  assert.equal(added.registered, true);
  const { rows } = await db.pool.query(
    'SELECT user_id,platform,token_hash,token_sealed,revoked_at FROM push_devices WHERE id=$1',
    [added.deviceId],
  );
  assert.equal(rows[0].user_id, ids.a);
  assert.equal(rows[0].token_hash, pushTokenHash(db.config.key, mine));
  assert.ok(!rows[0].token_sealed.includes('delivery-test'), 'the token is never stored in clear');

  for (const body of [
    { token: 'short', platform: 'ios' },
    { token: mine, platform: 'web' },
    { token: mine },
    { token: mine, platform: 'ios', userId: ids.b },
    { token: `${mine}<script>`, platform: 'android' },
  ])
    await post(a, '/notifications/devices', body).expect(422);
  // CSRF is required like every other write.
  await a.agent
    .post('/api/v1/notifications/devices')
    .set('Origin', origin)
    .set('X-Tenant-ID', a.tenant)
    .send({ token: mine, platform: 'ios' })
    .expect(403);

  // Another user cannot remove A's device; A can.
  assert.equal(
    (await post(b, '/notifications/devices/remove', { token: mine }).expect(201)).body.removed,
    false,
  );
  assert.equal(
    (await post(a, '/notifications/devices/remove', { token: mine }).expect(201)).body.removed,
    true,
  );
  // The same phone signing in as B moves to B and is active again.
  await post(b, '/notifications/devices', { token: mine, platform: 'ios' }).expect(201);
  const moved = await db.pool.query(
    'SELECT user_id,revoked_at FROM push_devices WHERE token_hash=$1',
    [pushTokenHash(db.config.key, mine)],
  );
  assert.equal(moved.rows[0].user_id, ids.b);
  assert.equal(moved.rows[0].revoked_at, null);
  await post(b, '/notifications/devices/remove', { token: mine }).expect(201);
});

test('ADR-096: the runtime role cannot read the queue or devices, or act as the worker', async () => {
  await db.tx({ userId: ids.a, tenantId: ids.tenantA }, async (c) => {
    for (const sql of [
      'SELECT 1 FROM notification_deliveries',
      'SELECT 1 FROM push_devices',
      'SELECT * FROM notify_delivery_claim(10,60)',
      `SELECT notify_delivery_settle('${randomUUID()}','SENT','x',NULL,true,NULL)`,
      `SELECT notify_device_gone('${randomUUID()}')`,
    ]) {
      await c.query('SAVEPOINT probe');
      await assert.rejects(c.query(sql), /permission denied/, sql);
      await c.query('ROLLBACK TO SAVEPOINT probe');
    }
  });
});

test('ADR-096: a notification queues one delivery per reachable channel', async () => {
  // A has a phone but no device yet: SMS only. B has neither: nothing queued.
  const first = await notification(ids.a, ids.tenantA);
  assert.deepEqual(
    (await deliveries(first)).map((d) => [d.channel, d.status, d.attempts]),
    [['sms', 'PENDING', 0]],
  );
  assert.deepEqual(await deliveries(await notification(ids.b, ids.tenantB)), []);

  await post(a, '/notifications/devices', { token: token(2), platform: 'android' }).expect(201);
  const second = await notification(ids.a, ids.tenantA);
  assert.deepEqual(
    (await deliveries(second)).map((d) => d.channel),
    ['push', 'sms'],
  );
  // The same event recorded twice is one notification, so still one delivery per channel.
  await assert.rejects(
    db.pool.query(
      `INSERT INTO notifications(id,user_id,tenant_id,kind,title_key,source_id,params)
       SELECT gen_random_uuid(),user_id,tenant_id,kind,title_key,source_id,params FROM notifications WHERE id=$1`,
      [second],
    ),
    /duplicate key/,
  );
});

test('ADR-096: the synthetic adapters settle deliveries SENT with a short, neutral message', async () => {
  const id = await notification(ids.a, ids.tenantA, 'ET-TEST-DLV2');
  const wired = adapters();
  await drain(wired);
  const rows = await deliveries(id);
  assert.deepEqual(
    rows.map((d) => [d.channel, d.status, d.attempts, d.synthetic]),
    [
      ['push', 'SENT', 1, true],
      ['sms', 'SENT', 1, true],
    ],
  );
  assert.ok(rows.every((d) => d.provider_ref?.startsWith('synthetic:')));
  const sms = wired.sms.sent.find((m) => m.data.notificationId === id)!;
  assert.equal(sms.destination, phone, 'the sealed phone number is opened only in the worker');
  assert.equal(sms.deliveryId, rows[1].id, 'the delivery id is the idempotency key');
  assert.match(sms.text, /ET-TEST-DLV2/);
  assert.deepEqual(Object.keys(sms.data).sort(), ['kind', 'notificationId', 'reference']);
  const push = wired.push.sent.find((m) => m.data.notificationId === id)!;
  assert.match(push.destination, /^ExponentPushToken\[delivery-test-2-/);
  assert.equal(wired.email.sent.length, 0, 'A has no email destination');

  // A settled row is never sent again.
  const again = adapters();
  await drain(again);
  assert.equal(again.sms.sent.filter((m) => m.data.notificationId === id).length, 0);
});

test('ADR-096: retryable failures back off, then succeed or fail after the last attempt', async () => {
  const id = await notification(ids.a, ids.tenantA);
  const wired = failingFor(id, {
    sms: [new DeliveryError('provider_busy', true)],
    push: [new DeliveryError('Rejected: +856 20 555', false)],
  });
  await drain(wired);
  let rows = await deliveries(id);
  assert.deepEqual(
    rows.map((d) => [d.channel, d.status, d.attempts, d.outcome]),
    [
      ['push', 'FAILED', 1, 'adapter_error'],
      ['sms', 'PENDING', 1, 'provider_busy'],
    ],
    'a permanent failure stops at once; provider text never reaches the row',
  );
  const next = await db.pool.query(
    'SELECT extract(epoch FROM next_attempt_at-now()) AS s FROM notification_deliveries WHERE id=$1',
    [rows[1].id],
  );
  assert.ok(Number(next.rows[0].s) > 50 && Number(next.rows[0].s) <= 60, 'one minute later');
  await makeDue(id);
  await drain(wired);
  rows = await deliveries(id);
  assert.deepEqual([rows[1].status, rows[1].attempts], ['SENT', 2]);

  // Five retryable failures in a row end FAILED.
  const busy = await notification(ids.a, ids.tenantA);
  const failing = failingFor(busy, {
    sms: Array.from(
      { length: deliveryPolicy.maxAttempts + 2 },
      () => new DeliveryError('timeout', true),
    ),
  });
  for (let i = 0; i < deliveryPolicy.maxAttempts; i++) {
    await drain(failing);
    await makeDue(busy);
  }
  const sms = (await deliveries(busy)).find((d) => d.channel === 'sms')!;
  assert.deepEqual(
    [sms.status, sms.attempts, sms.outcome],
    ['FAILED', deliveryPolicy.maxAttempts, 'timeout'],
  );
});

test('ADR-096: a device the provider reports gone is revoked', async () => {
  const gone = token(3);
  await post(b, '/notifications/devices', { token: gone, platform: 'ios' }).expect(201);
  const id = await notification(ids.b, ids.tenantB);
  const wired = failingFor(id, {
    push: [new DeliveryError('device_not_registered', false, true)],
  });
  await drain(wired);
  const [push] = await deliveries(id);
  assert.deepEqual(
    [push.channel, push.status, push.outcome],
    ['push', 'FAILED', 'device_not_registered'],
  );
  const device = await db.pool.query('SELECT revoked_at FROM push_devices WHERE token_hash=$1', [
    pushTokenHash(db.config.key, gone),
  ]);
  assert.notEqual(device.rows[0].revoked_at, null);
  // No device left: the next notification queues nothing for B.
  assert.deepEqual(await deliveries(await notification(ids.b, ids.tenantB)), []);
});

test('ADR-096: a channel that is off, or a stale notification, is skipped and never sent later', async () => {
  const off = await notification(ids.a, ids.tenantA);
  await drain({});
  assert.deepEqual(
    (await deliveries(off)).map((d) => [d.channel, d.status, d.outcome]),
    [
      ['push', 'SKIPPED', 'channel_off'],
      ['sms', 'SKIPPED', 'channel_off'],
    ],
  );
  const stale = await notification(ids.a, ids.tenantA);
  const wired = adapters();
  await drain(wired, new Date(Date.now() + (deliveryPolicy.maxAgeSeconds + 60) * 1000));
  assert.ok(
    (await deliveries(stale)).every((d) => d.status === 'SKIPPED' && d.outcome === 'expired'),
  );
  assert.equal(wired.sms.sent.filter((m) => m.data.notificationId === stale).length, 0);
});

test('ADR-096: production wires no adapter, and the synthetic one refuses production', () => {
  const none = { live: [], contracts: [] };
  assert.deepEqual(
    deliveryAdapters(new Integrations({ production: true, integrations: none }), {
      production: true,
    }),
    {},
  );
  const dev = deliveryAdapters(new Integrations({ production: false, integrations: none }), {
    production: false,
  });
  assert.deepEqual(Object.keys(dev).sort(), ['email', 'push', 'sms']);
  assert.ok(Object.values(dev).every((adapter) => adapter.synthetic));
  assert.throws(() => new SyntheticDeliveryAdapter('sms', { production: true }), /not allowed/);
});

test('ADR-096: message text names only the reference; retry and poll bounds hold', () => {
  const withRef = deliveryText('ET-2026-1A2B3C4D');
  assert.equal(withRef.subject, 'eTravel: update on ET-2026-1A2B3C4D');
  assert.match(withRef.text, /^ມີການອັບເດດ.*\nThere is an update on ET-2026-1A2B3C4D\./);
  for (const bad of [null, 'Synthetic Traveller', 'ET-<b>'])
    assert.equal(deliveryText(bad).subject, 'eTravel: new notification');
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(retryDelaySeconds), [60, 300, 1800, 7200, 7200, 7200]);
  assert.deepEqual(
    ['5', '300', '4', '301', 'x', undefined].map(pollSeconds),
    [5, 300, 15, 15, 15, 15],
  );
});

test('ADR-098: a push ticket is kept and its receipt revokes a device reported gone', async () => {
  const gone = token(4);
  await post(a, '/notifications/devices', { token: gone, platform: 'android' }).expect(201);
  const id = await notification(ids.a, ids.tenantA);
  const ticket = `T${randomUUID()}`.slice(0, 36);
  const answers = new Map<string, ReceiptOutcome>();
  const live: DeliveryAdapter = {
    channel: 'push',
    synthetic: false,
    async send(message) {
      if (message.data.notificationId !== id || message.destination !== gone)
        return { providerRef: 'expo:other' };
      return { providerRef: `expo:${ticket}`, ticketId: ticket };
    },
    async receipts(tickets) {
      return new Map(tickets.filter((t) => answers.has(t)).map((t) => [t, answers.get(t)!]));
    },
  };
  await drain({ ...adapters(), push: live });
  const push = (await deliveries(id)).find((d) => d.channel === 'push')!;
  assert.deepEqual([push.status, push.synthetic], ['SENT', false]);
  const stored = await db.pool.query(
    'SELECT delivery_id,checked_at FROM push_receipts WHERE ticket_id=$1',
    [ticket],
  );
  assert.equal(stored.rows[0].delivery_id, push.id);

  const client = await db.pool.connect();
  try {
    // Too young: not asked yet. After 15 minutes, a receipt reporting the device gone revokes it.
    assert.deepEqual(await runReceiptCheck(client, live), { checked: 0, pruned: 0 });
    await db.pool.query(
      "UPDATE push_receipts SET created_at=now()-interval '16 minutes' WHERE ticket_id=$1",
      [ticket],
    );
    answers.set(ticket, {
      ok: false,
      error: new DeliveryError('device_not_registered', false, true),
    });
    const result = await runReceiptCheck(client, live);
    assert.ok(result.checked >= 1 && result.pruned >= 1);
  } finally {
    client.release();
  }
  const device = await db.pool.query('SELECT revoked_at FROM push_devices WHERE token_hash=$1', [
    pushTokenHash(db.config.key, gone),
  ]);
  assert.notEqual(device.rows[0].revoked_at, null);
  const settled = await db.pool.query('SELECT outcome FROM push_receipts WHERE ticket_id=$1', [
    ticket,
  ]);
  assert.equal(settled.rows[0].outcome, 'device_not_registered');
  // The runtime role cannot read tickets or call the receipt functions.
  await db.tx({ userId: ids.a, tenantId: ids.tenantA }, async (c) => {
    for (const sql of [
      'SELECT 1 FROM push_receipts',
      'SELECT * FROM notify_push_receipts_due(10,60)',
      `SELECT notify_push_receipt_settle('${ticket}','ok',false)`,
      "SELECT ops_job_failed('rollup')",
    ]) {
      await c.query('SAVEPOINT probe');
      await assert.rejects(c.query(sql), /permission denied/, sql);
      await c.query('ROLLBACK TO SAVEPOINT probe');
    }
  });
});

test('NT6: a failed job or exhausted deliveries notify operations admins once an hour', async () => {
  const opsTenant = randomUUID(),
    admin = randomUUID(),
    staff = randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name,kind) VALUES($1,$2,'operations')", [
    opsTenant,
    'NT6 test operations',
  ]);
  for (const [user, role] of [
    [admin, 'admin'],
    [staff, 'staff'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'NT6 test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      opsTenant,
      role,
    ]);
  }
  const notices = async (user: string) =>
    (
      await db.pool.query<{ kind: string; params: object; case_id: string | null }>(
        "SELECT kind,params,case_id FROM notifications WHERE user_id=$1 AND kind LIKE 'ops.%' ORDER BY kind",
        [user],
      )
    ).rows;
  const client = await db.pool.connect();
  try {
    assert.equal(await alertOperations(client, 'rollup', 'etravel_gov_job'), true);
    assert.equal(await alertOperations(client, 'rollup', 'etravel_gov_job'), true);
    assert.equal(await alertOperations(client, 'delivery', 'etravel_notify_job'), true);
    // An unknown job name is refused by the function.
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE etravel_notify_job');
    await assert.rejects(client.query("SELECT ops_job_failed('payroll')"), /OPS_JOB_UNKNOWN/);
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
  assert.deepEqual(
    (await notices(admin)).map((n) => [n.kind, n.params, n.case_id]),
    [
      ['ops.job.failed.delivery', {}, null],
      ['ops.job.failed.rollup', {}, null],
    ],
    'one notice per job per hour, no data in params',
  );
  assert.deepEqual(await notices(staff), [], 'admins only');

  // A delivery that runs out of retries raises the delivery notice through the batch.
  const busy = await notification(ids.a, ids.tenantA);
  const failing = failingFor(busy, {
    sms: Array.from(
      { length: deliveryPolicy.maxAttempts },
      () => new DeliveryError('timeout', true),
    ),
  });
  for (let i = 0; i < deliveryPolicy.maxAttempts; i++) {
    await drain(failing);
    await makeDue(busy);
  }
  assert.ok((await notices(admin)).some((n) => n.kind === 'ops.delivery.exhausted'));
  await db.pool.query('UPDATE memberships SET active=false WHERE tenant_id=$1', [opsTenant]);
});
