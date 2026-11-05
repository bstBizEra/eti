import { HttpException } from '@nestjs/common';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import * as oidc from 'openid-client';
import { z } from 'zod';
import { Database } from './database.js';
import { hash } from './domain.js';
import type { Context } from '../shared/contracts.js';

export const fail = (status: number, code: string, message: string): never => {
  throw new HttpException({ code, message }, status);
};
const same = (a: string, b: string) => {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
export class Auth {
  private oidcConfig?: Promise<oidc.Configuration>;
  constructor(readonly db: Database) {}
  private localRegistration(req: Request) {
    if (
      !this.db.config.devLogin ||
      this.db.config.production ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip ?? '')
    )
      fail(404, 'NOT_FOUND', 'Not found.');
  }
  registrationChallenge(req: Request, res: Response) {
    this.localRegistration(req);
    const csrf = randomBytes(32).toString('base64url');
    res.cookie('etravel_registration', csrf, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/api/v1/auth/register',
      maxAge: 600000,
    });
    return { csrf };
  }
  async register(req: Request, res: Response, input: unknown) {
    this.localRegistration(req);
    this.checkOrigin(req);
    const cookie = req.cookies?.etravel_registration;
    const csrf = req.headers['x-csrf-token'];
    if (typeof cookie !== 'string' || typeof csrf !== 'string' || !same(cookie, csrf))
      fail(403, 'CSRF_DENIED', 'Refresh registration and retry.');
    const body = z
      .object({
        handle: z.string().regex(/^[a-z][a-z0-9_-]{2,39}$/),
        name: z.string().trim().min(2).max(160),
        kind: z.enum(['individual', 'agency']),
        agencyName: z.string().trim().min(2).max(160).optional(),
      })
      .strict()
      .parse(input);
    if (body.kind === 'agency' && !body.agencyName)
      fail(400, 'AGENCY_NAME_REQUIRED', 'Enter the demonstration agency name.');
    if (body.kind === 'individual' && body.agencyName)
      fail(400, 'AGENCY_NAME_UNEXPECTED', 'An individual account has no agency name.');
    const userId = randomUUID(),
      tenantId = randomUUID();
    await this.db.tx({ userId, tenantId }, async (db) => {
      await db.query('INSERT INTO users(id,issuer,subject,name) VALUES($1,$2,$3,$4)', [
        userId,
        'local-development',
        `registered:${body.handle}`,
        body.name,
      ]);
      await db.query(
        'INSERT INTO organisations(id,name,kind,registration_owner_id) VALUES($1,$2,$3,$4)',
        [
          tenantId,
          body.agencyName ?? body.name,
          body.kind === 'agency' ? 'agency' : 'individual',
          userId,
        ],
      );
      await db.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
        userId,
        tenantId,
        body.kind === 'agency' ? 'submitter' : 'customer',
      ]);
      await db.query(
        "INSERT INTO kyc_versions(tenant_id,owner_id,version,status) VALUES($1,$2,1,'DEMO_PENDING')",
        [tenantId, userId],
      );
    });
    res.clearCookie('etravel_registration', { path: '/api/v1/auth/register' });
    await this.session(userId, res);
    return { tenantId, role: body.kind === 'agency' ? 'submitter' : 'customer', synthetic: true };
  }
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
      .catch(() => {
        this.oidcConfig = undefined;
        return fail(503, 'IDENTITY_UNAVAILABLE', 'Sign-in is temporarily unavailable. Try again.');
      }));
  }
  checkOrigin(req: Request) {
    if (req.headers.origin !== this.db.config.origin)
      fail(403, 'ORIGIN_DENIED', 'Request origin is not permitted.');
  }
  async identity(req: Request, write = false, allowExpired = false) {
    if (write) this.checkOrigin(req);
    const token = req.cookies?.etravel_session;
    if (typeof token !== 'string' || token.length > 150) {
      if (allowExpired) return undefined;
      fail(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    }
    const session = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            'SELECT s.user_id,s.csrf,u.name,s.expires_at>now() AS active FROM sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=$1',
            [hash(token)],
          )
        ).rows[0],
    );
    if (!session?.active && !allowExpired)
      fail(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.');
    if (write && session?.active) {
      const csrf = req.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || !same(csrf, session.csrf))
        fail(403, 'CSRF_DENIED', 'Refresh the page and retry.');
    }
    return session;
  }
  async logout(req: Request, res: Response) {
    await this.identity(req, true, true);
    const token = req.cookies?.etravel_session;
    if (typeof token === 'string' && token.length <= 150)
      await this.db.tx(undefined, (db) =>
        db.query('DELETE FROM sessions WHERE token_hash=$1', [hash(token)]),
      );
    res.clearCookie('etravel_session', { path: '/' });
    return { status: 'SIGNED_OUT' };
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
    const selected = req.headers['x-tenant-id'];
    const membership = selected
      ? memberships.find((m) => m.tenant_id === selected)
      : memberships[0];
    if (!membership) fail(403, 'NO_MEMBERSHIP', 'No active membership for this workspace.');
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
    await this.db.tx(undefined, async (db) => {
      await db.query('DELETE FROM sessions WHERE expires_at<now()');
      await db.query("INSERT INTO sessions VALUES($1,$2,$3,now()+interval '8 hours')", [
        hash(token),
        userId,
        csrf,
      ]);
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
      const user = await this.db.tx(undefined, async (db) => {
        await db.query(
          'INSERT INTO users(id,issuer,subject,name) VALUES($1,$2,$3,$4) ON CONFLICT(issuer,subject) DO NOTHING',
          [randomUUID(), issuer, claims!.sub, String(claims!.name ?? 'Traveller').slice(0, 160)],
        );
        return (
          await db.query('SELECT id FROM users WHERE issuer=$1 AND subject=$2', [
            issuer,
            claims!.sub,
          ])
        ).rows[0];
      });
      await this.session(user.id, res);
      res.clearCookie('etravel_oidc', { path: '/api/v1/auth' });
      res.redirect(this.db.config.origin);
    } catch {
      fail(401, 'OIDC_VERIFICATION', 'Identity response could not be verified.');
    }
  }
}
