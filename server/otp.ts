import { createHmac, hkdfSync, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Auth } from './auth.js';
import { fail, refuseBrowser } from './auth.js';
import type { Config } from './config.js';
import type { Database } from './database.js';
import { clientAddress } from './clientAddress.js';
import { encrypt } from './domain.js';
import { metrics } from './observability.js';
import { SharedLimiter } from './rateLimit.js';
import { otpMessageText, OtpDeliveryError, type OtpLang } from './otpMessage.js';
import { publicContacts } from './settings.js';
import { defaultDialCode, e164 } from '../shared/phone.js';

/**
 * Traveller one-time-code sign-in and self-registration (ADR-025).
 *
 * ADR-016 (real sign-in) is PENDING and no email or SMS gateway is chosen, so delivery goes
 * through the pluggable {@link OtpSender}: the development sender (refuses to exist in
 * production) or, only when `otp.sms` / `otp.email` is configured live with a contract and
 * provider settings (ADR-047, ADR-098), the live sender. In production every endpoint answers
 * 503 unless the sender is live; without a sender it always does.
 * Codes and destinations are never logged or stored in clear.
 */
export const otpFlag = 'traveller.signin';
export const otpPolicy = {
  /** Code lifetime. The migration also caps expiry at ten minutes. */
  ttlSeconds: 600,
  /** Wrong guesses allowed per code before it locks. */
  maxAttempts: 5,
  /** Code requests allowed per destination in one window. */
  maxPerWindow: 3,
  windowSeconds: 900,
  /**
   * Code checks allowed per client address in one window, across every destination (S11,
   * ADR-097), so one client cannot spread guesses over many destinations.
   */
  maxVerifiesPerAddress: 30,
} as const;

export type OtpChannel = 'email' | 'sms';
export type OtpMessage = {
  /** The challenge id: the provider idempotency key. */
  challengeId: string;
  channel: OtpChannel;
  destination: string;
  code: string;
  expiresAt: Date;
  /** Composed by otpMessageText (NT7): code, lifetime, warning, approved hotline. */
  subject: string;
  text: string;
};
/** Hands a code to the traveller. A real gateway implementation awaits ADR-016. */
export interface OtpSender {
  /** True only for the live sender, which is the one sender allowed in production. */
  readonly live?: boolean;
  /** Channels this sender can reach; both when absent. */
  readonly channels?: OtpChannel[];
  /**
   * Delivers the message. A development sender may return the code so a local tester can
   * finish the flow; a real gateway never does.
   */
  send(message: OtpMessage): Promise<{ developmentCode?: string }>;
}

/**
 * Development-only sender: sends nothing anywhere. It returns the code to the caller only
 * when DEV_LOGIN is on, so the API can show it labelled synthetic. Never logs.
 */
export class DevelopmentOtpSender implements OtpSender {
  constructor(private readonly config: Pick<Config, 'production' | 'devLogin'>) {
    if (config.production)
      throw new Error('The development one-time-code sender is not allowed in production.');
  }
  async send(message: OtpMessage) {
    return this.config.devLogin ? { developmentCode: message.code } : {};
  }
}

const email = z
  .string()
  .trim()
  .max(254)
  .transform((v) => v.toLowerCase())
  .pipe(z.email());
const phone = z
  .string()
  .max(40)
  // Lao local forms (020 / 030) become +856 so one person has one key for limits (M5).
  .transform((v) => e164(v) ?? v.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use an international number starting with +'));
/** Message language from the app (NT7); without it the message is Lao, then English. */
const lang = z.enum(['en', 'lo']).optional();
const destinationSchema = z.discriminatedUnion('channel', [
  z.object({ channel: z.literal('email'), destination: email, lang }).strict(),
  z.object({ channel: z.literal('sms'), destination: phone, lang }).strict(),
]);
const verifySchema = z.discriminatedUnion('channel', [
  z
    .object({
      channel: z.literal('email'),
      destination: email,
      code: z.string().regex(/^\d{6}$/),
    })
    .strict(),
  z
    .object({ channel: z.literal('sms'), destination: phone, code: z.string().regex(/^\d{6}$/) })
    .strict(),
]);

/** One message for every failed verification, so a response never says which check failed. */
const invalid = () =>
  fail(400, 'OTP_INVALID', 'The code is wrong or has expired. Request a new code.');

export class Otp {
  private readonly destinationKey: Buffer;
  private readonly codeKey: Buffer;
  /**
   * Shared across API instances (Postgres store, ADR-088). Test processes share one address
   * and one database, so, as for the global per-address limit, the test limit is out of reach
   * (a test sets `limit` itself to trip it).
   */
  readonly verifyPerAddress = new SharedLimiter(
    'otp.verify-address',
    process.env.NODE_ENV === 'test' ? 1_000_000 : otpPolicy.maxVerifiesPerAddress,
    otpPolicy.windowSeconds * 1000,
  );
  constructor(
    private readonly db: Database,
    private readonly auth: Auth,
    private readonly sender?: OtpSender,
  ) {
    const key = Buffer.from(db.config.key, 'base64');
    const derive = (info: string) =>
      Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), info, 32));
    this.destinationKey = derive('etravel-otp-destination-v1');
    this.codeKey = derive('etravel-otp-code-v1');
  }
  /** Keyed so a copied database cannot be searched for a known address or phone number. */
  destinationHash(channel: OtpChannel, destination: string) {
    return createHmac('sha256', this.destinationKey)
      .update(`${channel}:${destination}`)
      .digest('hex');
  }
  private codeHash(challengeId: string, code: string) {
    return createHmac('sha256', this.codeKey).update(`${challengeId}:${code}`).digest('hex');
  }
  /** Global default of the flag: before sign-in no tenant or role rule can apply. */
  private async flagOn() {
    const row = await this.db.tx(
      undefined,
      async (db) =>
        (await db.query('SELECT default_enabled FROM feature_flags WHERE key=$1', [otpFlag]))
          .rows[0],
    );
    return row?.default_enabled === true;
  }
  /** What the welcome screen may offer. Public: it reveals no account or tenant data. */
  async methods() {
    const channels = this.sender?.channels ?? (['email', 'sms'] as OtpChannel[]);
    // Settings defaults (M5, ADR-101): only the two values, read signed out (migration 086).
    // A failed read keeps the built-in defaults: the screen must still offer sign-in.
    let defaults:
      { otp_default_channel: string | null; phone_country_code: string | null } | undefined;
    try {
      defaults = await this.db.tx(
        undefined,
        async (db) =>
          (
            await db.query<NonNullable<typeof defaults>>(
              'SELECT otp_default_channel,phone_country_code FROM settings_signin_defaults()',
            )
          ).rows[0],
      );
    } catch {
      defaults = undefined;
    }
    const preferred = defaults?.otp_default_channel as OtpChannel | null | undefined;
    return {
      otp: this.allowed() && (await this.flagOn()),
      channels,
      defaultChannel: preferred && channels.includes(preferred) ? preferred : channels[0],
      phoneCountryCode: defaults?.phone_country_code ?? defaultDialCode,
    };
  }
  /** A sender exists, and in production it is the live one (ADR-098). */
  private allowed() {
    return !!this.sender && (!this.db.config.production || this.sender.live === true);
  }
  /**
   * Production refusal first (unless the sender is live), then the rollout flag (404 while
   * off, like uploads). Web calls must come from the app origin; native app calls (ADR-080)
   * must not come from a browser.
   */
  private async guard(req: Request, native = false) {
    if (!this.allowed())
      fail(
        503,
        'OTP_UNAVAILABLE',
        'One-time-code sign-in is not available in this environment yet.',
      );
    if (!(await this.flagOn())) fail(404, 'NOT_FOUND', 'Not found.');
    if (native) refuseBrowser(req);
    else this.auth.checkOrigin(req);
    return this.sender!;
  }
  private scoped<T>(destinationHash: string, fn: (db: PoolClient) => Promise<T>) {
    return this.db.tx(undefined, async (db) => {
      await db.query("SELECT set_config('app.otp_destination',$1,true)", [destinationHash]);
      return fn(db);
    });
  }
  /**
   * Issues a code. The response is identical whether or not the destination has an account,
   * so it cannot be used to find out who is registered.
   */
  async start(req: Request, body: unknown, native = false) {
    const sender = await this.guard(req, native);
    const { channel, destination, lang: language } = destinationSchema.parse(body);
    if (sender.channels && !sender.channels.includes(channel))
      fail(503, 'OTP_UNAVAILABLE', 'One-time codes cannot be sent this way yet.');
    const destinationHash = this.destinationHash(channel, destination);
    const id = randomUUID(),
      code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const issued = await this.scoped(destinationHash, async (db) => {
      // One request at a time per destination, so the rate count cannot be raced.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [destinationHash]);
      await db.query(
        "DELETE FROM otp_challenges WHERE destination_hash=$1 AND created_at<now()-interval '1 day'",
        [destinationHash],
      );
      const recent = (
        await db.query(
          'SELECT count(*)::int AS n FROM otp_challenges WHERE destination_hash=$1 AND created_at>now()-make_interval(secs=>$2)',
          [destinationHash, otpPolicy.windowSeconds],
        )
      ).rows[0].n as number;
      if (recent >= otpPolicy.maxPerWindow) return null;
      await db.query(
        'UPDATE otp_challenges SET consumed_at=now() WHERE destination_hash=$1 AND consumed_at IS NULL',
        [destinationHash],
      );
      return (
        await db.query(
          'INSERT INTO otp_challenges(id,destination_hash,code_hash,expires_at) VALUES($1,$2,$3,now()+make_interval(secs=>$4)) RETURNING expires_at',
          [id, destinationHash, this.codeHash(id, code), otpPolicy.ttlSeconds],
        )
      ).rows[0].expires_at as Date;
    });
    if (!issued)
      fail(429, 'OTP_RATE_LIMIT', 'Too many codes were requested. Wait 15 minutes and try again.');
    const delivery = await sender
      .send({
        challengeId: id,
        channel,
        destination,
        code,
        expiresAt: issued!,
        ...otpMessageText({
          code,
          minutes: Math.round(otpPolicy.ttlSeconds / 60),
          lang: language as OtpLang | undefined,
          hotline: await this.hotline(),
        }),
      })
      .catch((error: unknown) => {
        if (error instanceof OtpDeliveryError)
          fail(503, 'OTP_SEND_FAILED', 'The code could not be sent. Try again in a minute.');
        throw error;
      });
    metrics.otpSends.inc({ channel });
    return {
      status: 'CODE_SENT',
      expiresInSeconds: otpPolicy.ttlSeconds,
      ...(delivery.developmentCode
        ? {
            development: {
              code: delivery.developmentCode,
              synthetic: true,
              note: 'Local development only: no message was sent.',
            },
          }
        : {}),
    };
  }
  /** The approved support hotline for the message, or null (never fails a sign-in). */
  private async hotline() {
    try {
      return (await this.db.tx(undefined, publicContacts)).supportHotline;
    } catch {
      return null;
    }
  }
  /**
   * Checks `code` against the destination's latest live challenge and consumes it on a match.
   * A wrong guess is counted and the transaction must still commit, so this returns false
   * instead of throwing.
   */
  private async consume(db: PoolClient, destinationHash: string, code: string) {
    const challenge = (
      await db.query(
        'SELECT id,code_hash,attempts,expires_at>now() AS live FROM otp_challenges WHERE destination_hash=$1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [destinationHash],
      )
    ).rows[0];
    if (!challenge || !challenge.live || challenge.attempts >= otpPolicy.maxAttempts) return false;
    const expected = Buffer.from(challenge.code_hash, 'hex'),
      actual = Buffer.from(this.codeHash(challenge.id, code), 'hex');
    if (!timingSafeEqual(expected, actual)) {
      await db.query('UPDATE otp_challenges SET attempts=attempts+1 WHERE id=$1', [challenge.id]);
      return false;
    }
    await db.query('UPDATE otp_challenges SET verified_at=now(),consumed_at=now() WHERE id=$1', [
      challenge.id,
    ]);
    return true;
  }
  /** Counts one code check against the client's address; 429 past the limit (S11). */
  private async limitAddress(req: Request) {
    const address = clientAddress(req, this.db.config.clientIpHeader);
    if (!(await this.verifyPerAddress.take(this.db, address)))
      fail(429, 'OTP_RATE_LIMIT', 'Too many code checks. Wait 15 minutes and try again.');
  }
  /** Whether the one-time code can be offered at all here (environment, sender, flag). */
  async available() {
    return (await this.methods()).otp;
  }
  /**
   * Adds a verified destination to the signed-in traveller as an `otp` method (ADR-055,
   * recovery path for a social-only account). The caller has checked CSRF, the traveller and a
   * fresh sign-in. Same code checks as sign-in; the definer function `traveller_link_otp`
   * refuses a destination that already signs another account in. Returns the function's word,
   * or null when the code is wrong or expired.
   */
  async link(req: Request, actor: { userId: string; tenantId: string }, body: unknown) {
    await this.guard(req);
    const { channel, destination, code } = verifySchema.parse(body);
    await this.limitAddress(req);
    const destinationHash = this.destinationHash(channel, destination);
    return this.db.tx(actor, async (db) => {
      await db.query("SELECT set_config('app.otp_destination',$1,true)", [destinationHash]);
      if (!(await this.consume(db, destinationHash, code))) return null;
      return (
        await db.query<{ result: string }>('SELECT traveller_link_otp($1,$2) AS result', [
          channel,
          encrypt({ channel, destination }, `otp-destination:${actor.userId}`, this.db.config.key),
        ])
      ).rows[0].result;
    });
  }
  /**
   * Checks the latest code for the destination. On success, signs in the account that owns
   * the destination or creates one (personal organisation + customer membership), then opens
   * a normal session. Recovery is the same flow to the verified destination.
   */
  async verify(req: Request, res: Response, body: unknown) {
    await this.guard(req);
    verifySchema.parse(body);
    await this.limitAddress(req);
    const outcome = await this.signIn(body);
    const { csrf } = await this.auth.session(outcome.userId, res);
    return { status: 'SIGNED_IN', csrf, created: outcome.created };
  }
  /**
   * The same code check for the native traveller app (ADR-080): opens a native session and
   * returns its bearer token in the body. No cookie, no CSRF token.
   */
  async verifyNative(req: Request, body: unknown) {
    await this.guard(req, true);
    verifySchema.parse(body);
    await this.limitAddress(req);
    const outcome = await this.signIn(body);
    const { token, expiresAt } = await this.auth.nativeSession(outcome.userId);
    return { status: 'SIGNED_IN', token, expiresAt, created: outcome.created };
  }
  private async signIn(body: unknown) {
    const { channel, destination, code } = verifySchema.parse(body);
    const destinationHash = this.destinationHash(channel, destination);
    const outcome = await this.scoped(destinationHash, async (db) => {
      if (!(await this.consume(db, destinationHash, code))) return null;
      const existing = (
        await db.query('SELECT user_id FROM otp_identities WHERE destination_hash=$1', [
          destinationHash,
        ])
      ).rows[0];
      if (existing) return { userId: existing.user_id as string, created: false };
      const userId = randomUUID();
      await db.query('SELECT otp_register_traveller($1,$2,$3,$4)', [
        userId,
        randomUUID(),
        channel,
        encrypt({ channel, destination }, `otp-destination:${userId}`, this.db.config.key),
      ]);
      return { userId, created: true };
    });
    return outcome ?? invalid();
  }
}
