// Shared base of the API controllers (audit B5): injected services and the guards that
// every area uses. Split from server/app.ts without changing a route; see createApp.
import 'reflect-metadata';
import { Inject } from '@nestjs/common';
import { type Request } from 'express';
import { Database } from '../database.js';
import { Auth, fail } from '../auth.js';
import { Platform } from '../platform.js';
import { Otp } from '../otp.js';
import { TravellerSignin } from '../traveller.js';
import { SharedLimiter } from '../rateLimit.js';
import { SignInMethods } from '../linking.js';
import { loadFlags } from '../flags.js';
import { Pseudonymiser } from '../pilot.js';
import { insurerWorkspaceFlag } from '../insurer.js';
import { agencyWorkspaceFlag, assertAgency } from '../agency.js';
import { type ObjectStorage } from '../storage.js';
import { uploadFlag } from '../uploads.js';
import { assertTraveller, peopleFlag } from '../people.js';
import { Integrations } from '../integrations.js';
import { supportFlag } from '../support.js';
import { assertHospital, hospitalPortalFlag } from '../hospital.js';
import { teletourFlag } from '../../shared/teletour.js';
import { assertBorder, borderFlag } from '../border.js';
import { assertConsoleRole, assertOperationsTenant } from '../admin.js';
import { adminConsoleFlag } from '../../shared/admin.js';
import { assertDeskRole, deskCase } from '../sos.js';
import { sosDeskFlag } from '../../shared/sos.js';
import { rulesFlag } from '../../shared/rules.js';
import { refundFlag } from '../../shared/refunds.js';
import { financeFlag } from '../../shared/finance.js';
import { assertFinanceReader } from '../finance.js';
import type { Context, FeatureFlags } from '../../shared/contracts.js';
import { claimsFlag } from '../../shared/claims.js';
import { assertClaimInsurer, assertClaimTraveller } from '../claims.js';
import { assertGopInsurer, gopFlag } from '../gop.js';
import type { PoolClient } from 'pg';
import { assertSupportDesk, assertTicketRequester, deskTicket } from '../supportDesk.js';
import { supportDeskFlag } from '../../shared/support.js';
import { settingsFlag } from '../../shared/settings.js';

/** Loopback socket addresses the development sign-in accepts (S3, ADR-097). */
export const devLoginAddresses = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

/** Holds the object storage adapter; none in production until a provider exists (ADR-023). */
export class UploadStore {
  constructor(readonly objects?: ObjectStorage) {}
}
/** Pilot funnel analytics helpers (ADR-032): actor pseudonyms and the per-actor budget. */
export class PilotEvents {
  /** Events per actor per minute, shared by every API instance (ADR-088). */
  readonly limiter = new SharedLimiter('pilot.events', 60, 60_000);
  constructor(readonly pseudonyms: Pseudonymiser) {}
}

export abstract class ApiBase {
  constructor(
    @Inject(Database) protected db: Database,
    @Inject(Auth) protected auth: Auth,
    @Inject(Platform) protected platform: Platform,
    @Inject(UploadStore) protected storage: UploadStore,
    @Inject(Otp) protected otp: Otp,
    @Inject(TravellerSignin) protected traveller: TravellerSignin,
    @Inject(SignInMethods) protected signInMethods: SignInMethods,
    @Inject(PilotEvents) protected pilot: PilotEvents,
    @Inject(Integrations) protected integrations: Integrations,
  ) {}
  /**
   * Upload routes answer 404 while `platform.uploads` is off for the actor (ADR-021): a
   * rollout switch only. Access still comes from the session, RLS and the scan state.
   */
  protected async uploadContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[uploadFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (!this.storage.objects)
      fail(503, 'UPLOADS_UNCONFIGURED', 'File storage is not configured for this environment.');
    return { ctx, objects: this.storage.objects! };
  }
  /**
   * Saved people (ADR-026) live inside the traveller app: 404 while `traveller.app` is off
   * for the actor, 403 for any role but a traveller. RLS limits rows to their owner.
   */
  protected async peopleContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[peopleFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertTraveller(ctx);
    return ctx;
  }
  /**
   * Hospital portal v1 (ADR-038): 404 while `portal.hospital` is off for the actor (rollout
   * switch), 403 for any role but hospital. Facility scope comes from facility_staff and RLS.
   */
  protected async hospitalContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[hospitalPortalFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertHospital(ctx);
    return ctx;
  }
  /** Cover checks per hospital user per minute; the QR token space is not guessable anyway. */
  readonly hospitalLookups = new SharedLimiter('hospital.cover-checks', 30, 60_000);
  /**
   * Admin console (ADR-033): 404 while `admin.console` is off for the actor, 403 for any
   * role outside `allowed` or a tenant that is not an operations organisation. `run` then
   * executes in the same runtime-role transaction, where RLS and the operations_* functions
   * repeat the checks.
   */
  protected async admin<T>(
    req: Request,
    write: boolean,
    allowed: readonly Context['role'][],
    run: (db: PoolClient, ctx: Context) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[adminConsoleFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertConsoleRole(ctx, allowed);
    return this.db.tx(ctx, async (db) => {
      await assertOperationsTenant(db);
      return run(db, ctx);
    });
  }
  /**
   * SOS desk console (ADR-043): 404 while `sos.desk` is off for the actor, 403 for any role
   * but admin/staff or a tenant that is not an operations organisation. RLS and the
   * `sos_case_guard` trigger repeat the role, tenant and transition checks.
   */
  protected async sosDesk<T>(
    req: Request,
    write: boolean,
    run: (db: PoolClient, ctx: Context) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[sosDeskFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertDeskRole(ctx);
    return this.db.tx(ctx, async (db) => {
      await assertOperationsTenant(db);
      return run(db, ctx);
    });
  }
  /** Runs a desk action, then returns the case as the desk now sees it. */
  protected sosAction(
    req: Request,
    id: string,
    act: (db: PoolClient, ctx: Context) => Promise<void>,
  ) {
    return this.sosDesk(req, true, async (db, ctx) => {
      await act(db, ctx);
      return deskCase(db, this.db.config.key, id);
    });
  }
  /**
   * Claims (ADR-041): 404 while `claims` is off for the actor, 403 for a role other than the
   * traveller (customer) or insurer side named here, 503 outside the isolated demonstration.
   * RLS and the claim triggers repeat owner, insurer-tenant, reviewer and transition checks.
   */
  protected async claims<T>(
    req: Request,
    write: boolean,
    side: 'traveller' | 'insurer',
    run: (db: PoolClient, ctx: Context, uploads: boolean) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[claimsFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (side === 'traveller') assertClaimTraveller(ctx);
    else assertClaimInsurer(ctx);
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Claims are available only in the isolated demonstration environment.',
      );
    const uploads = flags[uploadFlag] === true && !!this.storage.objects;
    return this.db.tx(ctx, (db) => run(db, ctx, uploads));
  }
  /**
   * Rules as configuration (ADR-039): 404 while `rules.config` is off for the actor, 403
   * for any role outside `allowed` or a non-operations tenant. RLS and the
   * rule_set_versions trigger repeat the role, author and four-eyes checks.
   */
  protected async rules<T>(
    req: Request,
    write: boolean,
    allowed: readonly Context['role'][],
    run: (db: PoolClient, ctx: Context) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[rulesFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertConsoleRole(ctx, allowed);
    return this.db.tx(ctx, async (db) => {
      await assertOperationsTenant(db);
      return run(db, ctx);
    });
  }
  /**
   * Admin Settings (ADR-060): 404 while `admin.settings` is off for the actor, 403 for any
   * role outside `allowed` or a non-operations tenant. RLS and the setting_versions trigger
   * repeat the role, author and four-eyes checks.
   */
  protected async settings<T>(
    req: Request,
    write: boolean,
    allowed: readonly Context['role'][],
    run: (db: PoolClient, ctx: Context, flags: FeatureFlags) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[settingsFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertConsoleRole(ctx, allowed);
    return this.db.tx(ctx, async (db) => {
      await assertOperationsTenant(db);
      return run(db, ctx, flags);
    });
  }
  /**
   * Refund and cancel (ADR-040): 404 while `refund.cancel` is off for the actor (rollout
   * switch), then a role check per side. RLS and the refund_request_guard trigger repeat the
   * case, insurer and operations checks. Every money state is a simulator state.
   */
  protected async refund<T>(
    req: Request,
    write: boolean,
    check: (ctx: Context) => void,
    run: (db: PoolClient, ctx: Context, flags: FeatureFlags) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[refundFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    check(ctx);
    return this.db.tx(ctx, (db) => run(db, ctx, flags));
  }
  /**
   * Finance screens (ADR-044): 404 while `admin.console` or `finance.console` is off for the
   * actor, 403 for any role but finance/admin or a tenant that is not an operations
   * organisation, 503 outside the isolated demonstration. RLS, the finance_* functions and
   * guard triggers repeat the role, tenant, four-eyes and immutability checks. Synthetic only.
   */
  protected async finance<T>(
    req: Request,
    write: boolean,
    run: (db: PoolClient, ctx: Context) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[adminConsoleFlag] || !flags[financeFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertFinanceReader(ctx);
    this.financeDemoOnly();
    return this.db.tx(ctx, async (db) => {
      await assertOperationsTenant(db);
      return run(db, ctx);
    });
  }
  protected financeDemoOnly() {
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Finance screens are available only in the isolated demonstration environment.',
      );
  }
  /** An insurer's own approved settlement statements, read-only (ADR-044). */
  protected async insurerFinance(req: Request) {
    const ctx = await this.auth.context(req, false);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[financeFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot read this.');
    this.financeDemoOnly();
    return ctx;
  }
  /** An agency's own approved commission statements, read-only, in /agency (ADR-044). */
  protected async agencyFinance(req: Request) {
    const ctx = await this.agencyContext(req);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[financeFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertAgency(ctx);
    return ctx;
  }
  /**
   * Guarantee of payment (ADR-042). Hospital side: 404 unless both `portal.hospital` and `gop`
   * are on for the actor, 403 for any role but hospital. Insurer side: 404 while `gop` is off,
   * 403 for any role but insurer, 503 outside the isolated demonstration (synthetic decisions,
   * ADR-011 guard). RLS and gop_request_guard (migration 036) repeat every check.
   */
  protected async gopHospital<T>(
    req: Request,
    write: boolean,
    run: (db: PoolClient, ctx: Context, now: Date) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[hospitalPortalFlag] || !flags[gopFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertHospital(ctx);
    return this.db.tx(ctx, (db) => run(db, ctx, this.platform.now()));
  }
  protected async gopInsurer<T>(
    req: Request,
    write: boolean,
    run: (db: PoolClient, ctx: Context, now: Date) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[gopFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertGopInsurer(ctx);
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Guarantee decisions are available only in the isolated demonstration environment.',
      );
    return this.db.tx(ctx, (db) => run(db, ctx, this.platform.now()));
  }
  /**
   * Hospital-billed claim on the hospital's own GOP (migration 040): needs `portal.hospital`,
   * `gop` and `claims` (404 otherwise), the hospital role, and the isolated demonstration
   * (503 otherwise, as every claims route).
   */
  protected async gopClaim<T>(
    req: Request,
    write: boolean,
    run: (db: PoolClient, ctx: Context) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[hospitalPortalFlag] || !flags[gopFlag] || !flags[claimsFlag])
      fail(404, 'NOT_FOUND', 'Not found.');
    assertHospital(ctx);
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Claims are available only in the isolated demonstration environment.',
      );
    return this.db.tx(ctx, (db) => run(db, ctx));
  }
  /**
   * Insurer workspace (ADR-034): 404 while `insurer.workspace` is off for the actor, so the
   * read-only task list above stays the only insurer screen. Role checks repeat in
   * server/insurer.ts and RLS (migration 028). Every decision is synthetic.
   */
  protected async insurerContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[insurerWorkspaceFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    // Synthetic decisions exist only in the isolated demonstration (ADR-011 guard).
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Insurer decisions are available only in the isolated demonstration environment.',
      );
    return ctx;
  }
  /**
   * Agency workspace (ADR-035): 404 while `agency.workspace` is off for the actor, so the
   * travel desk stays the only agency screen. Role checks repeat in server/agency.ts and
   * RLS (migration 029). Every stage, decision and figure is synthetic.
   */
  protected async agencyContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[agencyWorkspaceFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'The agency workspace is available only in the isolated demonstration environment.',
      );
    return ctx;
  }
  // TeleTour upgrade (ADR-036): 404 while `teletour.v2` is off for the actor (rollout
  // switch only); roles and RLS still decide access.
  protected async teletourContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[teletourFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return ctx;
  }
  // Help centre contact requests (ADR-031). Customers in the traveller app only: 404 while
  // `traveller.app` is off for the actor (rollout switch); RLS keeps rows to their sender.
  protected async supportContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[supportFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
    return ctx;
  }
  /**
   * Disputes and support (ADR-045): 404 while `support.desk` is off for the actor (rollout
   * switch); 403 for a role outside the side named here; the desk also needs an operations
   * tenant. RLS, the ticket insert policy and `support_ticket_guard` repeat every check.
   */
  protected async ticket<T>(
    req: Request,
    write: boolean,
    side: 'requester' | 'desk' | 'insurer',
    run: (db: PoolClient, ctx: Context, uploads: boolean) => Promise<T>,
  ) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[supportDeskFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (side === 'requester') assertTicketRequester(ctx);
    else if (side === 'desk') assertSupportDesk(ctx);
    else if (ctx.role !== 'insurer')
      fail(403, 'ROLE_DENIED', 'Only an insurer reads complaints routed to it.');
    const uploads = flags[uploadFlag] === true && !!this.storage.objects;
    return this.db.tx(ctx, async (db) => {
      if (side === 'desk') await assertOperationsTenant(db);
      return run(db, ctx, uploads);
    });
  }
  /** Runs a desk action, then returns the ticket as the desk now sees it. */
  protected deskAction(
    req: Request,
    id: string,
    act: (db: PoolClient, ctx: Context) => Promise<void>,
  ) {
    return this.ticket(req, true, 'desk', async (db, ctx) => {
      await act(db, ctx);
      return deskTicket(db, ctx, this.db.config.key, id);
    });
  }
  // Border officer phone app (ADR-037). 404 while `portal.border` is off for the actor
  // (rollout switch), 403 for any role but border; RLS limits rows to the officer's
  // authority tenant and checkpoints.
  protected async borderContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[borderFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertBorder(ctx);
    return ctx;
  }
}
