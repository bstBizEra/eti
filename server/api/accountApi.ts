// API routes: Health, public catalogue and settings, sign-in, account, inbox, events (audit B5).
// Moved unchanged from server/app.ts; registered in createApp in the original order.
import 'reflect-metadata';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Req,
  Res,
  HttpCode,
} from '@nestjs/common';
import { demonstration, serverMode } from '../config.js';
import { type Request, type Response } from 'express';
import { z } from 'zod';
import { fail } from '../auth.js';
import { loadFlags } from '../flags.js';
import { pilotAnalyticsFlag, pilotEventBatch, recordPilotEvents } from '../pilot.js';
import { listNotifications, markAllRead, markRead, unreadCount } from '../notifications.js';
import { registerPushDevice, removePushDevice } from '../pushDevices.js';
import { createFacility, directoryEditors, listFacilities, updateFacility } from '../facilities.js';
import { insurerWorkspaceFlag } from '../insurer.js';
import {
  UploadRejected,
  assertCaseVisible,
  declaredMediaType,
  receive,
  recordUpload,
  tooLarge,
  uploadQuery,
} from '../uploads.js';
import { uploadMaxBytes } from '../../shared/contracts.js';
import { assertOperationsTenant } from '../admin.js';
import {
  productCatalog,
  publicCatalog,
  publicEmergencyNumbers,
  publicReferenceLists,
  publicServiceTimes,
  publishedExchangeRates,
  serviceTimes,
} from '../catalog.js';
import { listStatements, statementDetail } from '../finance.js';
import { buildInfo, errorClass, errorCode, log, metrics } from '../observability.js';

import { ApiBase, devLoginAddresses } from './base.js';

@Controller()
export class AccountApi extends ApiBase {
  @Get('agency/finance/statements') async agencyStatements(@Req() req: Request) {
    const ctx = await this.agencyFinance(req);
    return this.db.tx(ctx, (db) => listStatements(db, ctx, {}, 'agency_commission'));
  }
  @Get('agency/finance/statements/:id') async agencyStatement(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.agencyFinance(req);
    return this.db.tx(ctx, (db) => statementDetail(db, ctx, id, 'agency_commission'));
  }
  @Get('health/live') live() {
    const build = buildInfo();
    return {
      status: 'ok',
      mode: serverMode(this.db.config),
      noCoverage: true,
      // The commit is not shown without sign-in (S11, ADR-097): read it from the
      // token-protected metrics endpoint (etravel_build_info) instead.
      version: build.version,
    };
  }
  /** Database round trip at the runtime role. A failure answers 503 with no internal detail. */
  @Get('health/ready') async ready(@Res({ passthrough: true }) res: Response) {
    try {
      await this.db.tx(undefined, async (db) => db.query('SELECT 1'));
      return { status: 'ok' };
    } catch (error) {
      log('error', 'health.not_ready', { errorClass: errorClass(error), code: errorCode(error) });
      res.status(503);
      return { status: 'unavailable' };
    }
  }
  @Get('catalogue') async catalogue() {
    // Products from Admin Settings (ADR-063); production lists only an approved version.
    const catalog = await this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return productCatalog(db);
    });
    return {
      products:
        serverMode(this.db.config) === 'live' && catalog.version === null ? [] : catalog.active,
      synthetic: serverMode(this.db.config) === 'demonstration',
    };
  }
  /**
   * Signed-out products, rate bands and commission (ADR-063): the approved products version,
   * active products only, or the proposed workbook defaults until one is approved.
   */
  @Get('products') productList(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicCatalog(await productCatalog(db));
    });
  }
  /**
   * Signed-out exchange rates (ADR-071): kip per USD, THB and CNY (RMB) from the approved
   * version, null rates until one is approved. Screens show indicative figures beside kip.
   */
  @Get('settings/exchange-rates') exchangeRates(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publishedExchangeRates(db);
    });
  }
  /** Signed-out service times (ADR-083): quote validity, support targets and the like. */
  @Get('settings/service-times') serviceTimesPublic(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicServiceTimes(
        await serviceTimes(db, { insurerReviewMinutes: this.db.config.insurerSlaMinutes }),
      );
    });
  }
  /** Signed-out reference lists (ADR-102): payout banks, nationalities first, claim reasons. */
  @Get('settings/reference-lists') referenceListsPublic(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicReferenceLists(db);
    });
  }
  /** Signed-out emergency numbers for the wallet and SOS list (ADR-063). */
  @Get('settings/emergency-numbers') emergencyNumbersList(
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicEmergencyNumbers(db);
    });
  }
  @Get('auth/actors') async actors() {
    if (!this.db.config.devLogin) fail(404, 'NOT_FOUND', 'Not found.');
    return this.db.tx(
      undefined,
      async (db) => (await db.query('SELECT id,name FROM auth_development_actors()')).rows,
    );
  }
  @Post('auth/dev') async development(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    // The socket's own address, never req.ip: with Express `trust proxy` req.ip comes from
    // X-Forwarded-For (S3, ADR-097). Config also refuses DEV_LOGIN with a trusted proxy hop.
    if (
      !this.db.config.devLogin ||
      this.db.config.trustProxyHops > 0 ||
      !devLoginAddresses.includes(req.socket.remoteAddress ?? '')
    )
      fail(404, 'NOT_FOUND', 'Not found.');
    this.auth.checkOrigin(req);
    const { userId } = z.object({ userId: z.string().uuid() }).strict().parse(body);
    const user = await this.db.tx(
      undefined,
      async (db) =>
        (await db.query('SELECT id FROM auth_development_actors() WHERE id=$1', [userId])).rows[0],
    );
    if (!user) fail(401, 'DEV_IDENTITY', 'Development identity not found.');
    return this.auth.session(userId, res);
  }
  // Traveller one-time-code sign-in (ADR-025). 503 in production until a gateway is
  // accepted (ADR-016); 404 while the `traveller.signin` flag's global default is off.
  @Get('auth/methods') async methods() {
    // Social providers (ADR-054): broker configured and the provider flag's default on.
    return {
      ...(await this.otp.methods()),
      providers: await this.traveller.providers(),
      // The demo account list exists only with DEV_LOGIN (retest R6: no 404 request otherwise).
      devLogin: this.db.config.devLogin,
    };
  }
  // Traveller broker sign-in (ADR-054). 404 while TRAVELLER_OIDC_* is unset or the provider's
  // `traveller.signin.<provider>` default is off. A first sign-in waits for consent.
  @Get('auth/traveller/login') travellerLogin(@Req() req: Request, @Res() res: Response) {
    return this.traveller.login(req, res);
  }
  @Get('auth/traveller/callback') travellerCallback(@Req() req: Request, @Res() res: Response) {
    return this.traveller.callback(req, res);
  }
  @Get('auth/traveller/consent') travellerConsentDetails(@Req() req: Request) {
    return this.traveller.consentDetails(req);
  }
  @Post('auth/traveller/consent') travellerConsent(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.traveller.consent(req, res, body);
  }
  // Linked sign-in methods in Account (ADR-055). Travellers only (403 NOT_TRAVELLER); adding
  // or removing needs CSRF and a sign-in under five minutes old (403 REAUTH_REQUIRED).
  @Get('account/sign-in-methods') signInMethodList(@Req() req: Request) {
    return this.signInMethods.list(req);
  }
  @Post('account/sign-in-methods/link') @HttpCode(200) signInMethodLink(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.signInMethods.link(req, res, body);
  }
  @Post('account/sign-in-methods/otp') @HttpCode(200) signInMethodOtp(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    return this.signInMethods.linkOtp(req, body);
  }
  @Delete('account/sign-in-methods/:id') signInMethodUnlink(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.signInMethods.unlink(req, id);
  }
  @Post('auth/otp/start') @HttpCode(202) otpStart(@Req() req: Request, @Body() body: unknown) {
    return this.otp.start(req, body);
  }
  @Post('auth/otp/verify') otpVerify(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.otp.verify(req, res, body);
  }
  // Native traveller app sign-in (ADR-080): the same one-time code, refused from a browser.
  // Verify returns a bearer token in the body and sets no cookie; sign out with
  // DELETE /api/v1/auth/session and the token.
  @Post('auth/native/otp/start') @HttpCode(202) nativeOtpStart(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    return this.otp.start(req, body, true);
  }
  @Post('auth/native/otp/verify') nativeOtpVerify(@Req() req: Request, @Body() body: unknown) {
    return this.otp.verifyNative(req, body);
  }
  @Get('auth/login') login(@Req() req: Request, @Res() res: Response) {
    return this.auth.login(req, res);
  }
  @Get('auth/callback') callback(@Req() req: Request, @Res() res: Response) {
    return this.auth.callback(req, res);
  }
  @Get('auth/session') async session(@Req() req: Request) {
    const session = (await this.auth.identity(req))!;
    return { csrf: session.csrf };
  }
  @Delete('auth/session') async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.logout(req, res);
  }
  @Get('me') async me(@Req() req: Request) {
    const ctx = await this.auth.context(req);
    const memberships = await this.db.tx(
      ctx,
      async (db) =>
        (
          await db.query(
            'SELECT m.tenant_id AS id,m.role,o.name FROM memberships m JOIN organisations o ON o.id=m.tenant_id WHERE user_id=$1 AND active',
            [ctx.userId],
          )
        ).rows,
    );
    const { jurisdictions, flags, unreadNotifications, medicalReviewer, signInMethods } =
      await this.db.tx(ctx, async (db) => ({
        jurisdictions: (
          await db.query(
            'SELECT scope,code,label,catalog_version AS "catalogVersion" FROM jurisdiction_assignments WHERE active ORDER BY scope,label',
          )
        ).rows,
        flags: await loadFlags(db, ctx),
        unreadNotifications: await unreadCount(db),
        // UI hint only (which insurer screen opens first); RLS still decides every claim row.
        medicalReviewer:
          ctx.role === 'insurer' &&
          (await db.query('SELECT actor_is_medical_reviewer($1) AS ok', [ctx.tenantId])).rows[0]
            ?.ok === true,
        // UI hint only (ADR-055): show Account > Sign-in methods to traveller accounts that
        // can manage them, so other accounts never call the endpoint and log a 403 (L3).
        signInMethods:
          ctx.role === 'customer' &&
          (await db.query('SELECT traveller_link_actor() AS actor')).rows[0]?.actor === ctx.userId,
      }));
    return {
      ...ctx,
      memberships,
      jurisdictions,
      flags,
      unreadNotifications,
      medicalReviewer,
      signInMethods,
      laoQrGateway: Boolean(this.db.config.paymentGateway),
      mode: serverMode(this.db.config),
      demoWorkflows: demonstration(this.db.config),
      devLogin: this.db.config.devLogin,
    };
  }
  // In-app inbox (ADR-022). Served whatever `ui.notifications` says: flags are UI
  // switches, never authorization, and RLS limits every row to the actor and tenant.
  @Get('notifications') async notifications(@Req() req: Request) {
    const ctx = await this.auth.context(req);
    return this.db.tx(ctx, (db) => listNotifications(db, ctx, req.query));
  }
  @Post('notifications/read-all') async readAll(@Req() req: Request) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, (db) => markAllRead(db));
  }
  @Post('notifications/:id/read') async read(@Req() req: Request, @Param('id') id: string) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, (db) => markRead(db, id));
  }
  // Push devices (ADR-096): the app registers its push token for the signed-in user, and
  // removes it on sign-out. Registering sends nothing; the delivery worker does that.
  @Post('notifications/devices') async addDevice(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, (db) => registerPushDevice(db, ctx, this.db.config.key, body));
  }
  @Post('notifications/devices/remove') async dropDevice(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, (db) => removePushDevice(db, this.db.config.key, body));
  }
  // Hospital finder directory (ADR-029): any signed-in role reads it; only admin and staff
  // write it (checked here and again by RLS). Not flag-gated: the flag decides the UI only.
  @Get('facilities') async facilities(@Req() req: Request) {
    const ctx = await this.auth.context(req);
    return this.db.tx(ctx, async (db) =>
      listFacilities(db, ctx, req.query, (await loadFlags(db, ctx))[insurerWorkspaceFlag] === true),
    );
  }
  @Post('facilities') async addFacility(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, async (db) => {
      // An editor role must also be in the operations organisation (S5, ADR-097); RLS
      // repeats it. Other roles keep their FORBIDDEN answer from createFacility.
      if ((directoryEditors as readonly string[]).includes(ctx.role))
        await assertOperationsTenant(db);
      return createFacility(db, ctx, body);
    });
  }
  @Put('facilities/:id') async changeFacility(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.auth.context(req, true);
    return this.db.tx(ctx, async (db) => {
      if ((directoryEditors as readonly string[]).includes(ctx.role))
        await assertOperationsTenant(db);
      return updateFacility(db, ctx, id, body);
    });
  }
  // Pilot funnel events (ADR-032). Answers 204 and stores nothing while `pilot.analytics`
  // is off for the actor. Otherwise each event must be allow-listed with allow-listed
  // properties (400), fit the per-actor budget (429) and lands as an INSERT-only row with
  // the actor pseudonymised. A beacon may carry the CSRF token and tenant in the body.
  @Post('events') @HttpCode(204) async events(@Req() req: Request, @Body() body: unknown) {
    if (body && typeof body === 'object') {
      const { csrf, tenantId } = body as { csrf?: unknown; tenantId?: unknown };
      if (typeof csrf === 'string' && req.headers['x-csrf-token'] === undefined)
        req.headers['x-csrf-token'] = csrf;
      if (typeof tenantId === 'string' && req.headers['x-tenant-id'] === undefined)
        req.headers['x-tenant-id'] = tenantId;
    }
    const ctx = await this.auth.context(req, true);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[pilotAnalyticsFlag]) return;
    const { events } = pilotEventBatch.parse(body);
    const actor = this.pilot.pseudonyms.actor(ctx.userId);
    if (!(await this.pilot.limiter.take(this.db, actor, events.length)))
      fail(429, 'RATE_LIMIT', 'Too many events. Try again shortly.');
    await this.db.tx(ctx, (db) => recordPilotEvents(db, ctx, actor, events));
  }
  // Upload storage boundary (ADR-023). The body is the raw file; the declared Content-Type
  // must be allow-listed and match the file signature, and the size cap is enforced while
  // streaming. Metadata comes from the query string; the client's file name is ignored.
  @Post('uploads') async upload(@Req() req: Request) {
    const { ctx, objects } = await this.uploadContext(req, true);
    const query = uploadQuery.parse(req.query);
    const mediaType = declaredMediaType(req.headers['content-type']);
    if (!mediaType) fail(415, 'UPLOAD_TYPE_NOT_ALLOWED', 'Upload a PDF, JPEG or PNG file.');
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > uploadMaxBytes) {
      const e = tooLarge();
      fail(e.status, e.code, e.message);
    }
    if (query.caseId) await this.db.tx(ctx, (db) => assertCaseVisible(db, query.caseId!));
    let stored: Awaited<ReturnType<typeof receive>>;
    try {
      stored = await receive(req, mediaType!, objects);
    } catch (error) {
      if (error instanceof UploadRejected) fail(error.status, error.code, error.message);
      throw error;
    }
    try {
      const recorded = await this.db.tx(ctx, (db) =>
        recordUpload(db, ctx, { ...query, mediaType: mediaType!, ...stored }),
      );
      metrics.uploadsReceived.inc();
      return recorded;
    } catch (error) {
      // No row, no object: remove the bytes that were stored for this request.
      await objects.delete(stored.key).catch(() => undefined);
      throw error;
    }
  }
}
