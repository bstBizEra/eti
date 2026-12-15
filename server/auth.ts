import { HttpException } from '@nestjs/common';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import * as oidc from 'openid-client';
import { Database } from './database.js';
import { hash } from './domain.js';
import { errorClass, errorCode, log, noteActor } from './observability.js';
import type { Context } from '../shared/contracts.js';

export const fail = (status: number, code: string, message: string): never => {
  throw new HttpException({ code, message }, status);
};
/** Constant-time string comparison (state cookies, CSRF tokens). */
export const same = (a: string, b: string) => {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
/** ADR-052/055: a method is linked or removed only within 5 minutes of a real sign-in. */
export const freshSignInSeconds = 300;
/** ADR-080: a native app session lasts 30 days from its sign-in, never extended. */
export const nativeSessionSeconds = 30 * 24 * 3600;
export type SessionKind = 'web' | 'native';
/**
 * Native-only routes and bearer tokens are refused from a browser: an Origin header or Fetch
 * Metadata means a web page sent the request, and the web must use its cookie (ADR-080).
 */
export const refuseBrowser = (req: Request) => {
  if (
    req.headers.origin !== undefined ||
    req.headers['sec-fetch-site'] !== undefined ||
    req.headers['sec-fetch-mode'] !== undefined
  )
    fail(403, 'BROWSER_DENIED', 'Bearer tokens are for the traveller app, not the browser.');
};
/**
 * Logs why the sign-in broker could not be reached, then refuses with 503 (retest R4): an
 * untrusted local certificate otherwise looks the same as a broker that is down.
 */
export const identityUnavailable = (error: unknown): never => {
  let cause: unknown = error;
  while ((cause as { cause?: unknown })?.cause) cause = (cause as { cause: unknown }).cause;
  const code = errorCode(cause);
  log('error', 'identity.discovery_failed', {
    errorClass: errorClass(cause),
    code,
    reason: /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)
      ? 'untrusted_certificate: set NODE_EXTRA_CA_CERTS to the broker CA'
      : /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(code)
        ? 'broker_unreachable'
        : 'discovery_failed',
  });
  return fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
};
export class Auth {
  private oidcConfig?: Promise<oidc.Configuration>;
  constructor(readonly db: Database) {}
  private oidc() {
    if (!process.env.OIDC_ISSUER || !process.env.OIDC_CLIENT_ID || !process.env.OIDC_CLIENT_SECRET)
      fail(503, 'IDENTITY_UNCONFIGURED', 'Sign-in provider is not configured.');
    return (this.oidcConfig ??= oidc
      .discovery(
        new URL(process.env.OIDC_ISSUER!),
        process.env.OIDC_CLIENT_ID!,
        process.env.OIDC_CLIENT_SECRET!,
        undefined,
        { execute: [oidc.enableNonRepudiationChecks] },
      )
      .catch((error: unknown) => {
        this.oidcConfig = undefined;
        return identityUnavailable(error);
      }));
  }
  checkOrigin(req: Request) {
    const origin = req.headers.origin ?? '';
    const { origin: allowed, production } = this.db.config;
    // Locally, localhost and 127.0.0.1 reach the same server; production keeps one exact origin.
    const loopback = (o: string) => o.replace(/^http:\/\/localhost(:\d+)$/, 'http://127.0.0.1$1');
    if (origin !== allowed && (production || loopback(origin) !== loopback(allowed)))
      fail(403, 'ORIGIN_DENIED', 'Request origin is not permitted.');
  }
  /**
   * The session credential of a request (ADR-080). Browsers send the HttpOnly cookie; the
   * native traveller app sends `Authorization: Bearer <token>`. A request with both is refused,
   * and a bearer token from a browser (an Origin or Fetch Metadata header) is refused, so the
   * two kinds never mix. Undefined when the request carries neither.
   */
  credential(req: Request): { token: string; kind: SessionKind } | undefined {
    const authorization = req.headers.authorization,
      cookie = req.cookies?.etravel_session;
    // Only the Bearer scheme is a session credential; another scheme (for example a gateway's
    // Basic auth in front of a test environment) is ignored here.
    const header =
      typeof authorization === 'string' && /^bearer(\s|$)/i.test(authorization)
        ? authorization
        : undefined;
    if (header !== undefined && cookie !== undefined)
      fail(400, 'AUTH_AMBIGUOUS', 'Send either the session cookie or a bearer token, not both.');
    if (header === undefined)
      return typeof cookie === 'string' && cookie.length <= 150
        ? { token: cookie, kind: 'web' }
        : undefined;
    refuseBrowser(req);
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
    if (!match) fail(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return { token: match![1], kind: 'native' };
  }
  async identity(req: Request, write = false, allowExpired = false) {
    const credential = this.credential(req);
    // Origin and CSRF protect the cookie a browser attaches by itself. A bearer token is never
    // attached automatically, so it needs neither (and native apps send no Origin).
    if (write && credential?.kind !== 'native') this.checkOrigin(req);
    if (!credential) {
      if (allowExpired) return undefined;
      fail(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    }
    const { token, kind } = credential!;
    const session = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            // Before any user context: a definer lookup by token hash (ADR-087).
            'SELECT user_id,csrf,kind,name,active FROM auth_session_lookup($1,$2)',
            [hash(token), kind],
          )
        ).rows[0],
    );
    if (!session?.active && !allowExpired)
      fail(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.');
    if (write && session?.active && kind === 'web') {
      const csrf = req.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || !same(csrf, session.csrf))
        fail(403, 'CSRF_DENIED', 'Refresh the page and retry.');
    }
    return session as
      | { user_id: string; csrf: string; kind: SessionKind; name: string; active: boolean }
      | undefined;
  }
  /**
   * True when this browser's session was created by a sign-in under `seconds` ago (ADR-055:
   * linking and unlinking sign-in methods need a fresh sign-in). Never extended.
   */
  async fresh(req: Request, seconds = freshSignInSeconds) {
    const token = req.cookies?.etravel_session;
    if (typeof token !== 'string' || token.length > 150) return false;
    const row = await this.db.tx(
      undefined,
      async (db) =>
        (await db.query('SELECT auth_session_fresh($1,$2) AS fresh', [hash(token), seconds]))
          .rows[0],
    );
    return row?.fresh === true;
  }
  async logout(req: Request, res: Response) {
    await this.identity(req, true, true);
    const credential = this.credential(req);
    if (credential)
      await this.db.tx(undefined, (db) =>
        db.query('SELECT auth_session_end($1,$2)', [hash(credential.token), credential.kind]),
      );
    // A native session is revoked server-side only; the app deletes its stored token.
    if (credential?.kind === 'native') return { status: 'SIGNED_OUT' };
    res.clearCookie('etravel_session', { path: '/' });
    // The browser also ends the broker session, or the next sign-in would skip the password.
    const brokerLogout = process.env.OIDC_ISSUER
      ? await this.oidc().then(
          (config) => config.serverMetadata().end_session_endpoint ?? null,
          () => null,
        )
      : null;
    return { status: 'SIGNED_OUT', ...(brokerLogout ? { brokerLogout } : {}) };
  }
  async context(req: Request, write = false): Promise<Context & { csrf: string }> {
    const session = (await this.identity(req, write))!;
    const memberships = await this.db.tx(
      { userId: session.user_id, tenantId: '' },
      async (db) =>
        (
          await db.query(
            'SELECT tenant_id,role FROM memberships WHERE user_id=$1 AND active ORDER BY tenant_id',
            [session.user_id],
          )
        ).rows,
    );
    // ADR-080: a native session acts only as a traveller. Migration 067 already refuses to open
    // one for anyone else; a role granted later is still not usable through the app.
    if (session.kind === 'native' && memberships.some((m) => m.role !== 'customer'))
      fail(403, 'NOT_TRAVELLER', 'The traveller app is for traveller accounts only.');
    const selected = req.headers['x-tenant-id'];
    const membership = selected
      ? memberships.find((m) => m.tenant_id === selected)
      : memberships[0];
    if (!membership) fail(403, 'NO_MEMBERSHIP', 'No active membership for this workspace.');
    noteActor(req, membership.role, session.user_id);
    return {
      userId: session.user_id,
      tenantId: membership.tenant_id,
      role: membership.role,
      name: session.name,
      csrf: session.csrf,
    };
  }
  async session(userId: string, res: Response) {
    const token = randomBytes(32).toString('base64url'),
      csrf = randomBytes(32).toString('base64url');
    // The session policy (ADR-087) lets the runtime role write only the signed-in user's rows.
    await this.db.tx({ userId, tenantId: '' }, async (db) => {
      await db.query('SELECT auth_sessions_purge()');
      // A real sign-in: authenticated_at gates sensitive account changes (ADR-055). Nothing
      // refreshes a session, so it is never set anywhere else.
      await db.query(
        "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at) VALUES($1,$2,$3,now()+interval '8 hours',now())",
        [hash(token), userId, csrf],
      );
    });
    res.cookie('etravel_session', token, {
      httpOnly: true,
      secure: this.db.config.production,
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 3600000,
    });
    return { csrf };
  }
  /**
   * Opens a native app session after a real sign-in (ADR-080): the token goes back in the
   * response body only, never in a cookie, and is stored as its SHA-256 like a web session.
   * Travellers only: anyone else answers 403 NOT_TRAVELLER (migration 067 also refuses).
   */
  async nativeSession(userId: string) {
    const token = randomBytes(32).toString('base64url'),
      // The column is required; CSRF is never checked for a native session.
      csrf = randomBytes(32).toString('base64url');
    const expiresAt = await this.db.tx({ userId, tenantId: '' }, async (db) => {
      const roles = (
        await db.query<{ role: string }>(
          'SELECT role FROM memberships WHERE user_id=$1 AND active',
          [userId],
        )
      ).rows.map((r) => r.role);
      if (!roles.length || roles.some((role) => role !== 'customer')) return null;
      await db.query('SELECT auth_sessions_purge()');
      return (
        await db.query<{ expires_at: Date }>(
          "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at,kind) VALUES($1,$2,$3,now()+make_interval(secs=>$4),now(),'native') RETURNING expires_at",
          [hash(token), userId, csrf, nativeSessionSeconds],
        )
      ).rows[0].expires_at;
    });
    if (!expiresAt) fail(403, 'NOT_TRAVELLER', 'The traveller app is for traveller accounts only.');
    return { token, expiresAt: expiresAt!.toISOString() };
  }
  async login(req: Request, res: Response) {
    const config = await this.oidc(),
      state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    await this.db.tx(undefined, async (db) => {
      await db.query('DELETE FROM oidc_transactions WHERE expires_at<now()');
      await db.query("INSERT INTO oidc_transactions VALUES($1,$2,$3,now()+interval '10 minutes')", [
        hash(state),
        verifier,
        nonce,
      ]);
    });
    res.cookie('etravel_oidc', state, {
      httpOnly: true,
      secure: this.db.config.production,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 600000,
    });
    res.redirect(
      oidc.buildAuthorizationUrl(config, {
        redirect_uri: process.env.OIDC_REDIRECT_URI!,
        scope: 'openid profile',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        // The broker opens in the app's language; authentik has no Lao yet, so it falls back to English.
        ui_locales: req.query.lang === 'lo' ? 'lo en' : 'en',
      }).href,
    );
  }
  async callback(req: Request, res: Response) {
    const state =
      typeof req.query.state === 'string'
        ? req.query.state
        : fail(400, 'OIDC_STATE', 'Invalid sign-in response.');
    if (typeof req.cookies?.etravel_oidc !== 'string' || !same(state, req.cookies.etravel_oidc))
      fail(400, 'OIDC_STATE', 'Invalid sign-in response.');
    const transaction = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            'DELETE FROM oidc_transactions WHERE state_hash=$1 AND expires_at>now() RETURNING *',
            [hash(state)],
          )
        ).rows[0],
    );
    if (!transaction) fail(400, 'OIDC_REPLAY', 'Sign-in has expired or was already used.');
    try {
      const url = new URL(process.env.OIDC_REDIRECT_URI!);
      url.search = new URL(req.originalUrl, 'http://local').search;
      const tokens = await oidc.authorizationCodeGrant(await this.oidc(), url, {
        pkceCodeVerifier: transaction.verifier,
        expectedState: state,
        expectedNonce: transaction.nonce,
      });
      const claims = tokens.claims();
      if (!claims?.sub) fail(401, 'OIDC_SUBJECT', 'Sign-in identity is missing.');
      const issuer = process.env.OIDC_ISSUER!;
      const user = await this.db.tx(
        undefined,
        async (db) =>
          // Sign-in times feed the admin console's pending access list (ADR-051); the subject is
          // matched inside the definer function and never read back (ADR-087).
          (
            await db.query('SELECT auth_oidc_user($1,$2,$3,$4) AS id', [
              randomUUID(),
              issuer,
              claims!.sub,
              String(claims!.name ?? 'Traveller').slice(0, 160),
            ])
          ).rows[0] as { id: string },
      );
      await this.session(user.id, res);
      res.clearCookie('etravel_oidc', { path: '/api/v1/auth' });
      res.redirect(this.db.config.origin);
    } catch {
      fail(401, 'OIDC_VERIFICATION', 'Identity response could not be verified.');
    }
  }
}
