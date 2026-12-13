import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { loadConfig } from '../server/config.js';
import { Integrations, loadIntegrationSettings } from '../server/integrations.js';
import { DeliveryError, deliveryAdapters, type DeliveryMessage } from '../server/notifyDelivery.js';
import {
  ExpoPushAdapter,
  HttpsEmailAdapter,
  HttpsSmsAdapter,
  buildProviderConfig,
  e164,
  providerProblems,
  smsSegments,
} from '../server/notifyProviders.js';
import { configureLogging, log } from '../server/observability.js';
import { otpMessageText } from '../server/otpMessage.js';

// Contract tests for the live delivery adapters (ADR-098) against a local fake HTTP server:
// no real network, no real provider. Each provider's request shape, the retryable/permanent
// split, Lao text, Expo tickets and receipts, configuration refusal and secret handling.

type Seen = { path: string; headers: IncomingMessage['headers']; body: unknown };
type Reply = { status: number; body?: unknown; delayMs?: number };
let server: Server;
let base = '';
const seen: Seen[] = [];
const replies: Reply[] = [];

before(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      seen.push({ path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null });
      const reply = replies.shift() ?? { status: 200, body: { id: 'default-ref' } };
      setTimeout(() => {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});
const reset = (...next: Reply[]) => {
  seen.length = 0;
  replies.length = 0;
  replies.push(...next);
};

const emailKey = 'test-email-key-0123456789abcdef';
const smsKey = 'test-sms-key-0123456789abcdef';
const pushKey = 'test-expo-token-0123456789abcdef';
const env = () => ({
  NOTIFY_EMAIL_API_URL: `${base}/email`,
  NOTIFY_EMAIL_API_KEY: emailKey,
  NOTIFY_EMAIL_FROM: 'eTravel <no-reply@example.test>',
  NOTIFY_SMS_API_URL: `${base}/sms`,
  NOTIFY_SMS_API_KEY: smsKey,
  NOTIFY_SMS_SENDER_ID: 'eTravel',
  NOTIFY_PUSH_EXPO_ACCESS_TOKEN: pushKey,
  NOTIFY_PUSH_EXPO_URL: `${base}/--/api/v2/push/send`,
});
const message = (over: Partial<DeliveryMessage> = {}): DeliveryMessage => ({
  deliveryId: '6f7a3c1e-0000-4000-8000-000000000001',
  channel: 'email',
  destination: 'traveller@example.test',
  subject: 'eTravel: update on ET-2026-1A2B',
  text: 'There is an update on ET-2026-1A2B. Open eTravel to read it.',
  data: { notificationId: '6f7a3c1e-0000-4000-8000-000000000002', kind: 'claim.decided' },
  ...over,
});
const email = () => new HttpsEmailAdapter(buildProviderConfig('email', env(), false));
const sms = () => new HttpsSmsAdapter(buildProviderConfig('sms', env(), false));
const push = () => new ExpoPushAdapter(buildProviderConfig('push', env(), false));
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof DeliveryError, String(error));
    return [error.code, error.retryable, error.deviceGone];
  }
  return ['no error'];
};

test('email: one bearer-authorised JSON request with the delivery id as idempotency key', async () => {
  reset({ status: 202, body: { id: 'msg_123' } });
  assert.deepEqual(await email().send(message()), { providerRef: 'email:msg_123' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, '/email');
  assert.equal(seen[0].headers.authorization, `Bearer ${emailKey}`);
  assert.equal(seen[0].headers['idempotency-key'], message().deliveryId);
  assert.deepEqual(seen[0].body, {
    from: 'eTravel <no-reply@example.test>',
    to: ['traveller@example.test'],
    subject: message().subject,
    text: message().text,
  });
  // A provider reference that is not a short token is not stored.
  reset({ status: 200, body: { id: 'sent to traveller@example.test' } });
  assert.deepEqual(await email().send(message()), { providerRef: 'email:accepted' });
});

test('retryable failures: 429, 5xx, timeout and network errors leave the row for a retry', async () => {
  reset({ status: 429 }, { status: 503, body: { error: 'down for traveller@example.test' } });
  assert.deepEqual(await code(email().send(message())), ['rate_limited', true, false]);
  assert.deepEqual(await code(email().send(message())), ['provider_unavailable', true, false]);
  const slow = new HttpsEmailAdapter({
    ...buildProviderConfig('email', env(), false),
    timeoutMs: 50,
  });
  reset({ status: 200, delayMs: 400 });
  assert.deepEqual(await code(slow.send(message())), ['timeout', true, false]);
  const nowhere = new HttpsEmailAdapter({
    ...buildProviderConfig('email', env(), false),
    url: 'http://127.0.0.1:1/email',
  });
  assert.deepEqual(await code(nowhere.send(message())), ['network', true, false]);
});

test('permanent failures: bad request, refused credentials and bad addresses stop at once', async () => {
  reset({ status: 400, body: { message: 'invalid' } }, { status: 401 });
  assert.deepEqual(await code(email().send(message())), ['rejected', false, false]);
  assert.deepEqual(await code(email().send(message())), ['auth_rejected', false, false]);
  reset();
  assert.deepEqual(await code(email().send(message({ destination: 'not an address' }))), [
    'invalid_destination',
    false,
    false,
  ]);
  assert.equal(seen.length, 0, 'nothing is sent for a bad address');
});

test('sms: Lao text goes as Unicode with a segment count; only allowed Lao numbers', async () => {
  const lao = 'ມີການອັບເດດກ່ຽວກັບ ET-2026-1A2B. ກະລຸນາເປີດ eTravel ເພື່ອອ່ານ.';
  assert.deepEqual(smsSegments(lao), { encoding: 'ucs2', units: lao.length, segments: 1 });
  assert.equal(smsSegments('x'.repeat(160)).segments, 1);
  assert.equal(smsSegments('x'.repeat(161)).segments, 2);
  assert.equal(smsSegments('€'.repeat(80)).units, 160, 'GSM-7 extension characters count two');
  assert.equal(smsSegments('ກ'.repeat(71)).segments, 2);
  assert.equal(smsSegments('ກ'.repeat(134)).segments, 2);
  assert.equal(smsSegments('ກ'.repeat(135)).segments, 3);
  assert.deepEqual(
    ['+856 20 5555 1234', '020 5555 1234', '8562055551234', '030 555 1234', '5551234'].map(e164),
    ['+8562055551234', '+8562055551234', '+8562055551234', '+856305551234', null],
  );

  reset({ status: 200, body: { messageId: 'sms-77' } });
  const sent = await sms().send(
    message({ channel: 'sms', destination: '020 5555 1234', text: lao }),
  );
  assert.deepEqual(sent, { providerRef: 'sms:sms-77' });
  assert.equal(seen[0].headers.authorization, `Bearer ${smsKey}`);
  assert.equal(seen[0].headers['idempotency-key'], message().deliveryId);
  assert.deepEqual(seen[0].body, {
    from: 'eTravel',
    to: '+8562055551234',
    text: lao,
    unicode: true,
    reference: message().deliveryId,
  });

  // The bilingual one-time-code text fits the default segment limit, with the hotline.
  const otp = otpMessageText({ code: '123456', minutes: 10, hotline: '+856 21 000 000' });
  assert.ok(smsSegments(otp.text).segments <= buildProviderConfig('sms', env(), false).maxSegments);
  reset({ status: 200, body: { id: 'otp-1' } });
  await sms().send(message({ channel: 'sms', destination: '+8562055551234', text: otp.text }));

  reset();
  for (const [destination, text, expected] of [
    ['+6620000000', 'hi', 'destination_not_allowed'],
    ['not a number', 'hi', 'invalid_destination'],
    ['+8562055551234', 'ກ'.repeat(67 * 6 + 1), 'message_too_long'],
  ] as const)
    assert.deepEqual(await code(sms().send(message({ channel: 'sms', destination, text }))), [
      expected,
      false,
      false,
    ]);
  assert.equal(seen.length, 0, 'refused messages never reach the provider');
});

const expoToken = 'ExponentPushToken[provider-test-0001]';
test('push: Expo ticket ok, DeviceNotRegistered prunes, rate limit retries', async () => {
  reset(
    { status: 200, body: { data: [{ status: 'ok', id: 'XXXXXXXX-1111-2222-3333-444444444444' }] } },
    {
      status: 200,
      body: {
        data: [
          {
            status: 'error',
            message: `"${expoToken}" is not a registered push notification recipient`,
            details: { error: 'DeviceNotRegistered' },
          },
        ],
      },
    },
    {
      status: 200,
      body: { data: [{ status: 'error', details: { error: 'MessageRateExceeded' } }] },
    },
  );
  const adapter = push();
  const pushMessage = message({ channel: 'push', destination: expoToken });
  assert.deepEqual(await adapter.send(pushMessage), {
    providerRef: 'expo:XXXXXXXX-1111-2222-3333-444444444444',
    ticketId: 'XXXXXXXX-1111-2222-3333-444444444444',
  });
  assert.equal(seen[0].path, '/--/api/v2/push/send');
  assert.equal(seen[0].headers.authorization, `Bearer ${pushKey}`);
  assert.deepEqual(seen[0].body, [
    {
      to: expoToken,
      title: pushMessage.subject,
      body: pushMessage.text,
      data: pushMessage.data,
      sound: 'default',
      priority: 'high',
    },
  ]);
  assert.deepEqual(await code(adapter.send(pushMessage)), ['device_not_registered', false, true]);
  assert.deepEqual(await code(adapter.send(pushMessage)), ['rate_limited', true, false]);
  reset();
  assert.deepEqual(await code(adapter.send(message({ channel: 'push', destination: 'abc' }))), [
    'invalid_destination',
    false,
    false,
  ]);

  // Receipts: ok, gone, and a ticket without a receipt yet (left out, asked again later).
  reset({
    status: 200,
    body: {
      data: {
        'ticket-ok-0001': { status: 'ok' },
        'ticket-gone-001': { status: 'error', details: { error: 'DeviceNotRegistered' } },
      },
    },
  });
  const receipts = await adapter.receipts(['ticket-ok-0001', 'ticket-gone-001', 'ticket-later-1']);
  assert.equal(seen[0].path, '/--/api/v2/push/getReceipts');
  assert.deepEqual(seen[0].body, { ids: ['ticket-ok-0001', 'ticket-gone-001', 'ticket-later-1'] });
  assert.deepEqual(receipts.get('ticket-ok-0001'), { ok: true });
  const gone = receipts.get('ticket-gone-001');
  assert.ok(gone && !gone.ok && gone.error.deviceGone);
  assert.equal(receipts.has('ticket-later-1'), false);
});

test('secrets and destinations never reach JSON, inspect output, errors or log lines', async () => {
  const lines: string[] = [];
  const restore = configureLogging({ level: 'debug', write: (line) => lines.push(line) });
  try {
    const adapters = [email(), sms(), push()];
    for (const adapter of adapters) {
      const shown = JSON.stringify(adapter) + inspect(adapter, { depth: 5, showHidden: true });
      for (const secret of [emailKey, smsKey, pushKey]) assert.ok(!shown.includes(secret));
    }
    reset({ status: 401, body: { error: `bad key ${emailKey} for traveller@example.test` } });
    let failure: unknown;
    try {
      await email().send(message());
    } catch (error) {
      failure = error;
    }
    const text = `${(failure as Error).message} ${(failure as Error).stack} ${JSON.stringify(failure)}`;
    assert.ok(!text.includes(emailKey) && !text.includes('traveller@example.test'));
    // What the worker logs about a batch: allow-listed counts and codes only.
    log('error', 'notify_delivery.failed', {
      job: 'notify_delivery',
      code: (failure as DeliveryError).code,
      destination: 'traveller@example.test',
      apiKey: emailKey,
    });
    const logged = lines.join('\n');
    assert.match(logged, /"code":"auth_rejected"/);
    assert.ok(!logged.includes(emailKey) && !logged.includes('traveller@example.test'));
    // Configuration errors name variables, never their values.
    try {
      loadIntegrationSettings({
        ETRAVEL_LIVE_INTEGRATIONS: 'notify.sms',
        NOTIFY_SMS_CONTRACT_REF: 'SMS-CONTRACT-001',
        ...env(),
        NOTIFY_SMS_API_KEY: 'short key',
      });
      assert.fail('expected a refusal');
    } catch (error) {
      assert.match((error as Error).message, /NOTIFY_SMS_API_KEY must be the provider key/);
      assert.ok(!(error as Error).message.includes('short key'));
    }
  } finally {
    restore();
  }
});

test('ADR-047/098: live is accepted only with the contract reference and every provider setting', () => {
  // Contract but no credentials: refused, naming each missing variable.
  assert.throws(
    () =>
      loadIntegrationSettings({
        ETRAVEL_LIVE_INTEGRATIONS: 'notify.email',
        NOTIFY_EMAIL_CONTRACT_REF: 'EMAIL-CONTRACT-001',
      }),
    /missing provider settings: NOTIFY_EMAIL_API_URL is not set; NOTIFY_EMAIL_API_KEY is not set; NOTIFY_EMAIL_FROM is not set/,
  );
  // Credentials but no contract: refused.
  assert.throws(
    () => loadIntegrationSettings({ ETRAVEL_LIVE_INTEGRATIONS: 'notify.push', ...env() }),
    /requires NOTIFY_PUSH_CONTRACT_REF/,
  );
  // Credentials alone change nothing: still synthetic, nothing live.
  assert.deepEqual(loadIntegrationSettings(env()), { live: [], contracts: [] });
  // Plain HTTP is refused in production (only a local fake outside production may use it).
  assert.deepEqual(providerProblems('sms', env(), true), [
    'NOTIFY_SMS_API_URL must be an https:// URL.',
  ]);
  assert.deepEqual(providerProblems('sms', env(), false), []);
  assert.deepEqual(
    providerProblems(
      'email',
      { ...env(), NOTIFY_EMAIL_API_URL: 'https://u:p@mail.example.test/' },
      true,
    ),
    ['NOTIFY_EMAIL_API_URL must not carry credentials or a fragment.'],
  );
  assert.match(
    providerProblems('sms', { ...env(), NOTIFY_SMS_ALLOWED_PREFIXES: '856' }, false)[0],
    /ALLOWED_PREFIXES/,
  );

  // Everything present: accepted, and the worker wires the live adapters.
  const all = {
    ...env(),
    ETRAVEL_LIVE_INTEGRATIONS: 'notify.email,notify.sms,notify.push,otp.sms',
    NOTIFY_EMAIL_CONTRACT_REF: 'EMAIL-CONTRACT-001',
    NOTIFY_SMS_CONTRACT_REF: 'SMS-CONTRACT-001',
    NOTIFY_PUSH_CONTRACT_REF: 'EXPO-TERMS-2026',
    OTP_SMS_CONTRACT_REF: 'SMS-CONTRACT-001',
  };
  const settings = loadIntegrationSettings(all);
  assert.deepEqual([...settings.live].sort(), [
    'notify.email',
    'notify.push',
    'notify.sms',
    'otp.sms',
  ]);
  const integrations = new Integrations({ production: false, integrations: settings });
  assert.equal(integrations.mode('otp.email'), 'synthetic', 'only what was named goes live');
  const wired = deliveryAdapters(integrations, { production: false }, all);
  assert.ok(wired.email instanceof HttpsEmailAdapter);
  assert.ok(wired.sms instanceof HttpsSmsAdapter);
  assert.ok(wired.push instanceof ExpoPushAdapter);
  assert.ok(Object.values(wired).every((adapter) => !adapter.synthetic));
});

test('ADR-098: loadConfig still refuses a live channel without its credentials', () => {
  const names = ['ETRAVEL_LIVE_INTEGRATIONS', 'NOTIFY_SMS_CONTRACT_REF', ...Object.keys(env())];
  const prior = names.map((name) => process.env[name]);
  try {
    for (const name of names) delete process.env[name];
    process.env.ETRAVEL_LIVE_INTEGRATIONS = 'notify.sms';
    process.env.NOTIFY_SMS_CONTRACT_REF = 'SMS-CONTRACT-001';
    assert.throws(() => loadConfig(), /"notify\.sms" is missing provider settings/);
    Object.assign(process.env, env());
    assert.deepEqual(loadConfig().integrations.live, ['notify.sms']);
  } finally {
    names.forEach((name, index) => {
      if (prior[index] === undefined) delete process.env[name];
      else process.env[name] = prior[index];
    });
  }
});

test('NT7: the one-time-code message has a language, the lifetime, a warning and the hotline', () => {
  assert.deepEqual(otpMessageText({ code: '012345', minutes: 10, lang: 'en' }), {
    subject: 'Your eTravel sign-in code',
    text: 'Your eTravel code is 012345. It expires in 10 minutes.\nNever share this code. eTravel staff will never ask for it.',
  });
  const lo = otpMessageText({
    code: '012345',
    minutes: 10,
    lang: 'lo',
    hotline: '+856 21 000 000',
  });
  assert.equal(lo.subject, 'ລະຫັດເຂົ້າສູ່ລະບົບ eTravel ຂອງທ່ານ');
  assert.match(
    lo.text,
    /^ລະຫັດ eTravel ຂອງທ່ານແມ່ນ 012345\. ໃຊ້ໄດ້ 10 ນາທີ\.\n.*\nຊ່ວຍເຫຼືອ: \+856 21 000 000$/,
  );
  const both = otpMessageText({ code: '012345', minutes: 10, hotline: '<script>' });
  assert.match(both.text, /^ລະຫັດ.*\n\nYour eTravel code is 012345/s);
  assert.ok(!both.text.includes('script'), 'a hotline that is not a phone number is left out');
  assert.throws(() => otpMessageText({ code: '12', minutes: 10 }));
});
