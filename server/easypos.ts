import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { limitKey } from './clientAddress.js';

/**
 * EASYPOS (UniPay+) partner payment gateway, API v1.0 of 20 August 2026 (ADR-106): one signed
 * call creates a LaoQR code, one payment notice reports the payment. LaoQR only.
 *
 * This build is SANDBOX ONLY: `easyposSettings` refuses production mode (staging in partner
 * test mode is the one exception, ADR-108) and the production
 * host, so no code path here can ask for real money. The private key, the signature and the
 * signed body are never logged or put into an error.
 */
export const easyposProductionHosts = ['api.qrlaos.com'];
export const easyposCreatePath = '/payment/api/PaymentQr/new-transaction';
/** The gateway accepts a request for 300 s after its timestamp; stop retrying a little earlier. */
export const easyposRetryWindowSeconds = 270;

export type EasyposSettings = {
  baseUrl: string;
  partnerId: string;
  merchantId: string;
  /** Held as a KeyObject, so printing the settings never shows key material. */
  privateKey: KeyObject;
  fingerprint: string;
  qrMinutes: number;
  /** Addresses a payment notice is accepted from, as rate-limit keys (clientAddress.ts). */
  webhookAddresses: string[];
};

/** Lowercase SHA-256 of the DER SubjectPublicKeyInfo: `X-Key-Fingerprint`. */
export const keyFingerprint = (key: KeyObject) =>
  createHash('sha256')
    .update(
      (key.type === 'public' ? key : createPublicKey(key as never)).export({
        type: 'spki',
        format: 'der',
      }),
    )
    .digest('hex');

export const keyStrong = (type: string | undefined, bits = 0) => type === 'rsa' && bits >= 2048;

const names = [
  'EASYPOS_BASE_URL',
  'EASYPOS_PARTNER_ID',
  'EASYPOS_MERCHANT_ID',
  'EASYPOS_PRIVATE_KEY',
  'EASYPOS_WEBHOOK_IPS',
] as const;

/**
 * Reads PAYMENT_GATEWAY=easypos-sandbox and its settings; unset = the simulator only. Throws,
 * so the server refuses to start, on anything missing or unsafe. Errors name variables, never
 * their values.
 */
export function easyposSettings(
  env: NodeJS.ProcessEnv,
  production: boolean,
): EasyposSettings | undefined {
  const gateway = env.PAYMENT_GATEWAY?.trim();
  if (!gateway) return undefined;
  if (gateway !== 'easypos-sandbox')
    throw new Error('PAYMENT_GATEWAY must be easypos-sandbox or empty (ADR-106).');
  if (production)
    throw new Error('PAYMENT_GATEWAY=easypos-sandbox is refused in production (ADR-106).');
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length)
    throw new Error(`PAYMENT_GATEWAY=easypos-sandbox needs ${missing.join(', ')} (ADR-106).`);
  let url: URL;
  try {
    url = new URL(env.EASYPOS_BASE_URL!.trim());
  } catch {
    throw new Error('EASYPOS_BASE_URL must be a URL.');
  }
  if (easyposProductionHosts.includes(url.hostname.toLowerCase().replace(/\.+$/, '')))
    throw new Error(
      'EASYPOS_BASE_URL names the EASYPOS production gateway. This build is sandbox only: real payments need the go-live conditions of ADR-106.',
    );
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('EASYPOS_BASE_URL must be plain HTTPS (HTTP only for a local mock).');
  let privateKey: KeyObject;
  try {
    const raw = env.EASYPOS_PRIVATE_KEY!.trim();
    // A PEM (with real or escaped line breaks) or the base64 of one.
    const pem = raw.includes('-----BEGIN')
      ? raw.replace(/\\n/g, '\n')
      : Buffer.from(raw, 'base64').toString('utf8');
    privateKey = createPrivateKey(pem);
  } catch {
    // The original error could echo key text.
    throw new Error('EASYPOS_PRIVATE_KEY must be an RSA private key in PEM or base64 PEM.');
  }
  if (!keyStrong(privateKey.asymmetricKeyType, privateKey.asymmetricKeyDetails?.modulusLength))
    throw new Error('EASYPOS_PRIVATE_KEY must be RSA with at least 2048 bits.');
  const fingerprint = keyFingerprint(privateKey);
  const expected = env.EASYPOS_KEY_FINGERPRINT?.trim().toLowerCase();
  if (expected && expected !== fingerprint)
    throw new Error('EASYPOS_KEY_FINGERPRINT does not belong to EASYPOS_PRIVATE_KEY.');
  const partnerId = env.EASYPOS_PARTNER_ID!.trim(),
    merchantId = env.EASYPOS_MERCHANT_ID!.trim();
  if (![partnerId, merchantId].every((id) => /^[A-Za-z0-9._-]{1,64}$/.test(id)))
    throw new Error('EASYPOS_PARTNER_ID and EASYPOS_MERCHANT_ID are 1 to 64 plain characters.');
  const qrMinutes = Number(env.EASYPOS_QR_MINUTES?.trim() || 15);
  if (!Number.isInteger(qrMinutes) || qrMinutes < 1 || qrMinutes > 60)
    throw new Error('EASYPOS_QR_MINUTES must be a whole number from 1 to 60.');
  const webhookAddresses = env.EASYPOS_WEBHOOK_IPS!.split(',').map((ip) => limitKey(ip.trim()));
  if (webhookAddresses.includes('unknown'))
    throw new Error('EASYPOS_WEBHOOK_IPS must be a comma-separated list of IP addresses.');
  return {
    baseUrl: url.href.replace(/\/+$/, ''),
    partnerId,
    merchantId,
    privateKey,
    fingerprint,
    qrMinutes,
    webhookAddresses,
  };
}

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** The gateway's 14-character `uuid`: ET and 60 random bits in Crockford base32. */
export const easyposReference = () =>
  'ET' + [...randomBytes(12)].map((byte) => alphabet[byte & 31]).join('');

/** Everything an exact retry needs. The signature is rebuilt: PKCS#1 v1.5 is deterministic. */
export type EasyposRequest = {
  body: string;
  timestamp: string;
  nonce: string;
  idempotencyKey: string;
  correlationId: string;
};
export function easyposRequest(
  settings: EasyposSettings,
  input: { reference: string; amountKip: number },
  now = new Date(),
): EasyposRequest {
  return {
    body: JSON.stringify({
      uuid: input.reference,
      partnerId: settings.partnerId,
      amount: input.amountKip,
      // EASYPOS: the bank makes no QR when this is over 14 characters.
      description: input.reference,
      expiryTime: settings.qrMinutes,
      merchantId: settings.merchantId,
      // EASYPOS: the bank accepts only `ios` and `android` for now, not the document's `WEB`.
      platform: 'android',
      currency: 'LAK',
    }),
    timestamp: now.toISOString(),
    nonce: randomBytes(16).toString('hex'),
    idempotencyKey: `etravel-${input.reference}`,
    correlationId: randomUUID(),
  };
}
export const canonicalString = (r: Pick<EasyposRequest, 'timestamp' | 'nonce' | 'body'>) =>
  `easypay-partner-v1\n${r.timestamp}\n${r.nonce}\n${r.body}`;
/** RSA PKCS#1 v1.5 with SHA-1, Base64: fixed by the partner contract, not our choice. */
export const signRequest = (key: KeyObject, r: EasyposRequest) =>
  sign('sha1', Buffer.from(canonicalString(r), 'utf8'), key).toString('base64');

/**
 * `refused`: the gateway will not create this QR. `unavailable`: no certain answer, so the
 * same request may be sent again. `code` is a safe machine code, never provider text.
 */
export class EasyposError extends Error {
  constructor(
    readonly kind: 'refused' | 'unavailable',
    readonly code: string,
  ) {
    super(`EASYPOS ${kind}: ${code}`);
  }
}
const safeCode = (value: unknown, fallback: string) =>
  typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : fallback;
/** Legacy environments may answer in another letter case (partner API, section 3). */
const lowerKeys = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k.toLowerCase(), v]))
    : {};
const created = z.object({
  success: z.literal(true),
  transactionid: z.string().regex(/^[\x21-\x7e]{1,100}$/),
  qrcode: z.string().regex(/^[\x20-\x7e]{8,1024}$/),
  expiredtime: z.iso.datetime({ offset: true }),
  amount: z.number().int(),
  uuid: z.string(),
});
export type EasyposCreated = { providerRef: string; qrPayload: string; expiresAt: Date };

export class EasyposGateway {
  readonly id = 'easypos-sandbox' as const;
  /** Per call and between exact retries; tests shorten them. */
  timeoutMs = 8000;
  retryDelaysMs = [500, 1500];
  constructor(readonly settings: EasyposSettings) {}
  /** Sends the stored request, repeating it byte for byte while the answer is uncertain. */
  async create(request: EasyposRequest): Promise<EasyposCreated> {
    for (let attempt = 0; ; attempt++)
      try {
        return await this.send(request);
      } catch (error) {
        const again =
          error instanceof EasyposError &&
          error.kind === 'unavailable' &&
          error.code !== 'IDEMPOTENCY_RECOVERY_REQUIRED' &&
          attempt < this.retryDelaysMs.length;
        if (!again) throw error;
        await sleep(this.retryDelaysMs[attempt] * (0.75 + Math.random() / 2));
      }
  }
  private async send(request: EasyposRequest): Promise<EasyposCreated> {
    const signature = signRequest(this.settings.privateKey, request);
    let status: number, text: string;
    try {
      const response = await fetch(this.settings.baseUrl + easyposCreatePath, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          'X-Partner-Timestamp': request.timestamp,
          'X-Partner-Nonce': request.nonce,
          'X-Key-Fingerprint': this.settings.fingerprint,
          'X-Signature': signature,
          'X-Idempotency-Key': request.idempotencyKey,
          'X-Correlation-ID': request.correlationId,
        },
        body: request.body,
      });
      status = response.status;
      text = await response.text();
    } catch {
      throw new EasyposError('unavailable', 'NETWORK');
    }
    let answer: Record<string, unknown> = {};
    try {
      answer = lowerKeys(JSON.parse(text));
    } catch {
      // Not JSON: judged by its status below.
    }
    if (status !== 200) {
      const code = safeCode(answer.code, `HTTP_${status}`);
      throw new EasyposError(
        status === 429 || status >= 500 || code === 'IDEMPOTENCY_IN_PROGRESS'
          ? 'unavailable'
          : 'refused',
        code,
      );
    }
    if (answer.success === false)
      throw new EasyposError('refused', safeCode(answer.code, 'NOT_CREATED'));
    const parsed = created.safeParse(answer);
    const sent = JSON.parse(request.body) as { uuid: string; amount: number };
    if (!parsed.success || parsed.data.uuid !== sent.uuid || parsed.data.amount !== sent.amount)
      throw new EasyposError('refused', 'RESPONSE_MISMATCH');
    return {
      providerRef: parsed.data.transactionid,
      qrPayload: parsed.data.qrcode,
      expiresAt: new Date(parsed.data.expiredtime),
    };
  }
}

/**
 * The PAYMENT_CONFIRMED notice. Unsigned in API v1.0, so it is only a claim: the database
 * compares it with the stored request (migration 091). Unknown extra fields are ignored.
 * `paymenBank` is spelt as the gateway sends it.
 */
export const easyposNotice = z.object({
  uuid: z.string().min(1).max(64),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  paymenBank: z.string().max(64).nullish(),
  currency: z.string().min(1).max(8),
  billId: z.string().min(1).max(100),
  paymentAt: z.string().max(64).nullish(),
  paidStatus: z.string().min(1).max(32),
  partnerId: z.string().min(1).max(64),
});
/** EASYPOS's test when it registers our address. It asks for no payment and changes nothing. */
const easyposChallenge = z.object({
  eventType: z.literal('PARTNER_WEBHOOK_CHALLENGE'),
  challenge: z.string().regex(/^[\w-]{1,200}$/),
});
/**
 * What EASYPOS posts. Its server wraps the notice as `{eventType, deliveryId, timestamp, data}`
 * (seen on 29 December 2026), while its document v1.0 shows the bare fields; both are read.
 * Anything else is refused, so that it is not confirmed as received and then lost.
 */
export const easyposDelivery = z.union([
  easyposChallenge,
  z
    .object({ eventType: z.literal('PAYMENT_CONFIRMED'), data: easyposNotice })
    .transform((delivery) => delivery.data),
  easyposNotice.extend({ eventType: z.undefined().optional() }),
]);
/** The bank's time when it is an unambiguous instant, else null (receipt time counts). */
export const noticeTime = (value: string | null | undefined) =>
  z.iso.datetime({ offset: true }).safeParse(value).success ? new Date(value!) : null;
