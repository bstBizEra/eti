import { spawn } from 'node:child_process';
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  verify,
  type KeyObject,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { canonicalString, easyposCreatePath, keyFingerprint } from '../server/easypos.js';

/**
 * A local stand-in for the EASYPOS partner gateway (ADR-106), written from the partner API
 * v1.0 document: it checks the signature, freshness, nonce and idempotency key as described
 * there and answers with the documented codes. It is not EASYPOS and its QR cannot be paid.
 * Used by the tests and, for a manual walk-through, `npm run dev:easypos`: its page at `/`
 * lists the QR codes it made and sends the payment notices, right and wrong, by button.
 */
type Answer = { status: number; body: Record<string, unknown> };
export type MockSettings = { publicKey: KeyObject; partnerId: string; merchantId: string };
export type MockTransaction = {
  transactionId: string;
  uuid: string;
  amount: number;
  expiredTime: string;
};
type Fault = 'drop' | 'lose-reply' | Answer;
type Notice = Record<string, unknown>;

/** What the page can send for a QR: each is the correct notice with one thing changed. */
const notices: Record<string, (made: MockTransaction) => Notice> = {
  pay: () => ({}),
  'wrong-amount': (made) => ({ amount: made.amount + 1000 }),
  'wrong-bill': () => ({ billId: 'MOCK-ANOTHER-BILL' }),
  'wrong-partner': () => ({ partnerId: 'ANOTHERPARTNER' }),
  'unknown-status': () => ({ paidStatus: 'PENDING' }),
  late: (made) => ({
    paymentAt: new Date(Date.parse(made.expiredTime) + 120_000).toISOString(),
  }),
};

export function mockEasypos(settings: MockSettings) {
  const fingerprint = keyFingerprint(settings.publicKey);
  const answers = new Map<string, { inputs: string; answer: Answer }>();
  const nonces = new Set<string>();
  const transactions = new Map<string, MockTransaction>();
  /** Raw creates as received, for byte-for-byte checks; `faults` answer instead, in order. */
  const received: { body: string; headers: IncomingMessage['headers'] }[] = [];
  const faults: Fault[] = [];
  const refuse = (status: number, code: string): Answer => ({
    status,
    body: { success: false, message: 'Refused by the mock gateway.', code, correlationId: 'MOCK' },
  });
  /** What the page can make of the next create calls. eTravel sends one call three times. */
  const nextCreates: Record<string, Fault[]> = {
    normal: [],
    refuse: [refuse(403, 'PAYMENT_PARTNER_IP_DENIED')],
    'lose-reply': ['lose-reply'],
    down: Array(3).fill(refuse(503, 'PAYMENT_PARTNER_NONCE_STORE_UNAVAILABLE')),
  };
  /** Newest first, for the page. Never a signature, a key or a request body. */
  const log: { at: string; text: string }[] = [];
  const note = (text: string) => {
    log.unshift({ at: new Date().toISOString(), text });
    log.length = Math.min(log.length, 100);
  };

  function create(body: string, headers: IncomingMessage['headers']): Answer & { replay?: true } {
    const header = (name: string) => String(headers[name] ?? '');
    const timestamp = header('x-partner-timestamp'),
      nonce = header('x-partner-nonce'),
      key = header('x-idempotency-key');
    const age = (Date.now() - Date.parse(timestamp)) / 1000;
    if (Number.isNaN(age)) return refuse(400, 'PAYMENT_PARTNER_FRESHNESS_INVALID');
    if (age > 300) return refuse(401, 'PAYMENT_PARTNER_TIMESTAMP_STALE');
    if (age < -60) return refuse(401, 'PAYMENT_PARTNER_TIMESTAMP_FUTURE');
    if (!/^[A-Za-z0-9._~-]{16,128}$/.test(nonce))
      return refuse(400, 'PAYMENT_PARTNER_NONCE_INVALID');
    if (!key) return refuse(400, 'IDEMPOTENCY_KEY_REQUIRED');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(key))
      return refuse(400, 'IDEMPOTENCY_KEY_INVALID');
    if (header('x-key-fingerprint') && header('x-key-fingerprint') !== fingerprint)
      return refuse(401, 'PAYMENT_PARTNER_KEY_UNKNOWN');
    const signed = verify(
      'sha1',
      Buffer.from(canonicalString({ timestamp, nonce, body }), 'utf8'),
      settings.publicKey,
      Buffer.from(header('x-signature'), 'base64'),
    );
    if (!signed) return refuse(401, 'PAYMENT_PARTNER_SIGNATURE_INVALID');
    const inputs = createHash('sha256').update(body).digest('hex');
    const before = answers.get(key);
    if (before)
      return before.inputs === inputs
        ? { ...before.answer, replay: true }
        : refuse(409, 'IDEMPOTENCY_KEY_CONFLICT');
    if (nonces.has(nonce)) return refuse(409, 'PAYMENT_PARTNER_NONCE_REPLAY');
    nonces.add(nonce);
    const input = JSON.parse(body);
    if (input.partnerId !== settings.partnerId) return refuse(400, 'PAYMENT_PARTNER_UNKNOWN');
    // The document gives no code for a wrong merchantId; this one is a guess.
    if (input.merchantId !== settings.merchantId)
      return refuse(403, 'PAYMENT_PARTNER_PERMISSION_DENIED');
    if (!Number.isInteger(input.amount) || input.amount <= 0) return refuse(400, 'EXC40035');
    if (String(input.uuid).length !== 14) return refuse(400, 'EXC40051');
    // Not in the document: the bank's limit, told to us on 23 December 2026. The code is a guess.
    if (String(input.description ?? '').length > 14) return refuse(400, 'EXC40048');
    // Also not in the document: the bank refuses `WEB` for now.
    if (!['ios', 'android'].includes(input.platform)) return refuse(400, 'EXC40048');
    const transactionId = `MOCK${String(transactions.size + 1).padStart(6, '0')}${input.uuid}`;
    const expiredTime = new Date(Date.now() + input.expiryTime * 60_000).toISOString();
    transactions.set(input.uuid, {
      transactionId,
      uuid: input.uuid,
      amount: input.amount,
      expiredTime,
    });
    const answer: Answer = {
      status: 200,
      body: {
        success: true,
        code: 'EXC20001',
        message: 'Success',
        id: transactionId,
        transactionId,
        qrCode: `MOCK-LAOQR|NOT-PAYABLE|${transactionId}`,
        expiredTime,
        amount: input.amount,
        uuid: input.uuid,
      },
    };
    answers.set(key, { inputs, answer });
    return answer;
  }

  /** The payment fields of a PAYMENT_CONFIRMED notice for a created QR. */
  const notice = (uuid: string, change: Record<string, unknown> = {}) => {
    const made = transactions.get(uuid);
    return {
      uuid,
      amount: made?.amount ?? 1,
      paymenBank: 'LDB',
      currency: 'LAK',
      billId: made?.transactionId ?? 'MOCK-UNKNOWN',
      paymentAt: new Date().toISOString(),
      paidStatus: 'FNLD',
      partnerId: settings.partnerId,
      ...change,
    };
  };

  /** The envelope EASYPOS's server really sends (29 December 2026); its document omits it. */
  const delivery = (data: Notice) => ({
    eventType: 'PAYMENT_CONFIRMED',
    deliveryId: `mock-${randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    replayProtected: true,
    data,
  });

  /** Set by the command line below: where the page and `POST /mock/...` send notices. */
  let webhookUrl = '';
  const sent = new Map<string, Notice>();
  async function deliver(what: string, body: Notice): Promise<Answer> {
    sent.set(String(body.uuid), body);
    try {
      const { status } = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(delivery(body)),
      });
      note(`Notice "${what}" for ${body.uuid}: eTravel answered ${status}`);
      return { status: 200, body: { webhookStatus: status } };
    } catch {
      note(`Notice "${what}" for ${body.uuid}: eTravel did not answer`);
      return { status: 502, body: { error: 'eTravel did not answer.' } };
    }
  }

  /** The page and its buttons; only once `notifyTo` has been called. */
  async function control(method: string, path: string): Promise<Answer> {
    if (method === 'GET' && path === '/mock/state')
      return {
        status: 200,
        body: { codes: [...transactions.values()].reverse(), waiting: faults.length, log },
      };
    const [, action, value] = /^\/mock\/([a-z-]+)(?:\/([0-9A-Za-z-]+))?$/.exec(path) ?? [];
    if (method === 'POST' && action === 'next' && value && Object.hasOwn(nextCreates, value)) {
      faults.splice(0, faults.length, ...nextCreates[value]);
      note(`Next QR request set to "${value}"`);
      return { status: 200, body: { waiting: faults.length } };
    }
    if (method === 'POST' && action === 'unknown-reference')
      return deliver(action, notice('ETNOSUCHQR0000'));
    const made = transactions.get(value ?? '');
    if (method === 'POST' && action === 'again') {
      const last = sent.get(value ?? '');
      if (last) return deliver(action, last);
      return { status: 404, body: { error: 'No notice was sent for this QR yet.' } };
    }
    if (method !== 'POST' || !action || !Object.hasOwn(notices, action))
      return { status: 404, body: { error: 'Not found.' } };
    if (!made) return { status: 404, body: { error: 'No such QR.' } };
    return deliver(action, notice(made.uuid, notices[action](made)));
  }

  /** Another website open in the same browser must not read the page or press its buttons. */
  const ownPage = (req: IncomingMessage) => {
    const { port } = server.address() as AddressInfo;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const { host = '', origin } = req.headers;
    return hosts.includes(host) && (origin === undefined || origin === `http://${host}`);
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const send = (answer: Answer & { replay?: true }) => {
        res.writeHead(answer.status, {
          'Content-Type': 'application/json',
          ...(answer.replay ? { 'X-Idempotent-Replay': 'true' } : {}),
        });
        res.end(JSON.stringify(answer.body));
      };
      const path = req.url ?? '';
      if (webhookUrl && (path === '/' || path.startsWith('/mock/'))) {
        if (!ownPage(req)) return send({ status: 403, body: { error: 'Open the page itself.' } });
        if (path !== '/') return void control(req.method ?? '', path).then(send);
        const nonce = randomBytes(16).toString('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        });
        return res.end(
          readFileSync(new URL('./mock-easypos.html', import.meta.url), 'utf8').replaceAll(
            'NONCE',
            nonce,
          ),
        );
      }
      if (req.method !== 'POST' || path !== easyposCreatePath)
        return send({ status: 404, body: { error: 'Not found.' } });
      const body = Buffer.concat(chunks).toString('utf8');
      received.push({ body, headers: req.headers });
      const fault = faults.shift();
      if (fault === 'drop') {
        note('QR request: connection dropped');
        return req.socket.destroy();
      }
      if (fault === 'lose-reply') {
        create(body, req.headers);
        note('QR request: code created, reply lost');
        return req.socket.destroy();
      }
      const answer = fault ?? create(body, req.headers);
      note(
        `QR request: ${answer.status} ${answer.body.code}${'replay' in answer ? ' (same request again, same code)' : ''}`,
      );
      send(answer);
    });
  });
  return {
    server,
    received,
    faults,
    transactions,
    notice,
    delivery,
    /** Listens on loopback only. */
    listen: (port = 0) =>
      new Promise<string>((done, failed) =>
        server
          .once('error', failed)
          .listen(port, '127.0.0.1', () =>
            done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
          ),
      ),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
    notifyTo: (url: string) => (webhookUrl = url),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await import('dotenv/config');
  if (process.env.NODE_ENV === 'production') throw new Error('The mock gateway is local only.');
  // A new key pair each run: nothing to store, and never a key anyone else trusts.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKey = createPublicKey(privateKey);
  const mock = mockEasypos({
    publicKey,
    partnerId: 'MOCKPARTNER',
    merchantId: 'MOCKMERCHANT',
  });
  const url = await mock.listen(4185);
  mock.notifyTo(`http://127.0.0.1:${process.env.PORT ?? 4180}/api/v1/payments/webhooks/easypos`);
  const settings = {
    PAYMENT_GATEWAY: 'easypos-sandbox',
    EASYPOS_BASE_URL: url,
    EASYPOS_PARTNER_ID: 'MOCKPARTNER',
    EASYPOS_MERCHANT_ID: 'MOCKMERCHANT',
    EASYPOS_WEBHOOK_IPS: '127.0.0.1',
    EASYPOS_KEY_FINGERPRINT: keyFingerprint(publicKey),
    EASYPOS_PRIVATE_KEY: Buffer.from(
      privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    ).toString('base64'),
  };
  console.log(`Mock EASYPOS sandbox: ${url}
It is not EASYPOS and moves no money. Stop it with Ctrl+C.`);
  // `npm run dev:easypos` (scripts/check.ts) comes here with a database of its own.
  if (process.argv.includes('--with-etravel')) {
    console.log(
      `eTravel, on a fresh database that is dropped when you stop: ${process.env.APP_ORIGIN}`,
    );
    // These win over .env, so nothing has to be edited there or put back afterwards.
    const etravel = spawn(process.execPath, ['scripts/dev.mjs'], {
      env: { ...process.env, ...settings },
      stdio: 'inherit',
      windowsHide: true,
    });
    etravel.once('exit', (code) => {
      process.exitCode = code ?? 0;
      void mock.close();
    });
    // Ctrl+C reaches eTravel too; wait for it to stop.
    process.on('SIGINT', () => undefined);
    process.on('SIGTERM', () => etravel.kill());
  } else
    console.log(`
Start eTravel with these variables, or use npm run dev:easypos to start both:
${Object.entries(settings)
  .map(([name, value]) => `${name}=${value}`)
  .join('\n')}`);
}
