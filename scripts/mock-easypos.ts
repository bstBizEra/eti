import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  verify,
  type KeyObject,
} from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { canonicalString, easyposCreatePath, keyFingerprint } from '../server/easypos.js';

/**
 * A local stand-in for the EASYPOS partner gateway (ADR-106), written from the partner API
 * v1.0 document: it checks the signature, freshness, nonce and idempotency key as described
 * there and answers with the documented codes. It is not EASYPOS and its QR cannot be paid.
 * Used by tests/easypos.test.ts and, for a manual walk-through, `npm run mock:easypos`.
 */
type Answer = { status: number; body: Record<string, unknown> };
export type MockSettings = { publicKey: KeyObject; partnerId: string; merchantId: string };
export type MockTransaction = { transactionId: string; uuid: string; amount: number };

export function mockEasypos(settings: MockSettings) {
  const fingerprint = keyFingerprint(settings.publicKey);
  const answers = new Map<string, { inputs: string; answer: Answer }>();
  const nonces = new Set<string>();
  const transactions = new Map<string, MockTransaction>();
  /** Raw creates as received, for byte-for-byte checks; `faults` answer instead, in order. */
  const received: { body: string; headers: IncomingMessage['headers'] }[] = [];
  const faults: ('drop' | 'lose-reply' | Answer)[] = [];
  const refuse = (status: number, code: string): Answer => ({
    status,
    body: { success: false, message: 'Refused by the mock gateway.', code, correlationId: 'MOCK' },
  });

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
    if (input.partnerId !== settings.partnerId || input.merchantId !== settings.merchantId)
      return refuse(403, 'PAYMENT_PARTNER_INACTIVE');
    if (!Number.isInteger(input.amount) || input.amount <= 0) return refuse(400, 'EXC40035');
    if (String(input.uuid).length !== 14) return refuse(400, 'EXC40051');
    const transactionId = `MOCK${String(transactions.size + 1).padStart(6, '0')}${input.uuid}`;
    transactions.set(input.uuid, { transactionId, uuid: input.uuid, amount: input.amount });
    const answer: Answer = {
      status: 200,
      body: {
        success: true,
        code: 'EXC20001',
        message: 'Success',
        id: transactionId,
        transactionId,
        qrCode: `MOCK-LAOQR|NOT-PAYABLE|${transactionId}`,
        expiredTime: new Date(Date.now() + input.expiryTime * 60_000).toISOString(),
        amount: input.amount,
        uuid: input.uuid,
      },
    };
    answers.set(key, { inputs, answer });
    return answer;
  }

  /** The PAYMENT_CONFIRMED body for a created QR. */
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

  /** Set by the command line below: where `POST /mock/pay/<uuid>` sends the notice. */
  let webhookUrl = '';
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
      const pay = /^\/mock\/pay\/([0-9A-Z]{14})$/.exec(req.url ?? '');
      if (req.method === 'POST' && pay && webhookUrl) {
        if (!transactions.has(pay[1])) return send({ status: 404, body: { error: 'No such QR.' } });
        fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(notice(pay[1])),
        }).then(
          (r) => send({ status: 200, body: { webhookStatus: r.status } }),
          () => send({ status: 502, body: { error: 'eTravel did not answer.' } }),
        );
        return;
      }
      if (req.method !== 'POST' || req.url !== easyposCreatePath)
        return send({ status: 404, body: { error: 'Not found.' } });
      const body = Buffer.concat(chunks).toString('utf8');
      received.push({ body, headers: req.headers });
      const fault = faults.shift();
      if (fault === 'drop') return req.socket.destroy();
      if (fault === 'lose-reply') {
        create(body, req.headers);
        return req.socket.destroy();
      }
      send(fault ?? create(body, req.headers));
    });
  });
  return {
    server,
    received,
    faults,
    transactions,
    notice,
    /** Listens on loopback only. */
    listen: (port = 0) =>
      new Promise<string>((done) =>
        server.listen(port, '127.0.0.1', () =>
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
  if (process.env.NODE_ENV === 'production') throw new Error('The mock gateway is local only.');
  // A new key pair each run: nothing to store, and never a key anyone else trusts.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const mock = mockEasypos({
    publicKey: createPublicKey(privateKey),
    partnerId: 'MOCKPARTNER',
    merchantId: 'MOCKMERCHANT',
  });
  const url = await mock.listen(4185);
  mock.notifyTo(`http://127.0.0.1:${process.env.PORT ?? 4180}/api/v1/payments/webhooks/easypos`);
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  console.log(`Mock EASYPOS gateway on ${url}. It is not EASYPOS and moves no money.

Start eTravel with these variables (for example in the local .env), then buy with LaoQR:
PAYMENT_GATEWAY=easypos-sandbox
EASYPOS_BASE_URL=${url}
EASYPOS_PARTNER_ID=MOCKPARTNER
EASYPOS_MERCHANT_ID=MOCKMERCHANT
EASYPOS_WEBHOOK_IPS=127.0.0.1
EASYPOS_PRIVATE_KEY=${Buffer.from(pem).toString('base64')}

Pay a QR (use the reference on the payment page):
curl -X POST ${url}/mock/pay/<reference>`);
}
