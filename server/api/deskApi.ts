// API routes: Support desk, border, government, reviews, quotes, payments and group checkout (audit B5).
// Moved unchanged from server/app.ts; registered in createApp in the original order.
import 'reflect-metadata';
import { Controller, Get, Post, Param, Body, Req, Res, HttpCode } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { fail } from '../auth.js';
import { loadFlags } from '../flags.js';
import { govDashboard, govDashboardFlag } from '../govDashboard.js';
import { GroupCheckout } from '../groupCheckout.js';
import { groupCheckoutFlag } from '../../shared/groupCheckout.js';
import { createSupportRequest, listSupportRequests } from '../support.js';
import {
  applyBorderAction,
  checkRecordedAt,
  expectedArrivals,
  parseBorderSync,
} from '../border.js';
import {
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
} from '../supportDesk.js';

import { ApiBase } from './base.js';

@Controller()
export class DeskApi extends ApiBase {
  @Get('support/requests') async supportRequests(@Req() req: Request) {
    const ctx = await this.supportContext(req);
    return this.db.tx(ctx, (db) => listSupportRequests(db, this.db.config.key));
  }
  @Post('support/requests') async createSupport(@Req() req: Request, @Body() body: unknown) {
    const ctx = await this.supportContext(req, true);
    return this.db.tx(ctx, (db) => createSupportRequest(db, ctx, body, this.db.config.key));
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
  /**
   * EASYPOS payment notice (ADR-106): 404 unless the sandbox gateway is configured. The notice
   * is unsigned, so only the configured addresses may send one and the database compares every
   * field with the stored request. No session, and nothing about a payment in the answer.
   */
  @Post('payments/webhooks/easypos')
  @HttpCode(200)
  async easyposNotice(@Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const gateway = this.platform.paymentGateway;
    if (!gateway) fail(404, 'NOT_FOUND', 'Not found.');
    if (!gateway!.settings.webhookAddresses.includes(res.locals.clientAddress))
      fail(403, 'SOURCE_DENIED', 'This address may not send payment notices.');
    return this.platform.gatewayNotice(body);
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
   * actor, so the travel desk purchase stays the only path. The mock payment answers at
   * once; with the test gateway (ADR-110) LaoQR returns an unpaid case with a QR to pay.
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
