// API routes: Operations console, partner desks (insurer, SOS, claims, finance, refunds), rules and Settings (audit B5).
// Moved unchanged from server/app.ts; registered in createApp in the original order.
import 'reflect-metadata';
import { Controller, Get, Post, Put, Param, Body, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { fail } from '../auth.js';
import { loadFlags } from '../flags.js';
import { uploadFlag } from '../uploads.js';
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
} from '../admin.js';
import { consoleRoles } from '../../shared/admin.js';
import {
  acknowledge as sosAcknowledge,
  addNote as sosAddNote,
  assignResponder as sosAssign,
  deskCase,
  deskQueue,
  escalate as sosEscalate,
  myCases as sosMyCases,
  openDrill,
  resolve as sosResolve,
} from '../sos.js';
import { sosDeskFlag, sosLiveAlertFlag } from '../../shared/sos.js';
import { ruleApproverRoles, ruleAuthorRoles, rulesFlag } from '../../shared/rules.js';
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
} from '../rules.js';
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
} from '../refunds.js';
import { insurerDirectory, publicInsurers } from '../insurerDirectory.js';
import {
  createStatement,
  financeParties,
  importDetail as financeImportDetail,
  importSettlement,
  ledger as financeLedger,
  moneyOverview as financeOverview,
  ledgerCsv,
  listExceptions as financeExceptions,
  listImports as financeImports,
  listNotices,
  listStatements,
  noticeForWriter,
  resolveException as financeResolve,
  resolveNotice,
  statementAction,
  statementDetail,
} from '../finance.js';
import {
  addDocument as addClaimDocument,
  appealClaim,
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
} from '../claims.js';
import {
  settingApproverRoles,
  settingAuthorRoles,
  settingReaderRoles,
} from '../../shared/settings.js';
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
} from '../settings.js';
import { metrics } from '../observability.js';

import { ApiBase } from './base.js';

@Controller()
export class ConsoleApi extends ApiBase {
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
  /** Gateway payment notices that need a person (ADR-107). */
  @Get('admin/finance/payment-notices') paymentNotices(@Req() req: Request) {
    return this.finance(req, false, (db) => listNotices(db));
  }
  @Post('admin/finance/payment-notices/:id/resolve') paymentNoticeResolve(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.finance(req, true, (db, ctx) => resolveNotice(db, ctx, id, body));
  }
  /** Runs the same comparison again for a notice still open; the notice decides, not finance. */
  @Post('admin/finance/payment-notices/:id/recheck') async paymentNoticeRecheck(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const notice = await this.finance(req, true, (db, ctx) => noticeForWriter(db, ctx, id));
    if (notice.stuck) await this.platform.recheckNotice(id);
    return this.finance(req, false, (db) => listNotices(db));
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
}
