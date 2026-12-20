import 'reflect-metadata';
import {
  Module,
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
import { ZodError } from 'zod';
import { Database } from './database.js';
import { Auth } from './auth.js';
import { Platform } from './platform.js';
import { DevelopmentOtpSender, Otp } from './otp.js';
import { DeliveryOtpSender } from './otpMessage.js';
import { liveDeliveryAdapter } from './notifyProviders.js';
import { TravellerSignin } from './traveller.js';
import { SharedLimiter } from './rateLimit.js';
import { clientAddress } from './clientAddress.js';
import { SignInMethods } from './linking.js';
import { Pseudonymiser } from './pilot.js';
import { LocalObjectStorage } from './storage.js';
import { loadConfig, type Config } from './config.js';
import { Integrations } from './integrations.js';
import { errorClass, errorCode, log, metricsEndpoint, requestObserver } from './observability.js';

import { PilotEvents, UploadStore } from './api/base.js';
import { ConsoleApi } from './api/consoleApi.js';
import { AccountApi } from './api/accountApi.js';
import { ServicesApi } from './api/servicesApi.js';
import { CasesApi } from './api/casesApi.js';
import { DeskApi } from './api/deskApi.js';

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
      controllers: [ConsoleApi, AccountApi, ServicesApi, CasesApi, DeskApi],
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
