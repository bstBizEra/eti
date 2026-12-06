import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Auth } from './auth.js';
import { fail } from './auth.js';
import type { Database } from './database.js';
import type { Otp } from './otp.js';
import { travellerProviders, type TravellerSignin } from './traveller.js';

/**
 * Linked sign-in methods in Account (ADR-055; rules of ADR-052). A signed-in traveller lists
 * their own `user_identities`, adds a traveller-broker provider or the one-time code, and
 * removes a method. Adding and removing need CSRF and a sign-in under five minutes old; staff,
 * partner and development users are refused (403 NOT_TRAVELLER). Every write and every
 * refusal goes through a SECURITY DEFINER function that takes the user from the session and
 * appends a `traveller_signin_events` row (provider and reason only).
 */
const linkSchema = z.object({ provider: z.enum(travellerProviders) }).strict();
const idSchema = z.string().uuid();

export type SignInMethod = {
  id: string;
  provider: (typeof travellerProviders)[number] | 'otp';
  /** For 'otp' only: which kind of code. The destination itself is never returned. */
  channel?: 'email' | 'sms';
  linkedAt: string;
  /** Last sign-in with this method; null for the one-time code (not stamped yet). */
  lastUsedAt: string | null;
};

export class SignInMethods {
  constructor(
    private readonly db: Database,
    private readonly auth: Auth,
    private readonly traveller: TravellerSignin,
    private readonly otp: Otp,
  ) {}
  /** The session's actor, refused unless it is a traveller (customer with an identity row). */
  private async actor(req: Request, write: boolean) {
    const ctx = await this.auth.context(req, write);
    const traveller =
      ctx.role === 'customer' &&
      (await this.db.tx(
        ctx,
        async (db) =>
          (await db.query('SELECT traveller_link_actor() AS actor', [])).rows[0].actor ===
          ctx.userId,
      ));
    return { ctx, traveller };
  }
  private refuse(
    ctx: { userId: string; tenantId: string },
    action: 'identity.link_refused' | 'identity.unlink_refused',
    provider: string | null,
    reason: string,
  ) {
    return this.db.tx(ctx, (db) =>
      db.query('SELECT traveller_link_refused($1,$2,$3)', [action, provider, reason]),
    );
  }
  private notTraveller(): never {
    return fail(403, 'NOT_TRAVELLER', 'Sign-in methods are managed only in a traveller account.');
  }
  private reauth(): never {
    return fail(
      403,
      'REAUTH_REQUIRED',
      'For your security, sign in again to change your sign-in methods.',
    );
  }
  async list(req: Request) {
    const { ctx, traveller } = await this.actor(req, false);
    if (!traveller) this.notTraveller();
    const rows = await this.db.tx(
      ctx,
      async (db) =>
        (
          await db.query(
            'SELECT i.id,i.provider,o.channel,i.created_at,i.last_used_at FROM user_identities i LEFT JOIN otp_identities o ON o.user_id=i.user_id AND i.provider=$2 WHERE i.user_id=$1 ORDER BY i.created_at,i.id',
            [ctx.userId, 'otp'],
          )
        ).rows,
    );
    const methods: SignInMethod[] = rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      ...(r.provider === 'otp' && r.channel ? { channel: r.channel } : {}),
      linkedAt: new Date(r.created_at).toISOString(),
      lastUsedAt: r.provider === 'otp' ? null : new Date(r.last_used_at).toISOString(),
    }));
    return {
      methods,
      // Providers that may be connected now: broker configured and the flag's default on.
      providers: await this.traveller.providers(),
      // The one-time code can be added when it is offered here and none is linked yet.
      otp: (await this.otp.available()) && !methods.some((m) => m.provider === 'otp'),
      fresh: await this.auth.fresh(req),
    };
  }
  /** POST: returns the broker authorization URL for the browser to open. */
  async link(req: Request, res: Response, body: unknown) {
    const { ctx, traveller } = await this.actor(req, true);
    const { provider } = linkSchema.parse(body);
    if (!traveller) {
      await this.refuse(ctx, 'identity.link_refused', provider, 'not_traveller');
      this.notTraveller();
    }
    await this.traveller.linkProvider(provider);
    if (!(await this.auth.fresh(req))) {
      await this.refuse(ctx, 'identity.link_refused', provider, 'stale_session');
      this.reauth();
    }
    return this.traveller.linkStart(ctx, req.cookies.etravel_session, provider, res);
  }
  async unlink(req: Request, id: string) {
    const { ctx, traveller } = await this.actor(req, true);
    const parsed = idSchema.safeParse(id);
    if (!parsed.success) fail(404, 'NOT_FOUND', 'Not found.');
    if (!traveller) {
      await this.refuse(ctx, 'identity.unlink_refused', null, 'not_traveller');
      this.notTraveller();
    }
    if (!(await this.auth.fresh(req))) {
      await this.refuse(ctx, 'identity.unlink_refused', null, 'stale_session');
      this.reauth();
    }
    const result = await this.db.tx(
      ctx,
      async (db) =>
        (await db.query<{ result: string }>('SELECT traveller_unlink($1) AS result', [parsed.data]))
          .rows[0].result,
    );
    if (result === 'not_found') fail(404, 'NOT_FOUND', 'Not found.');
    if (result === 'last_method')
      fail(
        409,
        'LAST_METHOD',
        'This is your only sign-in method. Add another one before you remove it.',
      );
    if (result !== 'unlinked') this.notTraveller();
    return { status: 'UNLINKED' };
  }
  /** Adds the phone or email code after the traveller verified a code sent to it. */
  async linkOtp(req: Request, body: unknown) {
    const { ctx, traveller } = await this.actor(req, true);
    if (!traveller) {
      await this.refuse(ctx, 'identity.link_refused', 'otp', 'not_traveller');
      this.notTraveller();
    }
    if (!(await this.auth.fresh(req))) {
      await this.refuse(ctx, 'identity.link_refused', 'otp', 'stale_session');
      this.reauth();
    }
    const result = await this.otp.link(req, ctx, body);
    if (result === null)
      fail(400, 'OTP_INVALID', 'The code is wrong or has expired. Request a new code.');
    if (result === 'collision')
      fail(
        409,
        'COLLISION',
        'This phone number or email address already signs in to another eTravel account. Contact support to merge or move it.',
      );
    if (result === 'otp_exists')
      fail(409, 'OTP_ALREADY_LINKED', 'A phone or email code is already linked to this account.');
    if (result === 'not_traveller') this.notTraveller();
    return { status: result === 'unchanged' ? 'UNCHANGED' : 'LINKED' };
  }
}
