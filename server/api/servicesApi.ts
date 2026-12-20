// API routes: Uploads, saved people, hospital portal and insurer workspace (audit B5).
// Moved unchanged from server/app.ts; registered in createApp in the original order.
import 'reflect-metadata';
import { Controller, Get, Post, Put, Delete, Param, Body, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { z } from 'zod';
import { fail } from '../auth.js';
import { loadFlags } from '../flags.js';
import { deleteUpload, downloadName, downloadable, uploadMetadata } from '../uploads.js';
import {
  copyToDraft,
  createClaimLink,
  createPerson,
  deletePerson,
  listPeople,
  redeemClaim,
  revokeClaimLink,
  updatePerson,
} from '../people.js';
import { createHash } from 'node:crypto';
import { billGop, hospitalGopClaim } from '../claims.js';
import {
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
} from '../gop.js';

import { ApiBase } from './base.js';

@Controller()
export class ServicesApi extends ApiBase {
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
}
