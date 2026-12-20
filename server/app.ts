import 'reflect-metadata';
import {
  Module,
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Req,
  Res,
  Inject,
  HttpCode,
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { ZodError, z } from 'zod';
import { Database } from './database.js';
import { Auth, fail } from './auth.js';
import { Platform } from './platform.js';
import { DevelopmentOtpSender, Otp } from './otp.js';
import { DeliveryOtpSender } from './otpMessage.js';
import { liveDeliveryAdapter } from './notifyProviders.js';
import { TravellerSignin } from './traveller.js';
import { SharedLimiter } from './rateLimit.js';
import { clientAddress } from './clientAddress.js';
import { SignInMethods } from './linking.js';
import { loadFlags } from './flags.js';
import { govDashboard, govDashboardFlag } from './govDashboard.js';
import { GroupCheckout } from './groupCheckout.js';
import { groupCheckoutFlag } from '../shared/groupCheckout.js';
import { Pseudonymiser, pilotAnalyticsFlag, pilotEventBatch, recordPilotEvents } from './pilot.js';
import { listNotifications, markAllRead, markRead, unreadCount } from './notifications.js';
import { registerPushDevice, removePushDevice } from './pushDevices.js';
import { createFacility, directoryEditors, listFacilities, updateFacility } from './facilities.js';
import {
  decide as insurerDecide,
  insurerWorkspaceFlag,
  network as insurerNetwork,
  portfolio as insurerPortfolio,
  requestEndorsement,
  setNetwork as setInsurerNetwork,
  workspace as insurerWorkspace,
} from './insurer.js';
import {
  agencyWorkspaceFlag,
  applyEndorsement,
  assertAgency,
  endorsements as agencyEndorsements,
  parseRoster,
  rosterSource,
  workspace as agencyWorkspace,
} from './agency.js';
import { LocalObjectStorage, type ObjectStorage } from './storage.js';
import {
  UploadRejected,
  assertCaseVisible,
  declaredMediaType,
  deleteUpload,
  downloadName,
  downloadable,
  receive,
  recordUpload,
  tooLarge,
  uploadFlag,
  uploadMetadata,
  uploadQuery,
} from './uploads.js';
import {
  assertTraveller,
  copyToDraft,
  createClaimLink,
  createPerson,
  deletePerson,
  listPeople,
  peopleFlag,
  redeemClaim,
  revokeClaimLink,
  updatePerson,
} from './people.js';
import { uploadMaxBytes } from '../shared/contracts.js';
import { createHash } from 'node:crypto';
import { loadConfig, type Config } from './config.js';
import { Integrations } from './integrations.js';
import { createSupportRequest, listSupportRequests, supportFlag } from './support.js';
import {
  assertHospital,
  caseNotices,
  coverCheckInput,
  coverResult,
  createNotice,
  hospitalHome,
  hospitalPortalFlag,
  recordCheckTrip,
  recordLookup,
  shortRefCandidates,
} from './hospital.js';
import { tokenFromReference } from '../shared/hospital.js';
import { hashPrefixFromShortRef, parseShortRef } from '../shared/qrRef.js';
import { previewReadiness, teletourCase } from './teletour.js';
import { teletourFlag } from '../shared/teletour.js';
import {
  applyBorderAction,
  assertBorder,
  borderFlag,
  checkRecordedAt,
  expectedArrivals,
  parseBorderSync,
} from './border.js';
import {
  adminCase,
  assertConsoleRole,
  assertOperationsTenant,
  assignRole,
  caseAudit,
  consoleAudit,
  decideAdmin,
  endReveal,
  grantPendingAccess,
  invite,
  listExceptions,
  listPendingAccess,
  listUsers,
  requestAdmin,
  reveal,
  revoke,
} from './admin.js';
import { adminConsoleFlag, consoleRoles } from '../shared/admin.js';
import {
  acknowledge as sosAcknowledge,
  addNote as sosAddNote,
  assertDeskRole,
  assignResponder as sosAssign,
  deskCase,
  deskQueue,
  escalate as sosEscalate,
  myCases as sosMyCases,
  openDrill,
  resolve as sosResolve,
} from './sos.js';
import { sosDeskFlag, sosLiveAlertFlag } from '../shared/sos.js';
import { ruleApproverRoles, ruleAuthorRoles, rulesFlag } from '../shared/rules.js';
import {
  activeRules,
  assertRuleReader,
  createDraft,
  decide as decideRule,
  diffVersions,
  editDraft,
  getRuleVersion,
  listRuleVersions,
  submitDraft,
} from './rules.js';
import { refundFlag } from '../shared/refunds.js';
import {
  assertInsurer as assertRefundInsurer,
  assertRequester as assertRefundRequester,
  caseRefunds,
  createRefund,
  insurerDecide as refundDecide,
  insurerRefunds,
  moneyAction as refundMoney,
  moneyTrack as refundMoneyTrack,
  submitRefund,
  withdrawRefund,
} from './refunds.js';
import { insurerDirectory, publicInsurers } from './insurerDirectory.js';
import {
  productCatalog,
  publicCatalog,
  publicEmergencyNumbers,
  publicReferenceLists,
  publicServiceTimes,
  publishedExchangeRates,
  serviceTimes,
} from './catalog.js';
import { financeFlag } from '../shared/finance.js';
import {
  assertFinanceReader,
  createStatement,
  financeParties,
  importDetail as financeImportDetail,
  importSettlement,
  ledger as financeLedger,
  moneyOverview as financeOverview,
  ledgerCsv,
  listExceptions as financeExceptions,
  listImports as financeImports,
  listStatements,
  resolveException as financeResolve,
  statementAction,
  statementDetail,
} from './finance.js';
import type { Context, FeatureFlags } from '../shared/contracts.js';
import { claimsFlag } from '../shared/claims.js';
import {
  addDocument as addClaimDocument,
  appealClaim,
  assertClaimInsurer,
  billGop,
  hospitalGopClaim,
  assertClaimTraveller,
  claimOptions,
  createClaim,
  decideClaim,
  insurerClaimDetail,
  insurerQueue as insurerClaimQueue,
  moveMoney as moveClaimMoney,
  myClaims,
  replyToClaim,
  requestInformation,
  submitClaim,
  travellerClaim,
  withdrawClaim,
} from './claims.js';
import {
  assertGopInsurer,
  closeGop,
  createGop,
  decideGop,
  gopFlag,
  hospitalGopList,
  insurerGop,
  insurerGopList,
  invoiceGop,
  reconcileGop,
  replyGop,
  requestInfoGop,
  submitGop,
  travellerGop,
  withdrawGop,
} from './gop.js';
import type { PoolClient } from 'pg';
import {
  assertSupportDesk,
  assertTicketRequester,
  deskAssign,
  deskMove,
  deskNote,
  deskQueue as supportDeskQueue,
  deskReply,
  deskTicket,
  insurerComplaints,
  linkOptions,
  myTickets,
  openTicket,
  requestRefundReview,
  requesterMove,
  requesterReply,
  ticketDetail,
} from './supportDesk.js';
import { supportDeskFlag } from '../shared/support.js';
import {
  settingApproverRoles,
  settingAuthorRoles,
  settingReaderRoles,
  settingsFlag,
} from '../shared/settings.js';
import {
  createInsurerPortal,
  createSettingDraft,
  decideSetting,
  grantInsurerAccess,
  listInsurerPortals,
  publicSettingAsset,
  uploadSettingAsset,
  diffSettingVersions,
  editSettingDraft,
  getSettingVersion,
  listSettingVersions,
  publicContacts,
  publishSettingDraft,
  submitSettingDraft,
  systemSettings,
} from './settings.js';
import {
  buildInfo,
  errorClass,
  errorCode,
  log,
  metrics,
  metricsEndpoint,
  requestObserver,
} from './observability.js';

/** Loopback socket addresses the development sign-in accepts (S3, ADR-097). */
const devLoginAddresses = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

@Catch()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Check the supplied fields.',
          fields: error.issues.map((e) => ({ path: e.path.join('.'), message: e.message })),
        },
      });
      return;
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      res.status(error.getStatus()).json({
        error: typeof body === 'string' ? { code: 'REQUEST_ERROR', message: body } : body,
      });
      return;
    }
    const code = (error as { code?: string })?.code;
    if (code === '23505') {
      res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'This action was already recorded. Refresh the application.',
        },
      });
      return;
    }
    // Never serialize database messages, payloads or stack traces to a client or general log.
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message:
          'The request could not be completed. Retry or contact support with the request ID.',
      },
    });
    log('error', 'request.failed', {
      requestId: res.getHeader('x-request-id'),
      errorClass: errorClass(error),
      code: errorCode(error),
    });
  }
}

/** Holds the object storage adapter; none in production until a provider exists (ADR-023). */
class UploadStore {
  constructor(readonly objects?: ObjectStorage) {}
}
/** Pilot funnel analytics helpers (ADR-032): actor pseudonyms and the per-actor budget. */
class PilotEvents {
  /** Events per actor per minute, shared by every API instance (ADR-088). */
  readonly limiter = new SharedLimiter('pilot.events', 60, 60_000);
  constructor(readonly pseudonyms: Pseudonymiser) {}
}
@Controller()
class Api {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Auth) private auth: Auth,
    @Inject(Platform) private platform: Platform,
    @Inject(UploadStore) private storage: UploadStore,
    @Inject(Otp) private otp: Otp,
    @Inject(TravellerSignin) private traveller: TravellerSignin,
    @Inject(SignInMethods) private signInMethods: SignInMethods,
    @Inject(PilotEvents) private pilot: PilotEvents,
    @Inject(Integrations) private integrations: Integrations,
  ) {}
  /**
   * Upload routes answer 404 while `platform.uploads` is off for the actor (ADR-021): a
   * rollout switch only. Access still comes from the session, RLS and the scan state.
   */
  private async uploadContext(req: Request, write = false) {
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
  private async peopleContext(req: Request, write = false) {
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
  private async hospitalContext(req: Request, write = false) {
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
  private async admin<T>(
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
  @Get('admin/exceptions') adminExceptions(@Req() req: Request) {
    return this.admin(req, false, consoleRoles, (db) => listExceptions(db));
  }
  @Get('admin/cases/:id') adminCaseView(@Req() req: Request, @Param('id') id: string) {
    return this.admin(req, false, consoleRoles, (db, ctx) =>
      adminCase(db, ctx, this.db.config.key, id),
    );
  }
  @Post('admin/cases/:id/reveals') adminReveal(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin(req, true, ['admin', 'staff'], async (db, ctx) => {
      await reveal(db, ctx, id, body);
      return adminCase(db, ctx, this.db.config.key, id);
    });
  }
  @Post('admin/cases/:id/reveals/end') adminEndReveal(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.admin(req, true, ['admin', 'staff'], async (db, ctx) => {
      await endReveal(db, ctx, id);
      return adminCase(db, ctx, this.db.config.key, id);
    });
  }
  @Get('admin/cases/:id/audit') adminCaseAudit(@Req() req: Request, @Param('id') id: string) {
    return this.admin(req, false, ['admin', 'staff'], (db) => caseAudit(db, id, req.query));
  }
  @Get('admin/audit') adminAudit(@Req() req: Request) {
    return this.admin(req, false, ['admin', 'staff'], (db) => consoleAudit(db, req.query));
  }
  /**
   * Integration modes (ADR-047), read-only for console roles: which external integrations
   * are synthetic, off or live. No secrets; contract references only as present/absent.
   */
  @Get('admin/integrations') adminIntegrations(@Req() req: Request) {
    return this.admin(req, false, consoleRoles, async () => this.integrations.view());
  }
  @Get('admin/users') adminUsers(@Req() req: Request) {
    return this.admin(req, false, ['admin'], (db) => listUsers(db));
  }
  @Post('admin/users') adminInvite(@Req() req: Request, @Body() body: unknown) {
    return this.admin(req, true, ['admin'], (db, ctx) => invite(db, ctx, body));
  }
  @Put('admin/users/:id/role') adminAssign(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin(req, true, ['admin'], async (db, ctx) => {
      await assignRole(db, ctx, id, body);
      return { status: 'SAVED' };
    });
  }
  @Post('admin/users/:id/revoke') adminRevoke(@Req() req: Request, @Param('id') id: string) {
    return this.admin(req, true, ['admin'], async (db, ctx) => {
      await revoke(db, ctx, id);
      return { status: 'SAVED' };
    });
  }
  // Pending access for broker sign-ins (ADR-051): admin only; staff or finance, never admin.
  @Get('admin/pending-access') adminPendingAccess(@Req() req: Request) {
    return this.admin(req, false, ['admin'], (db) => listPendingAccess(db));
  }
  @Post('admin/pending-access/:id/grant') adminGrantAccess(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin(req, true, ['admin'], (db, ctx) => grantPendingAccess(db, ctx, id, body));
  }
  @Post('admin/users/:id/admin-requests') adminRequest(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin(req, true, ['admin'], (db, ctx) => requestAdmin(db, ctx, id, body));
  }
  @Post('admin/admin-requests/:id/decision') adminDecide(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin(req, true, ['admin'], async (db, ctx) => {
      await decideAdmin(db, ctx, id, body);
      return { status: 'SAVED' };
    });
  }
  /**
   * SOS desk console (ADR-043): 404 while `sos.desk` is off for the actor, 403 for any role
   * but admin/staff or a tenant that is not an operations organisation. RLS and the
   * `sos_case_guard` trigger repeat the role, tenant and transition checks.
   */
  private async sosDesk<T>(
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
  private sosAction(
    req: Request,
    id: string,
    act: (db: PoolClient, ctx: Context) => Promise<void>,
  ) {
    return this.sosDesk(req, true, async (db, ctx) => {
      await act(db, ctx);
      return deskCase(db, this.db.config.key, id);
    });
  }
  @Get('sos/desk/cases') sosQueue(@Req() req: Request) {
    return this.sosDesk(req, false, (db) => deskQueue(db, req.query));
  }
  @Get('sos/desk/cases/:id') sosCase(@Req() req: Request, @Param('id') id: string) {
    return this.sosDesk(req, false, (db) => deskCase(db, this.db.config.key, id));
  }
  @Post('sos/desk/drills') sosDrill(@Req() req: Request, @Body() body: unknown) {
    return this.sosDesk(req, true, async (db, ctx) => {
      const { id } = await openDrill(db, ctx, this.db.config.key, body);
      metrics.sosDrills.inc();
      return deskCase(db, this.db.config.key, id);
    });
  }
  @Post('sos/desk/cases/:id/acknowledge') sosAck(@Req() req: Request, @Param('id') id: string) {
    return this.sosAction(req, id, (db, ctx) => sosAcknowledge(db, ctx, this.db.config.key, id));
  }
  @Post('sos/desk/cases/:id/notes') sosNote(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.sosAction(req, id, (db, ctx) => sosAddNote(db, ctx, this.db.config.key, id, body));
  }
  @Post('sos/desk/cases/:id/assignments') sosAssignResponder(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.sosAction(req, id, (db, ctx) => sosAssign(db, ctx, this.db.config.key, id, body));
  }
  @Post('sos/desk/cases/:id/escalate') sosEscalateCase(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.sosAction(req, id, (db, ctx) => sosEscalate(db, ctx, this.db.config.key, id, body));
  }
  @Post('sos/desk/cases/:id/resolve') sosResolveCase(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.sosAction(req, id, (db, ctx) => sosResolve(db, ctx, this.db.config.key, id, body));
  }
  /**
   * A traveller's own SOS cases, status only. Rolls out with `sos.desk` (404 while off for
   * the traveller); today only drills exist, each labelled as one.
   */
  @Get('sos/my-cases') async sosMine(@Req() req: Request) {
    const ctx = await this.auth.context(req);
    if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Only a traveller has SOS cases.');
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[sosDeskFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return this.db.tx(ctx, (db) => sosMyCases(db));
  }
  /**
   * Claims (ADR-041): 404 while `claims` is off for the actor, 403 for a role other than the
   * traveller (customer) or insurer side named here, 503 outside the isolated demonstration.
   * RLS and the claim triggers repeat owner, insurer-tenant, reviewer and transition checks.
   */
  private async claims<T>(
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
  @Get('claims/options') claimOptions(@Req() req: Request) {
    return this.claims(req, false, 'traveller', (db, _ctx, uploads) =>
      claimOptions(db, this.db.config.key, uploads),
    );
  }
  @Get('claims') claimList(@Req() req: Request) {
    return this.claims(req, false, 'traveller', (db) => myClaims(db));
  }
  @Post('claims') claimCreate(@Req() req: Request, @Body() body: unknown) {
    return this.claims(req, true, 'traveller', (db, ctx) =>
      createClaim(db, ctx, this.db.config.key, body),
    );
  }
  @Get('claims/:id') claimView(@Req() req: Request, @Param('id') id: string) {
    return this.claims(req, false, 'traveller', (db, ctx) =>
      travellerClaim(db, ctx, this.db.config.key, id),
    );
  }
  @Post('claims/:id/documents') claimDocument(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'traveller', (db, ctx, uploads) =>
      addClaimDocument(db, ctx, this.db.config.key, id, body, uploads),
    );
  }
  @Post('claims/:id/submit') claimSubmit(@Req() req: Request, @Param('id') id: string) {
    return this.claims(req, true, 'traveller', (db, ctx) =>
      submitClaim(db, ctx, this.db.config.key, id),
    );
  }
  @Post('claims/:id/reply') claimReply(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'traveller', (db, ctx) =>
      replyToClaim(db, ctx, this.db.config.key, id, body),
    );
  }
  @Post('claims/:id/withdraw') claimWithdraw(@Req() req: Request, @Param('id') id: string) {
    return this.claims(req, true, 'traveller', (db, ctx) =>
      withdrawClaim(db, ctx, this.db.config.key, id),
    );
  }
  @Post('claims/:id/appeal') claimAppeal(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'traveller', (db, ctx) =>
      appealClaim(db, ctx, this.db.config.key, id, body),
    );
  }
  @Get('insurer/claims') insurerClaims(@Req() req: Request) {
    return this.claims(req, false, 'insurer', (db, ctx) => insurerClaimQueue(db, ctx, req.query));
  }
  @Get('insurer/claims/:id') insurerClaim(@Req() req: Request, @Param('id') id: string) {
    return this.claims(req, false, 'insurer', (db, ctx) =>
      insurerClaimDetail(db, ctx, this.db.config.key, id),
    );
  }
  @Post('insurer/claims/:id/needs-info') insurerClaimInfo(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'insurer', (db, ctx) =>
      requestInformation(db, ctx, this.db.config.key, id, body),
    );
  }
  @Post('insurer/claims/:id/decision') insurerClaimDecision(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'insurer', (db, ctx) =>
      decideClaim(db, ctx, this.db.config.key, id, body),
    );
  }
  @Post('insurer/claims/:id/payout') insurerClaimPayout(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.claims(req, true, 'insurer', (db, ctx) =>
      moveClaimMoney(db, ctx, this.db.config.key, id, body),
    );
  }
  /**
   * Live alert from the traveller to the desk. Refused while `sos.live_alert` is off (always,
   * in this release): no staffed 24/7 desk monitors alerts. Even with the flag on, nothing is
   * created until the desk, its procedure and a migration lifting the drill-only CHECK on
   * sos_desk_cases are accepted (ADR-043 PENDING).
   */
  @Post('sos/alerts') async sosAlert(@Req() req: Request) {
    const ctx = await this.auth.context(req, true);
    if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Only a traveller can raise an SOS.');
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[sosLiveAlertFlag]) {
      metrics.sosAlerts.inc({ result: 'refused_flag_off' });
      fail(
        403,
        'LIVE_ALERT_OFF',
        'Live SOS alerts are off: no staffed 24/7 desk monitors them. Call emergency services.',
      );
    }
    metrics.sosAlerts.inc({ result: 'not_ready' });
    fail(
      501,
      'LIVE_ALERT_NOT_READY',
      'Live SOS alerts are not available yet. Call emergency services.',
    );
  }
  /**
   * Rules as configuration (ADR-039): 404 while `rules.config` is off for the actor, 403
   * for any role outside `allowed` or a non-operations tenant. RLS and the
   * rule_set_versions trigger repeat the role, author and four-eyes checks.
   */
  private async rules<T>(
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
  @Get('admin/rules') rulesList(@Req() req: Request) {
    return this.rules(req, false, consoleRoles, (db) => listRuleVersions(db, req.query));
  }
  @Get('admin/rules/diff') rulesDiff(@Req() req: Request) {
    return this.rules(req, false, consoleRoles, (db) => diffVersions(db, req.query));
  }
  @Get('admin/rules/:id') rulesGet(@Req() req: Request, @Param('id') id: string) {
    return this.rules(req, false, consoleRoles, (db) => getRuleVersion(db, id));
  }
  @Post('admin/rules') rulesCreate(@Req() req: Request, @Body() body: unknown) {
    return this.rules(req, true, ruleAuthorRoles, (db, ctx) => createDraft(db, ctx, body));
  }
  @Put('admin/rules/:id') rulesEdit(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.rules(req, true, ruleAuthorRoles, (db, ctx) => editDraft(db, ctx, id, body));
  }
  @Post('admin/rules/:id/submit') rulesSubmit(@Req() req: Request, @Param('id') id: string) {
    return this.rules(req, true, ruleAuthorRoles, (db, ctx) => submitDraft(db, ctx, id));
  }
  @Post('admin/rules/:id/decision') rulesDecide(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.rules(req, true, ruleApproverRoles, (db, ctx) => decideRule(db, ctx, id, body));
  }
  /** Read-only active rules for every role that uses them (ADR-039), per `ruleReaders`. */
  @Get('rules/active') async rulesActive(@Req() req: Request) {
    const ctx = await this.auth.context(req, false);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[rulesFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertRuleReader(ctx);
    return this.db.tx(ctx, (db) => activeRules(db, ctx, req.query));
  }
  /**
   * Admin Settings (ADR-060): 404 while `admin.settings` is off for the actor, 403 for any
   * role outside `allowed` or a non-operations tenant. RLS and the setting_versions trigger
   * repeat the role, author and four-eyes checks.
   */
  private async settings<T>(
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
  @Get('admin/settings/versions') settingsList(@Req() req: Request) {
    return this.settings(req, false, settingReaderRoles, (db) =>
      listSettingVersions(db, req.query),
    );
  }
  @Get('admin/settings/diff') settingsDiff(@Req() req: Request) {
    return this.settings(req, false, settingReaderRoles, (db) =>
      diffSettingVersions(db, req.query),
    );
  }
  @Get('admin/settings/system') settingsSystem(@Req() req: Request) {
    return this.settings(req, false, settingReaderRoles, (db, _ctx, flags) =>
      systemSettings(db, flags),
    );
  }
  @Get('admin/settings/versions/:id') settingsGet(@Req() req: Request, @Param('id') id: string) {
    return this.settings(req, false, settingReaderRoles, (db) => getSettingVersion(db, id));
  }
  @Post('admin/settings/versions') settingsCreate(@Req() req: Request, @Body() body: unknown) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      createSettingDraft(db, ctx, body),
    );
  }
  @Put('admin/settings/versions/:id') settingsEdit(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      editSettingDraft(db, ctx, id, body, this.db.config.key),
    );
  }
  @Post('admin/settings/versions/:id/submit') settingsSubmit(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      submitSettingDraft(db, ctx, id),
    );
  }
  @Post('admin/settings/versions/:id/publish') settingsPublish(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      publishSettingDraft(db, ctx, id),
    );
  }
  @Post('admin/settings/versions/:id/decision') settingsDecide(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.settings(req, true, settingApproverRoles, (db, ctx) =>
      decideSetting(db, ctx, id, body),
    );
  }
  // Insurer partners (ADR-062): portals (insurer organisations) and logo uploads.
  @Get('admin/settings/portals') settingsPortals(@Req() req: Request) {
    return this.settings(req, false, settingReaderRoles, (db) => listInsurerPortals(db));
  }
  @Post('admin/settings/portals') settingsPortalCreate(@Req() req: Request, @Body() body: unknown) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      createInsurerPortal(db, ctx, body),
    );
  }
  @Post('admin/settings/portals/:id/members') settingsPortalMember(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      grantInsurerAccess(db, ctx, id, body),
    );
  }
  @Post('admin/settings/assets') settingsAsset(@Req() req: Request, @Body() body: unknown) {
    return this.settings(req, true, settingAuthorRoles, (db, ctx) =>
      uploadSettingAsset(db, ctx, body),
    );
  }
  /** A settings image (insurer logo) by its sha256; immutable, so cached for a year. */
  @Get('settings/assets/:sha') async settingsAssetGet(
    @Param('sha') sha: string,
    @Res() res: Response,
  ) {
    const asset = await this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicSettingAsset(db, sha);
    });
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(asset.bytes);
  }
  /**
   * The insurer directory (ADR-062): approved insurer partners, public fields only, or the
   * synthetic A-E placeholders until a version is approved. Signed-out readable.
   */
  @Get('insurers') insurers(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicInsurers(await insurerDirectory(db));
    });
  }
  /**
   * Signed-out public contacts (ADR-060): the hotline and support details printed on the
   * ePolicy and traveller screens. Every field is null until an approved version sets it.
   */
  @Get('settings/contacts') settingsContacts(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.db.tx(undefined, async (db) => {
      await db.query('SET LOCAL transaction_read_only = on');
      return publicContacts(db);
    });
  }
  /**
   * Refund and cancel (ADR-040): 404 while `refund.cancel` is off for the actor (rollout
   * switch), then a role check per side. RLS and the refund_request_guard trigger repeat the
   * case, insurer and operations checks. Every money state is a simulator state.
   */
  private async refund<T>(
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
  @Get('refunds/cases/:id') refundCase(@Req() req: Request, @Param('id') id: string) {
    return this.refund(req, false, assertRefundRequester, (db, ctx, flags) =>
      caseRefunds(db, ctx, this.db.config.key, id, !!flags[uploadFlag] && !!this.storage.objects),
    );
  }
  @Post('refunds/cases/:id') refundCreate(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.refund(req, true, assertRefundRequester, async (db, ctx, flags) =>
      createRefund(
        db,
        ctx,
        this.db.config.key,
        id,
        body,
        (await insurerDirectory(db)).tenants,
        !!flags[uploadFlag] && !!this.storage.objects,
      ),
    );
  }
  @Post('refunds/:id/submit') refundSubmit(@Req() req: Request, @Param('id') id: string) {
    return this.refund(req, true, assertRefundRequester, (db, ctx) =>
      submitRefund(db, ctx, this.db.config.key, id),
    );
  }
  @Post('refunds/:id/withdraw') refundWithdraw(@Req() req: Request, @Param('id') id: string) {
    return this.refund(req, true, assertRefundRequester, (db, ctx) => withdrawRefund(db, ctx, id));
  }
  @Get('insurer/refunds') refundQueue(@Req() req: Request) {
    return this.refund(req, false, assertRefundInsurer, (db, ctx) => insurerRefunds(db, ctx));
  }
  @Post('insurer/refunds/:id/decision') refundDecision(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.refund(req, true, assertRefundInsurer, (db, ctx) =>
      refundDecide(db, ctx, id, body),
    );
  }
  @Get('admin/refunds') refundMoneyList(@Req() req: Request) {
    return this.refund(
      req,
      false,
      (ctx) => assertConsoleRole(ctx, consoleRoles),
      async (db) => {
        await assertOperationsTenant(db);
        return refundMoneyTrack(db);
      },
    );
  }
  @Post('admin/refunds/:id/money') refundMoneyStep(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.refund(
      req,
      true,
      (ctx) => assertConsoleRole(ctx, ['finance', 'staff']),
      async (db, ctx) => {
        await assertOperationsTenant(db);
        return refundMoney(db, ctx, id, body);
      },
    );
  }
  /**
   * Finance screens (ADR-044): 404 while `admin.console` or `finance.console` is off for the
   * actor, 403 for any role but finance/admin or a tenant that is not an operations
   * organisation, 503 outside the isolated demonstration. RLS, the finance_* functions and
   * guard triggers repeat the role, tenant, four-eyes and immutability checks. Synthetic only.
   */
  private async finance<T>(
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
  private financeDemoOnly() {
    if (this.db.config.production || !this.db.config.demoWorkflows)
      fail(
        503,
        'PARTNER_CONTRACT_REQUIRED',
        'Finance screens are available only in the isolated demonstration environment.',
      );
  }
  @Get('admin/finance/parties') financePartyList(@Req() req: Request) {
    return this.finance(req, false, (db) => financeParties(db));
  }
  @Get('admin/finance/reconciliations') financeImportList(@Req() req: Request) {
    return this.finance(req, false, (db) => financeImports(db));
  }
  @Post('admin/finance/reconciliations') financeImport(@Req() req: Request, @Body() body: unknown) {
    return this.finance(req, true, (db, ctx) => importSettlement(db, ctx, body));
  }
  @Get('admin/finance/reconciliations/:id') financeImportView(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.finance(req, false, (db) => financeImportDetail(db, id));
  }
  @Get('admin/finance/exceptions') financeExceptionList(@Req() req: Request) {
    return this.finance(req, false, (db) => financeExceptions(db));
  }
  @Post('admin/finance/exceptions/:id/resolve') financeExceptionResolve(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.finance(req, true, (db, ctx) => financeResolve(db, ctx, id, body));
  }
  /** Money in, out and waiting for a period (audit G7); finance and admin, read-only. */
  @Get('admin/finance/overview') financeOverviewView(@Req() req: Request) {
    return this.finance(req, false, (db) => financeOverview(db, req.query));
  }
  @Get('admin/finance/ledger') financeLedgerView(@Req() req: Request) {
    return this.finance(req, false, (db) => financeLedger(db));
  }
  @Get('admin/finance/ledger.csv') async financeLedgerCsv(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const csv = ledgerCsv(await this.finance(req, false, (db) => financeLedger(db)));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="synthetic-refund-payout-ledger.csv"',
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.end(csv);
  }
  @Get('admin/finance/statements') financeStatements(@Req() req: Request) {
    return this.finance(req, false, (db, ctx) => listStatements(db, ctx, req.query));
  }
  @Post('admin/finance/statements') financeDraft(@Req() req: Request, @Body() body: unknown) {
    return this.finance(req, true, (db, ctx) => createStatement(db, ctx, body));
  }
  @Get('admin/finance/statements/:id') financeStatement(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.finance(req, false, (db, ctx) => statementDetail(db, ctx, id));
  }
  @Post('admin/finance/statements/:id/action') financeStatementAction(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.finance(req, true, (db, ctx) => statementAction(db, ctx, id, body));
  }
  /** An insurer's own approved settlement statements, read-only (ADR-044). */
  private async insurerFinance(req: Request) {
    const ctx = await this.auth.context(req, false);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[financeFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot read this.');
    this.financeDemoOnly();
    return ctx;
  }
  @Get('insurer/finance/statements') async insurerStatements(@Req() req: Request) {
    const ctx = await this.insurerFinance(req);
    return this.db.tx(ctx, (db) => listStatements(db, ctx, {}, 'insurer_settlement'));
  }
  @Get('insurer/finance/statements/:id') async insurerStatement(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.insurerFinance(req);
    return this.db.tx(ctx, (db) => statementDetail(db, ctx, id, 'insurer_settlement'));
  }
  /** An agency's own approved commission statements, read-only, in /agency (ADR-044). */
  private async agencyFinance(req: Request) {
    const ctx = await this.agencyContext(req);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[financeFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertAgency(ctx);
    return ctx;
  }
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
      mode: this.db.config.production ? 'live' : 'demonstration',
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
      products: this.db.config.production && catalog.version === null ? [] : catalog.active,
      synthetic: !this.db.config.production,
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
      mode: this.db.config.production ? 'live' : 'demonstration',
      demoWorkflows: this.db.config.demoWorkflows,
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
  @Get('uploads/:id') async uploadInfo(@Req() req: Request, @Param('id') id: string) {
    const { ctx } = await this.uploadContext(req);
    return this.db.tx(ctx, (db) => uploadMetadata(db, ctx, id));
  }
  @Get('uploads/:id/content') async uploadContent(
    @Req() req: Request,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { ctx, objects } = await this.uploadContext(req);
    const file = await this.db.tx(ctx, (db) => downloadable(db, id));
    const body = await objects.get(file.key);
    // The row's checksum is the integrity contract; a mismatch never reaches the client.
    if (
      body.length !== file.byteSize ||
      createHash('sha256').update(body).digest('hex') !== file.sha256
    )
      fail(500, 'UPLOAD_INTEGRITY', 'The file could not be read. Contact support.');
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(body.length));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${downloadName(id, file.mediaType)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.end(body);
  }
  @Delete('uploads/:id') async removeUpload(@Req() req: Request, @Param('id') id: string) {
    const { ctx } = await this.uploadContext(req, true);
    return this.db.tx(ctx, (db) => deleteUpload(db, ctx, id));
  }
  @Get('people') async people(@Req() req: Request) {
    const ctx = await this.peopleContext(req);
    return this.db.tx(ctx, (db) => listPeople(db, this.db.config.key));
  }
  @Post('people') async addPerson(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => createPerson(db, ctx, this.db.config.key, body));
  }
  @Post('people/travellers') async peopleForDraft(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => copyToDraft(db, this.db.config.key, body));
  }
  @Post('people/claims') async claimPerson(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => redeemClaim(db, body));
  }
  @Put('people/:id') async editPerson(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => updatePerson(db, this.db.config.key, id, body));
  }
  @Delete('people/:id') async removePerson(@Req() req: Request, @Param('id') id: string) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => deletePerson(db, id, req.query));
  }
  @Post('people/:id/claim-link') async claimLink(@Req() req: Request, @Param('id') id: string) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => createClaimLink(db, ctx, this.db.config.key, id));
  }
  @Delete('people/:id/claim-link') async cancelClaimLink(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.peopleContext(req, true);
    return this.db.tx(ctx, (db) => revokeClaimLink(db, id));
  }
  /**
   * Guarantee of payment (ADR-042). Hospital side: 404 unless both `portal.hospital` and `gop`
   * are on for the actor, 403 for any role but hospital. Insurer side: 404 while `gop` is off,
   * 403 for any role but insurer, 503 outside the isolated demonstration (synthetic decisions,
   * ADR-011 guard). RLS and gop_request_guard (migration 036) repeat every check.
   */
  private async gopHospital<T>(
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
  private async gopInsurer<T>(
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
  @Get('hospital/gop') hospitalGops(@Req() req: Request) {
    return this.gopHospital(req, false, (db, _ctx, now) =>
      hospitalGopList(db, this.db.config.key, now),
    );
  }
  @Post('hospital/gop') async hospitalGopCreate(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const { gop, created } = await this.gopHospital(req, true, (db, ctx, now) =>
      createGop(db, ctx, this.db.config.key, body, now),
    );
    if (!created) res.status(200);
    return gop;
  }
  @Post('hospital/gop/:id/submit') hospitalGopSubmit(@Req() req: Request, @Param('id') id: string) {
    return this.gopHospital(req, true, (db, ctx, now) =>
      submitGop(db, ctx, this.db.config.key, id, now),
    );
  }
  @Post('hospital/gop/:id/reply') hospitalGopReply(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopHospital(req, true, (db, ctx, now) =>
      replyGop(db, ctx, this.db.config.key, id, body, now),
    );
  }
  @Post('hospital/gop/:id/withdraw') hospitalGopWithdraw(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopHospital(req, true, (db, ctx, now) =>
      withdrawGop(db, ctx, this.db.config.key, id, body ?? {}, now),
    );
  }
  @Post('hospital/gop/:id/close') hospitalGopClose(@Req() req: Request, @Param('id') id: string) {
    return this.gopHospital(req, true, (db, _ctx, now) =>
      closeGop(db, this.db.config.key, id, now),
    );
  }
  @Post('hospital/gop/:id/invoice') hospitalGopInvoice(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopHospital(req, true, (db, ctx, now) =>
      invoiceGop(db, ctx, this.db.config.key, id, body, now),
    );
  }
  /**
   * Hospital-billed claim on the hospital's own GOP (migration 040): needs `portal.hospital`,
   * `gop` and `claims` (404 otherwise), the hospital role, and the isolated demonstration
   * (503 otherwise, as every claims route).
   */
  private async gopClaim<T>(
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
  @Get('hospital/gop/:id/claim') hospitalGopClaim(@Req() req: Request, @Param('id') id: string) {
    return this.gopClaim(req, false, (db) => hospitalGopClaim(db, id));
  }
  @Post('hospital/gop/:id/claim') hospitalGopBill(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopClaim(req, true, (db, ctx) => billGop(db, ctx, this.db.config.key, id, body));
  }
  @Get('insurer/gop') insurerGops(@Req() req: Request) {
    return this.gopInsurer(req, false, (db, _ctx, now) =>
      insurerGopList(db, this.db.config.key, now),
    );
  }
  @Get('insurer/gop/:id') insurerGopOne(@Req() req: Request, @Param('id') id: string) {
    return this.gopInsurer(req, false, (db, _ctx, now) =>
      insurerGop(db, this.db.config.key, id, now),
    );
  }
  @Post('insurer/gop/:id/decision') insurerGopDecision(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopInsurer(req, true, (db, ctx, now) =>
      decideGop(db, ctx, this.db.config.key, id, body, now),
    );
  }
  @Post('insurer/gop/:id/info-request') insurerGopInfo(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.gopInsurer(req, true, (db, ctx, now) =>
      requestInfoGop(db, ctx, this.db.config.key, id, body, now),
    );
  }
  @Post('insurer/gop/:id/reconcile') insurerGopReconcile(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.gopInsurer(req, true, (db, _ctx, now) =>
      reconcileGop(db, this.db.config.key, id, now),
    );
  }
  /**
   * The traveller's view of guarantee requests on their own case: status, hospital and dates
   * only. 404 while `gop` is off for the traveller; 403 for any role but a traveller.
   */
  @Get('cases/:id/gop') async caseGop(@Req() req: Request, @Param('id') id: string) {
    const ctx = await this.auth.context(req);
    if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[gopFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return this.db.tx(ctx, async (db) => {
      z.string().uuid().parse(id);
      if (!(await db.query('SELECT 1 FROM cases WHERE id=$1', [id])).rowCount)
        fail(404, 'NOT_FOUND', 'Application was not found.');
      return travellerGop(db, id);
    });
  }
  @Get('hospital/home') async hospitalHome(@Req() req: Request) {
    const ctx = await this.hospitalContext(req);
    return this.db.tx(ctx, (db) => hospitalHome(db, this.db.config.key));
  }
  // Every lookup is recorded with its purpose before any status is read (audit first).
  @Post('hospital/cover-checks') async coverCheck(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.hospitalContext(req, true);
    const input = coverCheckInput.parse(body);
    if (!(await this.hospitalLookups.take(this.db, ctx.userId)))
      fail(429, 'RATE_LIMIT', 'Too many checks. Try again shortly.');
    const facilityDenied = (error: { message?: string }) => {
      if (error?.message === 'FACILITY_DENIED')
        fail(403, 'FACILITY_DENIED', 'Your account does not act for this facility.');
      throw error;
    };
    // The short reference under the QR (ADR-077): only with a matching date of birth. A wrong
    // date answers exactly like an unknown reference, and both are recorded as NOT_FOUND.
    const shortRef = tokenFromReference(input.reference) ? null : parseShortRef(input.reference);
    let resolved: string | null | undefined;
    if (shortRef) {
      if (!input.birthDate)
        fail(
          400,
          'BIRTH_DATE_REQUIRED',
          'Enter the traveller’s date of birth to check a short reference.',
        );
      resolved = null;
      const candidates = await this.db
        .tx(ctx, (db) => shortRefCandidates(db, input.facilityId, hashPrefixFromShortRef(shortRef)))
        .catch(facilityDenied);
      for (const c of candidates) {
        const v = await this.platform.readVerificationAs(
          { tenantId: c.case_tenant_id, ownerId: c.owner_id },
          c.token_hash,
        );
        if (v?.traveller && v.traveller.birthDate === input.birthDate) {
          resolved = c.token_hash;
          break;
        }
      }
    }
    const lookup = await this.db
      .tx(ctx, (db) => recordLookup(db, input, resolved))
      .catch(facilityDenied);
    const verification =
      lookup.outcome === 'FOUND' && lookup.tokenHash
        ? await this.platform.readVerificationAs(
            { tenantId: lookup.case_tenant_id!, ownerId: lookup.owner_id! },
            lookup.tokenHash,
          )
        : null;
    // Package, insurer and network for this facility (migration 058): GOP only in network.
    const facts =
      verification && lookup.tokenHash
        ? await this.platform.coverFactsAs(
            { tenantId: lookup.case_tenant_id!, ownerId: lookup.owner_id! },
            lookup.tokenHash,
            input.facilityId,
          )
        : null;
    // A cancelled traveller records no trip, so no guarantee can follow this check (R1).
    if (verification?.trip && !verification.cancelled)
      await this.db.tx(ctx, (db) =>
        recordCheckTrip(db, lookup.check_id, verification.trip!, facts),
      );
    return coverResult(input, lookup, verification, this.platform.now(), facts);
  }
  @Post('hospital/notices') async hospitalNotice(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const ctx = await this.hospitalContext(req, true);
    const { notice, created } = await this.db.tx(ctx, (db) =>
      createNotice(db, ctx, this.db.config.key, body, this.platform.now()),
    );
    if (!created) res.status(200);
    return notice;
  }
  // Notices about a case: the traveller side through the case policy, an insurer through its
  // pre-review task. Read-only, not flag-gated: rows exist only where a hospital recorded one.
  @Get('cases/:id/hospital-notices') async caseHospitalNotices(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.auth.context(req);
    if (!['customer', 'preparer', 'submitter'].includes(ctx.role))
      fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
    return this.db.tx(ctx, async (db) => {
      z.string().uuid().parse(id);
      if (!(await db.query('SELECT 1 FROM cases WHERE id=$1', [id])).rowCount)
        fail(404, 'NOT_FOUND', 'Application was not found.');
      return caseNotices(db, id, this.db.config.key);
    });
  }
  @Get('insurer/tasks/:id/hospital-notices') async insurerHospitalNotices(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.auth.context(req);
    if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
    return this.db.tx(ctx, async (db) => {
      z.string().uuid().parse(id);
      const task = (
        await db.query('SELECT case_id FROM insurer_tasks WHERE id=$1 AND insurer_tenant_id=$2', [
          id,
          ctx.tenantId,
        ])
      ).rows[0];
      if (!task) fail(404, 'NOT_FOUND', 'Insurer task was not found.');
      return caseNotices(db, task.case_id, this.db.config.key);
    });
  }
  @Get('cases') async list(@Req() req: Request) {
    return this.platform.list(await this.auth.context(req));
  }
  @Get('wallet') async wallet(@Req() req: Request) {
    return this.platform.wallet(await this.auth.context(req));
  }
  /**
   * Insurer workspace (ADR-034): 404 while `insurer.workspace` is off for the actor, so the
   * read-only task list above stays the only insurer screen. Role checks repeat in
   * server/insurer.ts and RLS (migration 028). Every decision is synthetic.
   */
  private async insurerContext(req: Request, write = false) {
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
  @Get('insurer/workspace') async insurerQueue(@Req() req: Request) {
    const ctx = await this.insurerContext(req);
    return this.db.tx(ctx, async (db) =>
      insurerWorkspace(
        db,
        ctx,
        (await serviceTimes(db, { insurerReviewMinutes: this.db.config.insurerSlaMinutes }))
          .insurerReviewMinutes,
      ),
    );
  }
  /** Portfolio KPIs of the insurer's own tenant (audit G7). */
  @Get('insurer/workspace/portfolio') async insurerPortfolioView(@Req() req: Request) {
    const ctx = await this.insurerContext(req);
    return this.db.tx(ctx, (db) => insurerPortfolio(db, ctx));
  }
  @Post('insurer/workspace/decisions') async insurerDecision(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const ctx = await this.insurerContext(req, true);
    return this.db.tx(ctx, (db) => insurerDecide(db, ctx, body));
  }
  @Get('insurer/workspace/network') async insurerNetwork(@Req() req: Request) {
    const ctx = await this.insurerContext(req);
    return this.db.tx(ctx, (db) => insurerNetwork(db, ctx));
  }
  @Put('insurer/workspace/network/:id') async insurerNetworkMark(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.insurerContext(req, true);
    return this.db.tx(ctx, (db) => setInsurerNetwork(db, ctx, id, body));
  }
  @Post('cases/:id/endorsements') async endorsement(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.insurerContext(req, true);
    return this.db.tx(ctx, (db) => requestEndorsement(db, ctx, this.db.config.key, id, body));
  }
  /**
   * Agency workspace (ADR-035): 404 while `agency.workspace` is off for the actor, so the
   * travel desk stays the only agency screen. Role checks repeat in server/agency.ts and
   * RLS (migration 029). Every stage, decision and figure is synthetic.
   */
  private async agencyContext(req: Request, write = false) {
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
  @Get('agency/workspace') async agencyHome(@Req() req: Request) {
    const ctx = await this.agencyContext(req);
    return this.db.tx(ctx, (db) => agencyWorkspace(db, ctx, this.db.config.key, req.query));
  }
  @Get('agency/cases/:id/endorsements') async agencyChanges(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const ctx = await this.agencyContext(req);
    return this.db.tx(ctx, (db) => agencyEndorsements(db, ctx, this.db.config.key, id));
  }
  @Post('agency/cases/:id/endorsements') async agencyChange(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.agencyContext(req, true);
    return this.db.tx(ctx, (db) => requestEndorsement(db, ctx, this.db.config.key, id, body));
  }
  @Post('agency/endorsements/:id/apply') async agencyApply(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.agencyContext(req, true);
    return this.db.tx(ctx, (db) =>
      applyEndorsement(
        db,
        ctx,
        this.db.config.key,
        (previous, incoming) => this.platform.groupTravellers(previous, incoming),
        id,
        body,
      ),
    );
  }
  @Post('agency/cases') async agencyCopy(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.agencyContext(req, true);
    const { application } = await this.db.tx(ctx, (db) =>
      rosterSource(db, ctx, this.db.config.key, body),
    );
    return this.platform.create(ctx, application);
  }
  @Post('agency/manifest') async agencyManifest(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.agencyContext(req, true);
    return parseRoster(ctx, body);
  }
  @Get('insurer/tasks') async insurerTasks(@Req() req: Request) {
    return this.platform.insurerTasks(await this.auth.context(req));
  }
  @Get('insurer/tasks/:id') async insurerTask(@Req() req: Request, @Param('id') id: string) {
    return this.platform.insurerTask(await this.auth.context(req), id);
  }
  @Get('cases/page') async page(@Req() req: Request) {
    return this.platform.page(await this.auth.context(req), req.query);
  }
  @Get('profile') async profile(@Req() req: Request) {
    return this.platform.profile(await this.auth.context(req));
  }
  @Put('profile') async saveProfile(@Req() req: Request, @Body() body: unknown) {
    return this.platform.saveProfile(await this.auth.context(req, true), body);
  }
  @Post('cases') async create(@Req() req: Request, @Body() body: unknown) {
    return this.platform.create(await this.auth.context(req, true), body);
  }
  @Get('cases/:id') async detail(@Req() req: Request, @Param('id') id: string) {
    return this.platform.detail(await this.auth.context(req), id);
  }
  @Get('cases/:id/audit') async auditTrail(@Req() req: Request, @Param('id') id: string) {
    return this.platform.auditTrail(await this.auth.context(req), id, req.query);
  }
  @Get('cases/:id/imports') async importsPage(@Req() req: Request, @Param('id') id: string) {
    return this.platform.importsPage(await this.auth.context(req), id, req.query);
  }
  @Put('cases/:id') async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.update(await this.auth.context(req, true), id, body);
  }
  @Put('cases/:id/cover-choice') async saveCoverChoice(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.saveCoverChoice(await this.auth.context(req, true), id, body);
  }
  @Post('cases/:id/submit') async submit(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.submit(await this.auth.context(req, true), id, body);
  }
  @Post('cases/:id/teletour') async submitTour(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.submitTour(await this.auth.context(req, true), id, body);
  }
  // TeleTour upgrade (ADR-036): 404 while `teletour.v2` is off for the actor (rollout
  // switch only); roles and RLS still decide access.
  private async teletourContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[teletourFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return ctx;
  }
  @Get('teletour/cases/:id') async teletourCase(@Req() req: Request, @Param('id') id: string) {
    const ctx = await this.teletourContext(req);
    return this.db.tx(ctx, (db) =>
      teletourCase(
        db,
        ctx,
        id,
        (decisions, order) => this.platform.tourStatus(decisions, order),
        this.db.config.key,
      ),
    );
  }
  @Post('teletour/cases/:id/readiness') @HttpCode(200) async teletourReadiness(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.teletourContext(req, true);
    return this.db.tx(ctx, (db) => previewReadiness(db, ctx, id, body));
  }
  @Post('verification/check') async verify(@Req() req: Request, @Body() body: unknown) {
    return this.platform.verify(await this.auth.context(req), (body as { token?: unknown })?.token);
  }
  // Signed-out QR verify (ADR-031): no session, no cookie use, masked view, own rate limit.
  @Post('public/verification') async publicVerify(@Req() req: Request, @Body() body: unknown) {
    return this.platform.publicVerify(
      (req.res?.locals.clientAddress as string | undefined) ?? clientAddress(req),
      (body as { token?: unknown } | undefined)?.token,
    );
  }
  // Help centre contact requests (ADR-031). Customers in the traveller app only: 404 while
  // `traveller.app` is off for the actor (rollout switch); RLS keeps rows to their sender.
  private async supportContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[supportFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    if (ctx.role !== 'customer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
    return ctx;
  }
  @Get('support/requests') async supportRequests(@Req() req: Request) {
    const ctx = await this.supportContext(req);
    return this.db.tx(ctx, (db) => listSupportRequests(db, this.db.config.key));
  }
  @Post('support/requests') async createSupport(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.supportContext(req, true);
    return this.db.tx(ctx, (db) => createSupportRequest(db, ctx, body, this.db.config.key));
  }
  /**
   * Disputes and support (ADR-045): 404 while `support.desk` is off for the actor (rollout
   * switch); 403 for a role outside the side named here; the desk also needs an operations
   * tenant. RLS, the ticket insert policy and `support_ticket_guard` repeat every check.
   */
  private async ticket<T>(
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
  @Get('support/tickets') supportTickets(@Req() req: Request) {
    return this.ticket(req, false, 'requester', (db) => myTickets(db));
  }
  @Get('support/linkable') supportLinkable(@Req() req: Request) {
    return this.ticket(req, false, 'requester', (db, ctx) => linkOptions(db, ctx));
  }
  @Post('support/tickets') supportOpen(@Req() req: Request, @Body() body: unknown) {
    return this.ticket(req, true, 'requester', (db, ctx, uploads) =>
      openTicket(db, ctx, this.db.config.key, body, uploads),
    );
  }
  @Post('support/refund-review') supportRefundReview(@Req() req: Request, @Body() body: unknown) {
    return this.ticket(req, true, 'requester', (db, ctx, uploads) =>
      requestRefundReview(db, ctx, this.db.config.key, body, uploads),
    );
  }
  @Get('support/tickets/:id') supportTicket(@Req() req: Request, @Param('id') id: string) {
    return this.ticket(req, false, 'requester', (db, ctx, uploads) =>
      ticketDetail(db, ctx, this.db.config.key, id, uploads),
    );
  }
  @Post('support/tickets/:id/messages') supportReply(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.ticket(req, true, 'requester', (db, ctx, uploads) =>
      requesterReply(db, ctx, this.db.config.key, id, body, uploads),
    );
  }
  @Post('support/tickets/:id/reopen') supportReopen(@Req() req: Request, @Param('id') id: string) {
    return this.ticket(req, true, 'requester', (db, ctx, uploads) =>
      requesterMove(db, ctx, this.db.config.key, id, 'open', uploads),
    );
  }
  @Post('support/tickets/:id/close') supportClose(@Req() req: Request, @Param('id') id: string) {
    return this.ticket(req, true, 'requester', (db, ctx, uploads) =>
      requesterMove(db, ctx, this.db.config.key, id, 'closed', uploads),
    );
  }
  @Get('support/desk/tickets') supportDesk(@Req() req: Request) {
    return this.ticket(req, false, 'desk', (db, ctx) => supportDeskQueue(db, ctx, req.query));
  }
  @Get('support/desk/tickets/:id') supportDeskTicket(@Req() req: Request, @Param('id') id: string) {
    return this.ticket(req, false, 'desk', (db, ctx) =>
      deskTicket(db, ctx, this.db.config.key, id),
    );
  }
  /** Runs a desk action, then returns the ticket as the desk now sees it. */
  private deskAction(
    req: Request,
    id: string,
    act: (db: PoolClient, ctx: Context) => Promise<void>,
  ) {
    return this.ticket(req, true, 'desk', async (db, ctx) => {
      await act(db, ctx);
      return deskTicket(db, ctx, this.db.config.key, id);
    });
  }
  @Post('support/desk/tickets/:id/assign') supportAssign(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.deskAction(req, id, (db, ctx) => deskAssign(db, ctx, id));
  }
  @Post('support/desk/tickets/:id/reply') supportDeskReply(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deskAction(req, id, (db, ctx) => deskReply(db, ctx, this.db.config.key, id, body));
  }
  @Post('support/desk/tickets/:id/notes') supportDeskNote(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deskAction(req, id, (db, ctx) => deskNote(db, ctx, this.db.config.key, id, body));
  }
  @Post('support/desk/tickets/:id/status') supportDeskStatus(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.deskAction(req, id, (db, ctx) => deskMove(db, ctx, id, body));
  }
  @Get('insurer/complaints') supportInsurerComplaints(@Req() req: Request) {
    return this.ticket(req, false, 'insurer', (db) => insurerComplaints(db));
  }
  // Border officer phone app (ADR-037). 404 while `portal.border` is off for the actor
  // (rollout switch), 403 for any role but border; RLS limits rows to the officer's
  // authority tenant and checkpoints.
  private async borderContext(req: Request, write = false) {
    const ctx = await this.auth.context(req, write);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[borderFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    assertBorder(ctx);
    return ctx;
  }
  @Get('border/arrivals') async borderArrivals(@Req() req: Request) {
    const ctx = await this.borderContext(req);
    return this.db.tx(ctx, (db) => expectedArrivals(db, ctx));
  }
  @Post('border/sync') @HttpCode(200) async borderSync(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.borderContext(req, true);
    const actions = parseBorderSync(body);
    checkRecordedAt(actions);
    const results = [];
    // One transaction per action: a conflict on one never rolls back the others.
    for (const action of actions)
      results.push(await this.db.tx(ctx, (db) => applyBorderAction(db, ctx, action)));
    return { results, synthetic: true };
  }
  // Government oversight dashboard (ADR-058). 404 while `gov.dashboard` is off for the
  // actor (rollout switch), 403 for any role but gov_*; RLS limits cells to the officer's
  // jurisdiction and the response carries counts only.
  @Get('gov/dashboard') async govDashboard(@Req() req: Request) {
    const ctx = await this.auth.context(req);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[govDashboardFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return this.db.tx(ctx, (db) => govDashboard(db, ctx, req.query));
  }
  @Post('cases/:id/verification-handles') async prepareVerification(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.platform.prepareVerification(await this.auth.context(req, true), id);
  }
  @Post('cases/:id/revise') async revise(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.revise(await this.auth.context(req, true), id, body);
  }
  /** Discards an open change of a paid ePolicy; the paid version stays (ADR-103). */
  @Post('cases/:id/replacement/discard') async discardReplacement(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.discardReplacement(await this.auth.context(req, true), id, body);
  }
  @Post('imports/preview') async preview(@Req() req: Request, @Body() body: unknown) {
    return this.platform.preview(await this.auth.context(req, true), body);
  }
  @Get('reviews') async reviews(@Req() req: Request) {
    return this.platform.reviews(await this.auth.context(req));
  }
  @Get('reviews/page') async reviewPage(@Req() req: Request) {
    return this.platform.reviewPage(await this.auth.context(req), req.query);
  }
  @Post('reviews/:id/decisions') async decide(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.decide(await this.auth.context(req, true), id, body);
  }
  @Post('cases/:id/quotes') async quote(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.quote(await this.auth.context(req, true), id, body);
  }
  @Post('quotes/:id/accept') async accept(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.accept(await this.auth.context(req, true), id, body);
  }
  @Post('quotes/:id/payment') async payment(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.payment(await this.auth.context(req, true), id, body);
  }
  @Post('payments/:id/simulate') async simulate(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.simulatePayment(await this.auth.context(req, true), id, body);
  }
  @Post('payments/:id/attempts') async startAttempt(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.startPaymentAttempt(await this.auth.context(req, true), id, body);
  }
  @Get('payment-attempts/:id') async attempt(@Req() req: Request, @Param('id') id: string) {
    return this.platform.paymentAttempt(await this.auth.context(req), id);
  }
  @Post('payment-attempts/:id/simulate') async simulateAttempt(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.simulatePaymentAttempt(await this.auth.context(req, true), id, body);
  }
  /**
   * Group tour insurance checkout (ADR-056): 404 while `group.checkout` is off for the
   * actor, so the travel desk purchase stays the only path. The mock payment always
   * succeeds and is available only in the isolated demonstration environment.
   */
  @Post('group-checkout/cases/:id/pay') async groupCheckoutPay(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.auth.context(req, true);
    const flags = await this.db.tx(ctx, (db) => loadFlags(db, ctx));
    if (!flags[groupCheckoutFlag]) fail(404, 'NOT_FOUND', 'Not found.');
    return new GroupCheckout(this.platform).pay(ctx, id, body);
  }
  @Post('cases/:id/simulate-bind') async bind(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.bind(await this.auth.context(req, true), id, body);
  }
  @Get('cases/:id/evidence') async evidence(
    @Req() req: Request,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.platform.evidence(await this.auth.context(req), id);
    res.setHeader('Content-Disposition', 'attachment; filename="etravel-demonstration.json"');
    return data;
  }
}
@Module({})
class Root {}

/**
 * The one-time-code sender the registry allows: live (provider settings validated at startup)
 * when either OTP channel is live, else the development sender where one is synthetic.
 */
export function otpSender(
  integrations: Integrations,
  config: Pick<Config, 'production' | 'devLogin'>,
  env: NodeJS.ProcessEnv = process.env,
) {
  const live = (['email', 'sms'] as const).filter((c) => integrations.mode(`otp.${c}`) === 'live');
  if (live.length)
    return new DeliveryOtpSender(
      Object.fromEntries(live.map((c) => [c, liveDeliveryAdapter(c, env, config.production)])),
    );
  return integrations.synthetic('otp.email') || integrations.synthetic('otp.sms')
    ? new DevelopmentOtpSender(config)
    : undefined;
}
export async function createApp(config: Config = loadConfig()) {
  const database = new Database(config);
  await database.verifyRole();
  const auth = new Auth(database),
    // Adapters follow the integration registry (ADR-047), never a feature flag. Only the
    // one-time-code channels can be live here (ADR-098); everything else is synthetic or off.
    integrations = new Integrations(config),
    platform = new Platform(database, integrations),
    otp = new Otp(database, auth, otpSender(integrations, config)),
    traveller = new TravellerSignin(database, auth),
    signInMethods = new SignInMethods(database, auth, traveller, otp),
    storage = new UploadStore(
      integrations.synthetic('storage.objects')
        ? new LocalObjectStorage(config.uploadDir, config.key)
        : undefined,
    ),
    pilot = new PilotEvents(new Pseudonymiser(config.key));
  const app = await NestFactory.create(
    {
      module: Root,
      controllers: [Api],
      providers: [
        { provide: Database, useValue: database },
        { provide: Auth, useValue: auth },
        { provide: Platform, useValue: platform },
        { provide: UploadStore, useValue: storage },
        { provide: Otp, useValue: otp },
        { provide: TravellerSignin, useValue: traveller },
        { provide: SignInMethods, useValue: signInMethods },
        { provide: PilotEvents, useValue: pilot },
        { provide: Integrations, useValue: integrations },
      ],
    },
    { logger: false, bodyParser: false },
  );
  app.setGlobalPrefix('api/v1');
  // req.ip from the trusted proxy's X-Forwarded-For, so rate limits count each visitor.
  app.getHttpAdapter().getInstance().set('trust proxy', config.trustProxyHops);
  app.useGlobalFilters(new Errors());
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.production ? [] : null,
        },
      },
    }),
  );
  // Request id (an incoming x-request-id is kept only when it is a UUID), access line and
  // HTTP metrics (ADR-048). Logs carry a keyed pseudonym of the user, never the id.
  const logActor = new Pseudonymiser(config.key, 'etravel-log-actor-v1');
  app.use(requestObserver((userId) => logActor.actor(userId)));
  // Requests per client address per minute, shared by every API instance (ADR-088). Test
  // processes share one address and one database, so the test limit is out of reach.
  const perAddress = new SharedLimiter(
    'http.address',
    process.env.NODE_ENV === 'test' ? 1_000_000 : 300,
    60_000,
  );
  app.use((req: Request, res: Response, next: () => void) => {
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    const address = clientAddress(req, config.clientIpHeader);
    res.locals.clientAddress = address;
    perAddress.take(database, address).then(
      (allowed) => {
        if (allowed) return next();
        res.setHeader('Retry-After', '60');
        res.status(429).json({
          error: { code: 'RATE_LIMIT', message: 'Too many requests. Try again shortly.' },
        });
      },
      // take() falls back to a memory window itself (ADR-093); an error here is a bug, and
      // refusing is safer than letting the request through unlimited.
      () => {
        res.setHeader('Retry-After', '5');
        res.status(503).json({
          error: { code: 'UNAVAILABLE', message: 'Service is busy. Try again shortly.' },
        });
      },
    );
  });
  // Prometheus text at GET /api/v1/metrics; 404 unless METRICS_TOKEN is configured.
  app.use(metricsEndpoint(config.metricsToken, database.pool));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  // Nest wraps body-parser errors in HttpExceptions before filters run, so answer them here.
  const bodyErrors: Record<string, [number, string, string]> = {
    'entity.parse.failed': [400, 'INVALID_JSON', 'Send a valid JSON request.'],
    'entity.too.large': [413, 'BODY_TOO_LARGE', 'Request exceeds the allowed size.'],
  };
  app.use((error: { type?: string }, _req: Request, res: Response, next: (e: unknown) => void) => {
    const known = error?.type ? bodyErrors[error.type] : undefined;
    if (!known) return next(error);
    res.status(known[0]).json({ error: { code: known[1], message: known[2] } });
  });
  if (config.production) {
    app.use(express.static(resolve('dist/web'), { index: false }));
    app.use((req: Request, res: Response, next: () => void) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/'))
        res.sendFile(resolve('dist/web/index.html'));
      else next();
    });
  }
  app.enableShutdownHooks();
  await app.init();
  return app;
}
