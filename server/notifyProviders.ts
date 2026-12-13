import { DeliveryError, type DeliveryAdapter, type DeliveryMessage } from './notifyDelivery.js';

// Live delivery adapters (ADR-098): email over a generic HTTPS JSON mail API, SMS over a
// generic HTTPS SMS aggregator API, and push through the Expo Push API. They are built only
// when deployment configuration asks for the integration live (ADR-047) and every variable
// below is set; nothing here is wired by default.
//
// Rules every adapter keeps:
// - Secrets come from the environment only and sit in private fields: they never appear in
//   JSON, `util.inspect`, an error or a log line.
// - An adapter never logs. It throws a DeliveryError whose code is a short machine word, never
//   provider text (which could echo an address or number back).
// - One HTTP call per send, with a timeout. Retries and back-off belong to the delivery table
//   (ADR-096): a retryable error leaves the row PENDING for the next attempt.
// - The delivery id is the idempotency key, so a provider that honours `Idempotency-Key`
//   drops a duplicate after a worker crash.
//
// The request and response shapes of the email and SMS providers are isolated in
// `emailRequest`/`emailResponseRef` and `smsRequest`/`smsResponseRef`: once Vily chooses a
// provider, adapting to its documented API is a change to those four functions and their
// contract tests.

type Env = Record<string, string | undefined>;
type FetchLike = typeof fetch;

/** Default per-call timeout; below the worker's own 10 s guard so ours fires first. */
export const providerTimeoutMs = 8_000;

/** Environment variables each live channel needs. Values are never logged or returned. */
export const providerEnv = {
  email: {
    required: ['NOTIFY_EMAIL_API_URL', 'NOTIFY_EMAIL_API_KEY', 'NOTIFY_EMAIL_FROM'],
    optional: ['NOTIFY_EMAIL_REPLY_TO'],
  },
  sms: {
    required: ['NOTIFY_SMS_API_URL', 'NOTIFY_SMS_API_KEY', 'NOTIFY_SMS_SENDER_ID'],
    optional: ['NOTIFY_SMS_ALLOWED_PREFIXES', 'NOTIFY_SMS_MAX_SEGMENTS'],
  },
  push: {
    required: ['NOTIFY_PUSH_EXPO_ACCESS_TOKEN'],
    optional: ['NOTIFY_PUSH_EXPO_URL'],
  },
} as const;
export type ProviderChannel = keyof typeof providerEnv;

export const expoPushUrl = 'https://exp.host/--/api/v2/push/send';
export const expoReceiptsUrl = 'https://exp.host/--/api/v2/push/getReceipts';

/**
 * A provider endpoint: HTTPS, or plain HTTP to this machine only outside production (contract
 * tests and a local staging fake). No credentials or fragment in the URL itself.
 */
function endpoint(name: string, value: string, production: boolean) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a URL.`);
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && !production))
    throw new Error(`${name} must be an https:// URL.`);
  if (url.username || url.password || url.hash)
    throw new Error(`${name} must not carry credentials or a fragment.`);
  return url.href;
}
function secret(name: string, value: string) {
  if (value.length < 16 || /\s/.test(value))
    throw new Error(`${name} must be the provider key (at least 16 characters, no spaces).`);
  return value;
}

/**
 * Checks the variables of one channel. Returns the names that are missing or invalid (never
 * the values), so startup can refuse with a useful message.
 */
export function providerProblems(channel: ProviderChannel, env: Env, production: boolean) {
  const missing: string[] = providerEnv[channel].required.filter((name) => !env[name]?.trim());
  if (missing.length) return missing.map((name) => `${name} is not set`);
  try {
    buildProviderConfig(channel, env, production);
    return [];
  } catch (error) {
    return [(error as Error).message];
  }
}

export type EmailConfig = {
  url: string;
  apiKey: string;
  from: string;
  replyTo: string | null;
  timeoutMs: number;
};
export type SmsConfig = {
  url: string;
  apiKey: string;
  senderId: string;
  allowedPrefixes: string[];
  maxSegments: number;
  timeoutMs: number;
};
export type PushConfig = {
  url: string;
  receiptsUrl: string;
  accessToken: string;
  timeoutMs: number;
};
type ConfigFor = { email: EmailConfig; sms: SmsConfig; push: PushConfig };

const mailbox = /^(?:[^<>@\s][^<>@]{0,78} <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/;

export function buildProviderConfig<C extends ProviderChannel>(
  channel: C,
  env: Env,
  production: boolean,
): ConfigFor[C] {
  const value = (name: string) => env[name]?.trim() ?? '';
  if (channel === 'email') {
    const from = value('NOTIFY_EMAIL_FROM');
    const replyTo = value('NOTIFY_EMAIL_REPLY_TO') || null;
    if (!mailbox.test(from)) throw new Error('NOTIFY_EMAIL_FROM must be a sender address.');
    if (replyTo && !mailbox.test(replyTo))
      throw new Error('NOTIFY_EMAIL_REPLY_TO must be an address.');
    return {
      url: endpoint('NOTIFY_EMAIL_API_URL', value('NOTIFY_EMAIL_API_URL'), production),
      apiKey: secret('NOTIFY_EMAIL_API_KEY', value('NOTIFY_EMAIL_API_KEY')),
      from,
      replyTo,
      timeoutMs: providerTimeoutMs,
    } satisfies EmailConfig as ConfigFor[C];
  }
  if (channel === 'sms') {
    const senderId = value('NOTIFY_SMS_SENDER_ID');
    // Alphanumeric sender (up to 11 characters) or a short code / long number.
    if (!/^(?:[A-Za-z0-9 ]{1,11}|\+?\d{3,15})$/.test(senderId))
      throw new Error('NOTIFY_SMS_SENDER_ID must be up to 11 letters/digits or a number.');
    const prefixes = (value('NOTIFY_SMS_ALLOWED_PREFIXES') || '+856')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (!prefixes.every((p) => /^\+[1-9]\d{0,5}$/.test(p)))
      throw new Error('NOTIFY_SMS_ALLOWED_PREFIXES must list prefixes such as +856.');
    const maxSegments = Number(value('NOTIFY_SMS_MAX_SEGMENTS') || 6);
    if (!Number.isInteger(maxSegments) || maxSegments < 1 || maxSegments > 10)
      throw new Error('NOTIFY_SMS_MAX_SEGMENTS must be 1 to 10.');
    return {
      url: endpoint('NOTIFY_SMS_API_URL', value('NOTIFY_SMS_API_URL'), production),
      apiKey: secret('NOTIFY_SMS_API_KEY', value('NOTIFY_SMS_API_KEY')),
      senderId,
      allowedPrefixes: prefixes,
      maxSegments,
      timeoutMs: providerTimeoutMs,
    } satisfies SmsConfig as ConfigFor[C];
  }
  const base = value('NOTIFY_PUSH_EXPO_URL');
  const url = base ? endpoint('NOTIFY_PUSH_EXPO_URL', base, production) : expoPushUrl;
  return {
    url,
    // The receipts endpoint sits next to the send endpoint (…/push/send → …/push/getReceipts).
    receiptsUrl: url.replace(/\/send$/, '/getReceipts'),
    accessToken: secret('NOTIFY_PUSH_EXPO_ACCESS_TOKEN', value('NOTIFY_PUSH_EXPO_ACCESS_TOKEN')),
    timeoutMs: providerTimeoutMs,
  } satisfies PushConfig as ConfigFor[C];
}

// ---------------------------------------------------------------------------------------
// HTTP: one JSON POST with a timeout, classified into retryable or permanent codes.

type HttpAnswer = { status: number; body: unknown };

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpAnswer> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
  } catch (error) {
    const name = (error as { name?: string })?.name;
    throw new DeliveryError(
      name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network',
      true,
    );
  }
  let parsed: unknown = null;
  try {
    const text = await response.text();
    parsed = text ? JSON.parse(text.slice(0, 1_000_000)) : null;
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed };
}

/** HTTP status → delivery outcome. Provider text is never kept. */
export function httpFailure(status: number): DeliveryError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 429) return new DeliveryError('rate_limited', true);
  if (status === 408 || status >= 500) return new DeliveryError('provider_unavailable', true);
  if (status === 401 || status === 403) return new DeliveryError('auth_rejected', false);
  return new DeliveryError('rejected', false);
}

/** A provider reference we store: short, printable, never provider prose. */
function cleanRef(prefix: string, value: unknown) {
  const ref = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return /^[A-Za-z0-9._:@<>/+=-]{1,150}$/.test(ref) ? `${prefix}:${ref}` : `${prefix}:accepted`;
}

// ---------------------------------------------------------------------------------------
// Email: generic HTTPS JSON mail API (bearer key). Provider-specific shape lives here only.

export function emailRequest(message: DeliveryMessage, config: Omit<EmailConfig, 'apiKey'>) {
  return {
    from: config.from,
    to: [message.destination],
    ...(config.replyTo ? { reply_to: config.replyTo } : {}),
    subject: message.subject,
    text: message.text,
  };
}
export const emailResponseRef = (body: unknown) =>
  cleanRef(
    'email',
    (body as { id?: unknown; messageId?: unknown } | null)?.id ??
      (body as { messageId?: unknown } | null)?.messageId,
  );

export class HttpsEmailAdapter implements DeliveryAdapter {
  readonly channel = 'email' as const;
  readonly synthetic = false;
  readonly #apiKey: string;
  readonly #config: Omit<EmailConfig, 'apiKey'>;
  constructor(
    config: EmailConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    const { apiKey, ...rest } = config;
    this.#apiKey = apiKey;
    this.#config = rest;
  }
  async send(message: DeliveryMessage) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(message.destination))
      throw new DeliveryError('invalid_destination', false);
    const answer = await postJson(
      this.fetchImpl,
      this.#config.url,
      emailRequest(message, this.#config),
      { authorization: `Bearer ${this.#apiKey}`, 'idempotency-key': message.deliveryId },
      this.#config.timeoutMs,
    );
    const failure = httpFailure(answer.status);
    if (failure) throw failure;
    return { providerRef: emailResponseRef(answer.body) };
  }
}

// ---------------------------------------------------------------------------------------
// SMS: generic HTTPS aggregator API. E.164 numbers, Unicode (Lao) text, segment count.

const gsm7 =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const gsm7Extended = '^{}\\[~]|€\f';

/**
 * How a text travels as SMS: GSM-7 (160 per single message, 153 per part) or UCS-2 for
 * anything else, such as Lao (70 single, 67 per part; counted in UTF-16 units).
 */
export function smsSegments(text: string) {
  let septets = 0;
  let unicode = false;
  for (const ch of text) {
    if (gsm7.includes(ch)) septets += 1;
    else if (gsm7Extended.includes(ch)) septets += 2;
    else {
      unicode = true;
      break;
    }
  }
  if (unicode) {
    const units = text.length;
    return { encoding: 'ucs2' as const, units, segments: units <= 70 ? 1 : Math.ceil(units / 67) };
  }
  return {
    encoding: 'gsm7' as const,
    units: septets,
    segments: septets <= 160 ? 1 : Math.ceil(septets / 153),
  };
}

/**
 * A phone number in E.164 (`+85620…`). Lao local forms (`020 5555 1234`, `85620…`) are turned
 * into E.164; anything else that is not already `+<digits>` is refused (null).
 */
export function e164(value: string) {
  const compact = value.replace(/[\s().-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  if (/^0(20\d{8}|30\d{7})$/.test(compact)) return '+856' + compact.slice(1);
  if (/^856(20\d{8}|30\d{7})$/.test(compact)) return '+' + compact;
  return null;
}

export function smsRequest(
  message: DeliveryMessage,
  to: string,
  config: Omit<SmsConfig, 'apiKey'>,
) {
  const shape = smsSegments(message.text);
  return {
    from: config.senderId,
    to,
    text: message.text,
    unicode: shape.encoding === 'ucs2',
    reference: message.deliveryId,
  };
}
export const smsResponseRef = (body: unknown) =>
  cleanRef(
    'sms',
    (body as { id?: unknown; messageId?: unknown } | null)?.id ??
      (body as { messageId?: unknown } | null)?.messageId,
  );

export class HttpsSmsAdapter implements DeliveryAdapter {
  readonly channel = 'sms' as const;
  readonly synthetic = false;
  readonly #apiKey: string;
  readonly #config: Omit<SmsConfig, 'apiKey'>;
  constructor(
    config: SmsConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    const { apiKey, ...rest } = config;
    this.#apiKey = apiKey;
    this.#config = rest;
  }
  async send(message: DeliveryMessage) {
    const to = e164(message.destination);
    if (!to) throw new DeliveryError('invalid_destination', false);
    // Only the countries the contract covers: an open prefix list invites SMS pumping fraud.
    if (!this.#config.allowedPrefixes.some((prefix) => to.startsWith(prefix)))
      throw new DeliveryError('destination_not_allowed', false);
    if (smsSegments(message.text).segments > this.#config.maxSegments)
      throw new DeliveryError('message_too_long', false);
    const answer = await postJson(
      this.fetchImpl,
      this.#config.url,
      smsRequest(message, to, this.#config),
      { authorization: `Bearer ${this.#apiKey}`, 'idempotency-key': message.deliveryId },
      this.#config.timeoutMs,
    );
    const failure = httpFailure(answer.status);
    if (failure) throw failure;
    return { providerRef: smsResponseRef(answer.body) };
  }
}

// ---------------------------------------------------------------------------------------
// Push: Expo Push API (docs.expo.dev/push-notifications/sending-notifications). A ticket is
// returned per message; its receipt, checked about 15 minutes later, can report that the
// device is gone (DeviceNotRegistered), and the device is then revoked.

type ExpoTicket = { status?: string; id?: unknown; details?: { error?: unknown } };

/** Expo error codes → delivery outcome (ticket and receipt errors use the same names). */
export function expoFailure(code: unknown): DeliveryError {
  switch (code) {
    case 'DeviceNotRegistered':
      return new DeliveryError('device_not_registered', false, true);
    case 'MessageRateExceeded':
      return new DeliveryError('rate_limited', true);
    case 'MessageTooBig':
      return new DeliveryError('message_too_long', false);
    case 'InvalidCredentials':
    case 'MismatchSenderId':
      return new DeliveryError('auth_rejected', false);
    default:
      return new DeliveryError('rejected', false);
  }
}

export type ReceiptOutcome = { ok: true } | { ok: false; error: DeliveryError };

export class ExpoPushAdapter implements DeliveryAdapter {
  readonly channel = 'push' as const;
  readonly synthetic = false;
  readonly #accessToken: string;
  readonly #config: Omit<PushConfig, 'accessToken'>;
  constructor(
    config: PushConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    const { accessToken, ...rest } = config;
    this.#accessToken = accessToken;
    this.#config = rest;
  }
  private headers() {
    return { authorization: `Bearer ${this.#accessToken}`, 'accept-encoding': 'gzip, deflate' };
  }
  async send(message: DeliveryMessage) {
    if (!/^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(message.destination))
      throw new DeliveryError('invalid_destination', false);
    const answer = await postJson(
      this.fetchImpl,
      this.#config.url,
      [
        {
          to: message.destination,
          title: message.subject,
          body: message.text,
          data: message.data,
          sound: 'default',
          priority: 'high',
        },
      ],
      this.headers(),
      this.#config.timeoutMs,
    );
    const failure = httpFailure(answer.status);
    if (failure) throw failure;
    const data = (answer.body as { data?: unknown } | null)?.data;
    const ticket = (Array.isArray(data) ? data[0] : data) as ExpoTicket | undefined;
    if (
      ticket?.status === 'ok' &&
      typeof ticket.id === 'string' &&
      /^[A-Za-z0-9-]{8,64}$/.test(ticket.id)
    )
      return { providerRef: `expo:${ticket.id}`, ticketId: ticket.id };
    if (ticket?.status === 'error') throw expoFailure(ticket.details?.error);
    throw new DeliveryError('provider_unavailable', true);
  }
  /**
   * Receipts for up to 1000 ticket ids. A ticket without a receipt yet is left out of the
   * answer, so the caller asks again later.
   */
  async receipts(ids: string[]): Promise<Map<string, ReceiptOutcome>> {
    const out = new Map<string, ReceiptOutcome>();
    if (!ids.length) return out;
    const answer = await postJson(
      this.fetchImpl,
      this.#config.receiptsUrl,
      { ids: ids.slice(0, 1000) },
      this.headers(),
      this.#config.timeoutMs,
    );
    const failure = httpFailure(answer.status);
    if (failure) throw failure;
    const data = (answer.body as { data?: Record<string, ExpoTicket> } | null)?.data ?? {};
    for (const id of ids) {
      const receipt = Object.hasOwn(data, id) ? data[id] : undefined;
      if (receipt?.status === 'ok') out.set(id, { ok: true });
      else if (receipt?.status === 'error')
        out.set(id, { ok: false, error: expoFailure(receipt.details?.error) });
    }
    return out;
  }
}

/** The live adapter of one channel, from validated environment variables. */
export function liveDeliveryAdapter(
  channel: ProviderChannel,
  env: Env,
  production: boolean,
  fetchImpl: FetchLike = fetch,
): DeliveryAdapter {
  if (channel === 'email')
    return new HttpsEmailAdapter(buildProviderConfig('email', env, production), fetchImpl);
  if (channel === 'sms')
    return new HttpsSmsAdapter(buildProviderConfig('sms', env, production), fetchImpl);
  return new ExpoPushAdapter(buildProviderConfig('push', env, production), fetchImpl);
}
