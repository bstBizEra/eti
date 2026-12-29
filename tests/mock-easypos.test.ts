// The mock EASYPOS sandbox page (scripts/mock-easypos.ts): what each button sends, and that
// another website cannot press them. What eTravel does with a notice is in easypos.test.ts.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EasyposError,
  EasyposGateway,
  easyposNotice,
  easyposReference,
  easyposRequest,
  easyposSettings,
} from '../server/easypos.js';
import { mockEasypos } from '../scripts/mock-easypos.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const mock = mockEasypos({
  publicKey: createPublicKey(privateKey),
  partnerId: 'TESTPARTNER',
  merchantId: 'TESTMERCHANT',
});
const delivered: Record<string, unknown>[] = [];
const etravel = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const { eventType, data } = JSON.parse(body);
    assert.equal(eventType, 'PAYMENT_CONFIRMED');
    delivered.push(data);
    res.writeHead(200).end('{}');
  });
});
let url = '',
  gateway: EasyposGateway;
const env = () => ({
  PAYMENT_GATEWAY: 'easypos-sandbox',
  EASYPOS_BASE_URL: url,
  EASYPOS_PARTNER_ID: 'TESTPARTNER',
  EASYPOS_MERCHANT_ID: 'TESTMERCHANT',
  EASYPOS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  EASYPOS_WEBHOOK_IPS: '127.0.0.1',
});

before(async () => {
  url = await mock.listen();
  await new Promise<void>((done) => etravel.listen(0, '127.0.0.1', done));
  gateway = new EasyposGateway(easyposSettings(env(), false)!);
  gateway.retryDelaysMs = [5, 5];
});
after(async () => {
  await mock.close();
  await new Promise((done) => etravel.close(done));
});

/** fetch cannot set Host, so this goes through node:http. */
const call = (method: string, path: string, headers: IncomingHttpHeaders = {}) =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((done, failed) =>
    request(url + path, { method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => done({ status: res.statusCode!, headers: res.headers, text }));
    })
      .on('error', failed)
      .end(),
  );
const press = async (path: string) => (await call('POST', '/mock/' + path)).status;
const makeCode = async (amountKip = 185000, using = gateway) => {
  const reference = easyposReference();
  return {
    reference,
    ...(await using.create(easyposRequest(using.settings, { reference, amountKip }))),
  };
};

test('the page exists only when the mock is run by hand', async () => {
  for (const path of ['/', '/mock/state']) assert.equal((await call('GET', path)).status, 404);
  mock.notifyTo(`http://127.0.0.1:${(etravel.address() as AddressInfo).port}/notice`);
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.text, /This is not EASYPOS/);
  const nonce = /script-src 'nonce-([^']+)'/.exec(
    String(page.headers['content-security-policy']),
  )![1];
  assert.ok(page.text.includes(`<script nonce="${nonce}">`));
  assert.ok(!page.text.includes('NONCE'));
});

test('another website cannot read the page or press its buttons', async () => {
  const { reference } = await makeCode();
  const host = new URL(url).host;
  const before = delivered.length;
  for (const headers of [
    { host: 'attacker.example.invalid' },
    { host, origin: 'https://attacker.example.invalid' },
    { host, origin: 'null' },
  ]) {
    assert.equal((await call('POST', `/mock/pay/${reference}`, headers)).status, 403);
    assert.equal((await call('GET', '/mock/state', headers)).status, 403);
  }
  assert.equal(delivered.length, before);
  const own = await call('POST', `/mock/pay/${reference}`, { host, origin: url });
  assert.equal(own.status, 200);
  assert.equal(delivered.length, before + 1);
});

test('each button sends the documented notice with one thing changed', async () => {
  const { reference, providerRef, expiresAt } = await makeCode();
  const correct = {
    uuid: reference,
    amount: 185000,
    paymenBank: 'LDB',
    currency: 'LAK',
    billId: providerRef,
    paidStatus: 'FNLD',
    partnerId: 'TESTPARTNER',
  };
  assert.equal(await press(`again/${reference}`), 404, 'nothing to repeat yet');
  const changes = {
    'wrong-amount': { amount: 186000 },
    'wrong-bill': { billId: 'MOCK-ANOTHER-BILL' },
    'wrong-partner': { partnerId: 'ANOTHERPARTNER' },
    'unknown-status': { paidStatus: 'PENDING' },
    late: {},
    pay: {},
  };
  for (const [action, change] of Object.entries(changes)) {
    assert.equal(await press(`${action}/${reference}`), 200);
    const { paymentAt, ...rest } = delivered.at(-1)!;
    assert.deepEqual(rest, { ...correct, ...change }, action);
    assert.ok(easyposNotice.safeParse(delivered.at(-1)).success);
    assert.equal(Date.parse(String(paymentAt)) > expiresAt.getTime(), action === 'late', action);
  }
  assert.equal(await press(`again/${reference}`), 200);
  assert.deepEqual(delivered.at(-1), delivered.at(-2));
  assert.equal(await press('unknown-reference'), 200);
  assert.equal(String(delivered.at(-1)!.uuid).length, 14);
  assert.equal(await press('pay/ET000000000000'), 404);
  assert.equal(await press(`constructor/${reference}`), 404);
});

test('the next QR request can be refused, lose its reply or find no service', async () => {
  const kind = (expected: string, code: string) => (error: unknown) =>
    error instanceof EasyposError && error.kind === expected && error.code === code;
  await press('next/refuse');
  await assert.rejects(makeCode(), kind('refused', 'PAYMENT_PARTNER_IP_DENIED'));
  await press('next/down');
  await assert.rejects(makeCode(), kind('unavailable', 'PAYMENT_PARTNER_NONCE_STORE_UNAVAILABLE'));
  const before = mock.transactions.size;
  await press('next/lose-reply');
  await makeCode();
  assert.equal(mock.transactions.size, before + 1);
  await press('next/down');
  await press('next/normal');
  await makeCode();
  assert.equal(await press('next/toString'), 404);
});

test('an unknown partner gets the documented answer, and the log holds no secrets', async () => {
  const other = new EasyposGateway(
    easyposSettings({ ...env(), EASYPOS_PARTNER_ID: 'NOBODY' }, false)!,
  );
  await assert.rejects(
    makeCode(1000, other),
    (error) => error instanceof EasyposError && error.code === 'PAYMENT_PARTNER_UNKNOWN',
  );
  const state = (await call('GET', '/mock/state')).text;
  assert.match(state, /PAYMENT_PARTNER_UNKNOWN/);
  for (const { headers } of mock.received)
    for (const name of ['x-signature', 'x-partner-nonce'])
      assert.ok(!state.includes(String(headers[name])));
});
