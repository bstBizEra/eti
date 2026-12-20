// API routes: Cases, wallet, agency, profile, TeleTour and public verification (audit B5).
// Moved unchanged from server/app.ts; registered in createApp in the original order.
import 'reflect-metadata';
import { Controller, Get, Post, Put, Param, Body, Req, Res, HttpCode } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { z } from 'zod';
import { fail } from '../auth.js';
import { clientAddress } from '../clientAddress.js';
import {
  decide as insurerDecide,
  network as insurerNetwork,
  portfolio as insurerPortfolio,
  requestEndorsement,
  setNetwork as setInsurerNetwork,
  workspace as insurerWorkspace,
} from '../insurer.js';
import {
  applyEndorsement,
  endorsements as agencyEndorsements,
  parseRoster,
  rosterSource,
  workspace as agencyWorkspace,
} from '../agency.js';
import {
  caseNotices,
  coverCheckInput,
  coverResult,
  createNotice,
  hospitalHome,
  recordCheckTrip,
  recordLookup,
  shortRefCandidates,
} from '../hospital.js';
import { tokenFromReference } from '../../shared/hospital.js';
import { hashPrefixFromShortRef, parseShortRef } from '../../shared/qrRef.js';
import { previewReadiness, teletourCase } from '../teletour.js';
import { serviceTimes } from '../catalog.js';

import { ApiBase } from './base.js';

@Controller()
export class CasesApi extends ApiBase {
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
}
