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
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { ZodError, z } from 'zod';
import { Database } from './database.js';
import { Auth, fail } from './auth.js';
import { Platform } from './platform.js';
import { products } from '../shared/products.js';
import { loadConfig, type Config } from './config.js';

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
    const bodyError = error as { type?: string };
    if (bodyError?.type === 'entity.too.large') {
      res
        .status(413)
        .json({ error: { code: 'BODY_TOO_LARGE', message: 'Request exceeds the allowed size.' } });
      return;
    }
    if (bodyError?.type === 'entity.parse.failed') {
      res
        .status(400)
        .json({ error: { code: 'INVALID_JSON', message: 'Send a valid JSON request.' } });
      return;
    }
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
    console.error(
      JSON.stringify({
        event: 'request.failed',
        requestId: res.getHeader('x-request-id'),
        code: code ?? 'UNKNOWN',
      }),
    );
  }
}

@Controller()
class Api {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Auth) private auth: Auth,
    @Inject(Platform) private platform: Platform,
  ) {}
  @Get('health/live') live() {
    return {
      status: 'ok',
      mode: this.db.config.production ? 'live' : 'demonstration',
      noCoverage: true,
    };
  }
  @Get('health/ready') async ready() {
    await this.db.tx(undefined, async (db) => db.query('SELECT 1'));
    return { status: 'ok' };
  }
  @Get('catalogue') catalogue() {
    return {
      products: this.db.config.production ? [] : products,
      synthetic: !this.db.config.production,
    };
  }
  @Get('auth/actors') async actors() {
    if (!this.db.config.devLogin) fail(404, 'NOT_FOUND', 'Not found.');
    return this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            "SELECT id,name FROM users WHERE issuer='local-development' AND subject=id::text ORDER BY subject",
          )
        ).rows,
    );
  }
  @Post('auth/dev') async development(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    if (
      !this.db.config.devLogin ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip ?? '')
    )
      fail(404, 'NOT_FOUND', 'Not found.');
    this.auth.checkOrigin(req);
    const { userId } = z.object({ userId: z.string().uuid() }).strict().parse(body);
    const user = await this.db.tx(
      undefined,
      async (db) =>
        (
          await db.query(
            "SELECT id FROM users WHERE id=$1 AND issuer='local-development' AND subject=id::text",
            [userId],
          )
        ).rows[0],
    );
    if (!user) fail(401, 'DEV_IDENTITY', 'Development identity not found.');
    return this.auth.session(userId, res);
  }
  @Get('auth/register') registrationChallenge(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.registrationChallenge(req, res);
  }
  @Post('auth/register') register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.auth.register(req, res, body);
  }
  @Get('auth/reenter') reentryChallenge(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.registrationChallenge(req, res);
  }
  @Post('auth/reenter') reenter(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.auth.reenter(req, res, body);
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
    return { ...ctx, memberships, mode: this.db.config.production ? 'live' : 'demonstration' };
  }
  @Get('cases') async list(@Req() req: Request) {
    return this.platform.list(await this.auth.context(req));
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
  @Get('kyc') async kyc(@Req() req: Request) {
    return this.platform.kyc(await this.auth.context(req));
  }
  @Post('kyc') async completeKyc(@Req() req: Request, @Body() body: unknown) {
    return this.platform.completeKyc(await this.auth.context(req, true), body);
  }
  @Post('cases') async create(@Req() req: Request, @Body() body: unknown) {
    return this.platform.create(await this.auth.context(req, true), body);
  }
  @Get('cases/:id') async detail(@Req() req: Request, @Param('id') id: string) {
    return this.platform.detail(await this.auth.context(req), id);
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
  @Post('verification/check') async verify(@Req() req: Request, @Body() body: unknown) {
    return this.platform.verify(await this.auth.context(req), (body as { token?: unknown })?.token);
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
  @Post('imports/preview') async preview(@Req() req: Request, @Body() body: unknown) {
    return this.platform.preview(await this.auth.context(req, true), body);
  }
  @Get('reviews') async reviews(@Req() req: Request) {
    return this.platform.reviews(await this.auth.context(req));
  }
  @Get('reviews/page') async reviewPage(@Req() req: Request) {
    return this.platform.reviewPage(await this.auth.context(req), req.query);
  }
  @Get('reviews/:id') async reviewDetail(@Req() req: Request, @Param('id') id: string) {
    return this.platform.reviewDetail(await this.auth.context(req), id);
  }
  @Get('reviews/:id/travellers') async reviewTravellers(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.platform.reviewTravellers(await this.auth.context(req), id, req.query);
  }
  @Post('reviews/:id/decisions') async decide(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.decide(await this.auth.context(req, true), id, body);
  }
  @Post('reviews/:id/endorsements') async endorseTour(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.platform.endorseTour(await this.auth.context(req, true), id, body);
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
  @Post('cases/:id/sample-policy') async issueSamplePolicy(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.platform.issueSamplePolicy(await this.auth.context(req, true), id);
  }
  @Get('cases/:id/sample-policy.pdf') async samplePolicyPdf(
    @Req() req: Request,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.platform.samplePolicyPdf(await this.auth.context(req), id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="etravel-sample-no-coverage.pdf"');
    res.send(pdf);
  }
  @Post('cases/:id/sample-teletour') async issueSampleTour(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    return this.platform.issueSampleTour(await this.auth.context(req, true), id);
  }
  @Get('cases/:id/sample-teletour.pdf') async sampleTourPdf(
    @Req() req: Request,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.platform.sampleTourPdf(await this.auth.context(req), id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="etravel-sample-telex-no-permit.pdf"',
    );
    res.send(pdf);
  }
}
@Module({})
class Root {}
export async function createApp(config: Config = loadConfig()) {
  const database = new Database(config);
  await database.verifyRole();
  const auth = new Auth(database),
    platform = new Platform(database);
  const app = await NestFactory.create(
    {
      module: Root,
      controllers: [Api],
      providers: [
        { provide: Database, useValue: database },
        { provide: Auth, useValue: auth },
        { provide: Platform, useValue: platform },
      ],
    },
    { logger: false, bodyParser: false },
  );
  app.setGlobalPrefix('api/v1');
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
  const buckets = new Map<string, { count: number; until: number }>();
  app.use((req: Request, res: Response, next: () => void) => {
    res.setHeader('x-request-id', randomUUID());
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    const now = Date.now(),
      key = req.ip ?? 'unknown';
    let b = buckets.get(key);
    if (!b || b.until < now) {
      b = { count: 0, until: now + 60000 };
      buckets.set(key, b);
    }
    if (buckets.size > 10000)
      for (const [key, value] of buckets) if (value.until < now) buckets.delete(key);
    if (++b.count > (process.env.NODE_ENV === 'test' ? 10000 : 300)) {
      res.setHeader('Retry-After', '60');
      res
        .status(429)
        .json({ error: { code: 'RATE_LIMIT', message: 'Too many requests. Try again shortly.' } });
      return;
    }
    next();
  });
  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));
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
