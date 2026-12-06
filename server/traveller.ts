import { createHmac, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import * as oidc from 'openid-client';
import { z } from 'zod';
import type { Auth } from './auth.js';
import { fail, same } from './auth.js';
import type { TravellerOidc } from './config.js';
import type { Database } from './database.js';
import { decrypt, encrypt, hash } from './domain.js';

/**
 * Traveller sign-in through the traveller broker (ADR-054; decision ADR-052).
 *
 * The traveller picks a provider on the welcome screen; eTI sends them to the traveller
 * broker (TRAVELLER_OIDC_ISSUER, client `eti-traveller`) with that provider as a hint, using
 * the same relying-party checks as the staff broker in auth.ts: state, nonce, S256 PKCE and a
 * verified ID token (issuer, audience, signature). Identity is (issuer, subject) only; e-mail
 * is never read, stored or used to find an account.
 *
 * A known identity signs in at once. An unknown one gets a pending record (10 minutes, single
 * use, HMAC-keyed token, sealed subject and display name) and a consent screen; only an
 * explicit accept creates the account through the `traveller_register` definer function.
 */
export const travellerProviders = ['google', 'microsoft', 'facebook', 'line', 'wechat'] as const;
export type TravellerProvider = (typeof travellerProviders)[number];
/** Global-default flag that shows one provider's button and opens its login route. */
export const providerFlag = (provider: TravellerProvider) => `traveller.signin.${provider}`;
/**
 * Authorization-request parameter that sends the traveller straight to one broker source
 * (ADR-053: one redirect stage per source checks it). Never sent with prompt or max_age: the
 * broker's sign-in flow refuses a browser that already has a broker session.
 */
export const providerHintParam = 'idp_hint';
/** ID-token claim in which the broker names the source the broker user came from (ADR-053). */
export const providerClaim = 'idp';
/**
 * Short-lived, readable cookie telling the app which screen to open after the broker logout
 * redirect lands on APP_ORIGIN/ ('consent' or 'refused'). Not a credential: the consent record
 * itself stays behind the httpOnly cookie.
 */
export const nextCookie = 'etravel_traveller_next';
/** Lifetime of a login transaction and of a pending consent; the migration caps both at 10 min. */
export const travellerPolicy = { transactionSeconds: 600, pendingSeconds: 600 } as const;
/**
 * One-use readable cookie with the outcome of a link round trip (ADR-055), read by Account
 * after the broker logout lands on APP_ORIGIN/. A result word only, never a credential.
 */
export const linkResultCookie = 'etravel_link_result';
export type LinkResult = 'linked' | 'unchanged' | 'collision' | 'refused' | 'failed';

const stateCookie = 'etravel_traveller_oidc',
  linkCookie = 'etravel_traveller_link',
  pendingCookie = 'etravel_traveller_consent',
  cookiePath = '/api/v1/auth/traveller';
const providerSchema = z.enum(travellerProviders);
const decisionSchema = z.object({ decision: z.enum(['accept', 'decline']) }).strict();
const expired = () =>
  fail(410, 'CONSENT_EXPIRED', 'This sign-in has expired or was already used. Start again.');

/** Display name from the ID token: printable, at most 160 characters, else "Traveller". */
export function displayName(value: unknown) {
  const text =
    typeof value === 'string'
      ? value
          .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : '';
  return Array.from(text).slice(0, 160).join('') || 'Traveller';
}

export class TravellerSignin {
  private oidcConfig?: Promise<oidc.Configuration>;
  private readonly pendingKey: Buffer;
  constructor(
    private readonly db: Database,
    private readonly auth: Auth,
  ) {
    this.pendingKey = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(db.config.key, 'base64'),
        Buffer.alloc(0),
        'etravel-traveller-pending-v1',
        32,
      ),
    );
  }
  private get broker(): TravellerOidc | undefined {
    return this.db.config.travellerOidc;
  }
  /** Keyed, so a copied database cannot redeem a pending record. */
  pendingHash(token: string) {
    return createHmac('sha256', this.pendingKey).update(token).digest('hex');
  }
  private discovery() {
    const broker = this.broker!;
    return (this.oidcConfig ??= oidc
      .discovery(new URL(broker.issuer), broker.clientId, broker.clientSecret, undefined, {
        execute: [oidc.enableNonRepudiationChecks],
      })
      .catch(() => {
        this.oidcConfig = undefined;
        return fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
      }));
  }
  private async flagDefaults() {
    const rows = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query<{ key: string; default_enabled: boolean }>(
            'SELECT key,default_enabled FROM feature_flags WHERE key=ANY($1)',
            [travellerProviders.map(providerFlag)],
          )
        ).rows,
    );
    return new Set(rows.filter((r) => r.default_enabled).map((r) => r.key));
  }
  /**
   * Providers the welcome screen may offer: the broker is configured and the provider flag's
   * global default is on (before sign-in no tenant or role rule can apply). Public.
   */
  async providers(): Promise<TravellerProvider[]> {
    if (!this.broker) return [];
    const on = await this.flagDefaults();
    return travellerProviders.filter((p) => on.has(providerFlag(p)));
  }
  /** 404 unless the broker is configured; then 400 outside the allow-list; 404 while off. */
  private async guard(value: unknown) {
    if (!this.broker) fail(404, 'NOT_FOUND', 'Not found.');
    const parsed = providerSchema.safeParse(value);
    if (!parsed.success) fail(400, 'UNKNOWN_PROVIDER', 'Choose a listed sign-in provider.');
    const provider = parsed.data!;
    if (!(await this.flagDefaults()).has(providerFlag(provider)))
      fail(404, 'NOT_FOUND', 'Not found.');
    return provider;
  }
  private cookie(res: Response, name: string, value: string, seconds: number) {
    res.cookie(name, value, {
      httpOnly: true,
      secure: this.db.config.production,
      sameSite: 'lax',
      path: cookiePath,
      maxAge: seconds * 1000,
    });
  }
  async login(req: Request, res: Response) {
    const provider = await this.guard(req.query.provider);
    const config = await this.discovery();
    // Fail closed: without RP-initiated logout a shared device would keep the broker session.
    if (!config.serverMetadata().end_session_endpoint)
      fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    await this.db.tx(undefined, async (db) => {
      await db.query('DELETE FROM traveller_oidc_transactions WHERE expires_at<now()');
      await db.query(
        'INSERT INTO traveller_oidc_transactions(state_hash,verifier,nonce,provider,expires_at) VALUES($1,$2,$3,$4,now()+make_interval(secs=>$5))',
        [hash(state), verifier, nonce, provider, travellerPolicy.transactionSeconds],
      );
    });
    this.cookie(res, stateCookie, state, travellerPolicy.transactionSeconds);
    res.redirect(
      oidc.buildAuthorizationUrl(config, {
        redirect_uri: this.broker!.redirectUri,
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        [providerHintParam]: provider,
      }).href,
    );
  }
  async callback(req: Request, res: Response) {
    if (!this.broker) fail(404, 'NOT_FOUND', 'Not found.');
    const broker = this.broker!;
    const state =
      typeof req.query.state === 'string'
        ? req.query.state
        : fail(400, 'OIDC_STATE', 'Invalid sign-in response.');
    // One registered callback serves sign-in and linking (ADR-055); the state cookie that
    // matches says which transaction table to redeem from.
    const linkState = req.cookies?.[linkCookie];
    if (typeof linkState === 'string' && same(state, linkState))
      return this.linkCallback(req, res, state);
    if (typeof req.cookies?.[stateCookie] !== 'string' || !same(state, req.cookies[stateCookie]))
      fail(400, 'OIDC_STATE', 'Invalid sign-in response.');
    const transaction = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            'DELETE FROM traveller_oidc_transactions WHERE state_hash=$1 AND expires_at>now() RETURNING verifier,nonce,provider',
            [hash(state)],
          )
        ).rows[0],
    );
    res.clearCookie(stateCookie, { path: cookiePath });
    if (!transaction) fail(400, 'OIDC_REPLAY', 'Sign-in has expired or was already used.');
    const provider = transaction.provider as TravellerProvider;
    // The provider may have been switched off while the traveller was at the broker.
    if (!(await this.flagDefaults()).has(providerFlag(provider)))
      fail(404, 'NOT_FOUND', 'Not found.');
    const { subject, claims, endSession } = await this.verify(req, state, transaction);
    // The broker names the source it used. A live broker session answers any hint with its
    // own user, so anything but the requested provider is refused and audited.
    const idp = claims?.[providerClaim];
    if (idp !== provider) {
      await this.db.tx(undefined, (db) =>
        db.query('SELECT traveller_signin_refused($1,$2)', [
          provider,
          idp === undefined || idp === null || idp === '' ? 'idp_missing' : 'idp_mismatch',
        ]),
      );
      this.next(res, 'refused');
      res.redirect(endSession);
      return;
    }
    const known = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query<{ user_id: string | null }>(
            'SELECT traveller_signin($1,$2,$3) AS user_id',
            [broker.issuer, subject, idp],
          )
        ).rows[0].user_id,
    );
    if (known) {
      await this.auth.session(known, res);
      res.redirect(endSession);
      return;
    }
    // First sign-in: nothing is created until the traveller accepts on the consent screen.
    const token = randomBytes(32).toString('base64url'),
      tokenHash = this.pendingHash(token);
    await this.pending(tokenHash, async (db) => {
      await db.query('DELETE FROM traveller_signin_pending WHERE expires_at<now()');
      await db.query(
        'INSERT INTO traveller_signin_pending(token_hash,issuer,subject_hash,provider,sealed,expires_at) VALUES($1,$2,$3,$4,$5,now()+make_interval(secs=>$6))',
        [
          tokenHash,
          broker.issuer,
          hash(subject!),
          idp,
          encrypt(
            { subject, name: displayName(claims?.name) },
            `traveller-pending:${tokenHash}`,
            this.db.config.key,
          ),
          travellerPolicy.pendingSeconds,
        ],
      );
    });
    this.cookie(res, pendingCookie, token, travellerPolicy.pendingSeconds);
    this.next(res, 'consent');
    res.redirect(endSession);
  }
  /**
   * Starts linking `provider` to the signed-in traveller (ADR-055). The caller has already
   * checked CSRF, that the actor is a traveller and that the sign-in is fresh. Creates a link
   * transaction bound to the user and to this exact session (single use, 10 minutes) and
   * returns the authorization URL: idp_hint, state, nonce and S256 PKCE, never prompt or
   * max_age. The browser then navigates there itself.
   */
  async linkStart(
    actor: { userId: string; tenantId: string },
    sessionToken: string,
    provider: TravellerProvider,
    res: Response,
  ) {
    const config = await this.discovery();
    if (!config.serverMetadata().end_session_endpoint)
      fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    await this.db.tx(actor, async (db) => {
      await db.query('DELETE FROM traveller_link_transactions WHERE expires_at<now()');
      await db.query(
        'INSERT INTO traveller_link_transactions(state_hash,user_id,session_hash,verifier,nonce,provider,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+make_interval(secs=>$7))',
        [
          hash(state),
          actor.userId,
          hash(sessionToken),
          verifier,
          nonce,
          provider,
          travellerPolicy.transactionSeconds,
        ],
      );
    });
    this.cookie(res, linkCookie, state, travellerPolicy.transactionSeconds);
    return {
      authorizeUrl: oidc.buildAuthorizationUrl(config, {
        redirect_uri: this.broker!.redirectUri,
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        [providerHintParam]: provider,
      }).href,
    };
  }
  /** 404 unless the broker is configured and the provider is on; 400 outside the allow-list. */
  linkProvider(value: unknown) {
    return this.guard(value);
  }
  /**
   * The link branch of the traveller callback. Needs the same live session that started the
   * link; verifies the ID token and the `idp` claim exactly as sign-in does, then attaches
   * (issuer, subject) through `traveller_link`: unknown -> linked, already this user's ->
   * unchanged, another user's -> collision (nothing changes). Ends the broker session and lands
   * on Account with a one-use result cookie.
   */
  private async linkCallback(req: Request, res: Response, state: string) {
    const broker = this.broker!;
    res.clearCookie(linkCookie, { path: cookiePath });
    const session = (await this.auth.identity(req))!;
    const actor = { userId: session.user_id as string, tenantId: '' };
    const transaction = await this.db.tx(
      actor,
      async (db) =>
        (
          await db.query(
            'DELETE FROM traveller_link_transactions WHERE state_hash=$1 AND expires_at>now() RETURNING session_hash,verifier,nonce,provider',
            [hash(state)],
          )
        ).rows[0],
    );
    if (!transaction || transaction.session_hash !== hash(req.cookies.etravel_session))
      fail(400, 'OIDC_REPLAY', 'Sign-in has expired or was already used.');
    const provider = transaction.provider as TravellerProvider;
    if (!(await this.flagDefaults()).has(providerFlag(provider)))
      fail(404, 'NOT_FOUND', 'Not found.');
    const { subject, claims, endSession } = await this.verify(req, state, transaction);
    const refuse = async (reason: string) => {
      await this.db.tx(actor, (db) =>
        db.query('SELECT traveller_link_refused($1,$2,$3)', [
          'identity.link_refused',
          provider,
          reason,
        ]),
      );
    };
    let result: LinkResult;
    const idp = claims[providerClaim];
    if (idp !== provider) {
      await refuse(
        idp === undefined || idp === null || idp === '' ? 'idp_missing' : 'idp_mismatch',
      );
      result = 'refused';
    } else {
      const outcome = await this.db.tx(
        actor,
        async (db) =>
          (
            await db.query<{ result: string }>('SELECT traveller_link($1,$2,$3) AS result', [
              broker.issuer,
              subject,
              idp,
            ])
          ).rows[0].result,
      );
      if (outcome === 'not_traveller') await refuse('not_traveller');
      result =
        outcome === 'linked' || outcome === 'unchanged' || outcome === 'collision'
          ? outcome
          : 'failed';
    }
    res.cookie(linkResultCookie, result, {
      httpOnly: false,
      secure: this.db.config.production,
      sameSite: 'lax',
      path: '/',
      maxAge: travellerPolicy.pendingSeconds * 1000,
    });
    res.redirect(endSession);
  }
  /**
   * Code exchange and ID-token checks shared by sign-in and linking (issuer, audience, nonce,
   * signature, S256 verifier), then the broker end-session URL built from the verified token.
   * Every way on from here passes through that URL, so the broker session never outlives the
   * callback (shared devices). Built before anything else happens: fails closed.
   */
  private async verify(
    req: Request,
    state: string,
    transaction: { verifier: string; nonce: string },
  ) {
    const broker = this.broker!;
    let claims: oidc.IDToken | undefined, idToken: string | undefined;
    try {
      const url = new URL(broker.redirectUri);
      url.search = new URL(req.originalUrl, 'http://local').search;
      const tokens = await oidc.authorizationCodeGrant(await this.discovery(), url, {
        pkceCodeVerifier: transaction.verifier,
        expectedState: state,
        expectedNonce: transaction.nonce,
      });
      claims = tokens.claims();
      idToken = tokens.id_token;
    } catch {
      fail(401, 'OIDC_VERIFICATION', 'Identity response could not be verified.');
    }
    const subject = claims?.sub;
    if (typeof subject !== 'string' || !subject || subject.length > 255)
      fail(401, 'OIDC_SUBJECT', 'Sign-in identity is missing.');
    let endSession: string;
    try {
      endSession = oidc.buildEndSessionUrl(await this.discovery(), {
        id_token_hint: idToken!,
        post_logout_redirect_uri: broker.postLogoutRedirectUri,
      }).href;
    } catch {
      return fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
    }
    return { subject: subject!, claims: claims!, endSession };
  }
  /** Which screen the app opens when the logout redirect lands on APP_ORIGIN/. */
  private next(res: Response, value: 'consent' | 'refused') {
    res.cookie(nextCookie, value, {
      httpOnly: false,
      secure: this.db.config.production,
      sameSite: 'lax',
      path: '/',
      maxAge: travellerPolicy.pendingSeconds * 1000,
    });
  }
  private pending<T>(tokenHash: string, fn: (db: PoolClient) => Promise<T>) {
    return this.db.tx(undefined, async (db) => {
      await db.query("SELECT set_config('app.traveller_pending',$1,true)", [tokenHash]);
      return fn(db);
    });
  }
  /** The pending record named by this browser's cookie, unsealed, or undefined. */
  private async readPending(req: Request) {
    if (!this.broker) fail(404, 'NOT_FOUND', 'Not found.');
    const token = req.cookies?.[pendingCookie];
    if (typeof token !== 'string' || token.length > 100) return undefined;
    const tokenHash = this.pendingHash(token);
    const row = await this.pending(
      tokenHash,
      async (db) =>
        (
          await db.query(
            'SELECT issuer,provider,sealed,expires_at FROM traveller_signin_pending WHERE token_hash=$1 AND expires_at>now()',
            [tokenHash],
          )
        ).rows[0],
    );
    if (!row) return undefined;
    const { subject, name } = decrypt<{ subject: string; name: string }>(
      row.sealed,
      `traveller-pending:${tokenHash}`,
      this.db.config.key,
    );
    return {
      tokenHash,
      issuer: row.issuer as string,
      provider: row.provider as TravellerProvider,
      subject,
      name,
      expiresAt: row.expires_at as Date,
    };
  }
  /** What the consent screen shows: provider and display name only. */
  async consentDetails(req: Request) {
    const pending = (await this.readPending(req)) ?? expired();
    return { provider: pending.provider, name: pending.name, expiresAt: pending.expiresAt };
  }
  async consent(req: Request, res: Response, body: unknown) {
    this.auth.checkOrigin(req);
    const { decision } = decisionSchema.parse(body);
    const pending = await this.readPending(req);
    res.clearCookie(pendingCookie, { path: cookiePath });
    if (!pending) return expired();
    const remove = () =>
      this.pending(pending.tokenHash, (db) =>
        db.query('DELETE FROM traveller_signin_pending WHERE token_hash=$1', [pending.tokenHash]),
      );
    if (decision === 'decline') {
      await remove();
      return { status: 'DECLINED' };
    }
    if (
      pending.issuer !== this.broker!.issuer ||
      !(await this.flagDefaults()).has(providerFlag(pending.provider))
    ) {
      await remove();
      return expired();
    }
    const userId = randomUUID();
    let created = true;
    try {
      await this.pending(pending.tokenHash, (db) =>
        db.query('SELECT traveller_register($1,$2,$3,$4)', [
          userId,
          randomUUID(),
          pending.subject,
          pending.name,
        ]),
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'P0002') return expired();
      if (code === '42501') {
        await remove();
        fail(403, 'NOT_TRAVELLER_ISSUER', 'This sign-in cannot create a traveller account.');
      }
      if (code !== '23505') throw error;
      // The same person accepted on another tab first: one account, so sign in to it.
      const used = await this.pending(
        pending.tokenHash,
        async (db) =>
          (
            await db.query('DELETE FROM traveller_signin_pending WHERE token_hash=$1', [
              pending.tokenHash,
            ])
          ).rowCount,
      );
      if (!used) return expired();
      created = false;
    }
    const signedIn = created
      ? userId
      : await this.db.tx(
          undefined,
          async (db) =>
            (
              await db.query<{ user_id: string | null }>(
                'SELECT traveller_signin($1,$2,$3) AS user_id',
                [pending.issuer, pending.subject, pending.provider],
              )
            ).rows[0].user_id,
        );
    if (!signedIn) return expired();
    const { csrf } = await this.auth.session(signedIn, res);
    return { status: 'SIGNED_IN', csrf, created };
  }
}
