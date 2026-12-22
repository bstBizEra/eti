import 'dotenv/config';
import { metricsToken } from './observability.js';
import { loadIntegrationSettings, type IntegrationSettings } from './integrations.js';
import { sealKeyring } from './domain.js';
import { easyposSettings, type EasyposSettings } from './easypos.js';
export type Config = {
  databaseUrl: string;
  key: string;
  origin: string;
  production: boolean;
  /** The demonstration account picker and development sign-in (DEV_LOGIN). */
  devLogin: boolean;
  /**
   * Simulated payment, claims, refunds, guarantees and insurer and agency decisions
   * (DEMO_WORKFLOWS, test findings 1, 2 and N8). Unset, it follows DEV_LOGIN; never in production,
   * except on staging in partner test mode. Read it through `demonstration()`.
   */
  demoWorkflows: boolean;
  /**
   * Partner test on staging (STAGING_PARTNER_TEST, ADR-108): a production build that keeps every
   * production protection but runs the simulated purchase, so a partner sandbox can be tested.
   */
  partnerTest?: boolean;
  port: number;
  /** Local object storage directory (ADR-023); development and tests only. */
  uploadDir: string;
  /** Synthetic insurer response target in minutes (ADR-034); demonstration only. */
  insurerSlaMinutes: number;
  /** Bearer token for GET /api/v1/metrics (ADR-048); unset or under 32 characters = off. */
  metricsToken?: string;
  /** External integration modes requested by deployment configuration (ADR-047). */
  integrations: IntegrationSettings;
  /** EASYPOS sandbox for LaoQR attempts (ADR-106); undefined = the simulator only. */
  paymentGateway?: EasyposSettings;
  /** Traveller broker (ADR-054); undefined = the traveller broker routes answer 404. */
  travellerOidc?: TravellerOidc;
  /**
   * Reverse proxies in front of the API whose X-Forwarded-For is trusted (Express
   * `trust proxy`). 0 = none (default). Behind a load balancer, 0 makes every visitor share
   * the balancer's address, so the per-address rate limits act as one global limit.
   */
  trustProxyHops: number;
  /**
   * Client-IP header set by the trusted edge (for example `do-connecting-ip` on DigitalOcean
   * App Platform), read for per-client rate limits (ADR-093). Needs trustProxyHops above 0.
   */
  clientIpHeader?: string;
};
/** True where simulated payments, claims and decisions may run. */
export const demonstration = (
  config: Pick<Config, 'production' | 'demoWorkflows' | 'partnerTest'>,
) => config.demoWorkflows && (!config.production || config.partnerTest === true);
/** What the server tells people it is; staging in partner test mode says demonstration. */
export const serverMode = (config: Pick<Config, 'production' | 'partnerTest'>) =>
  config.production && !config.partnerTest ? 'live' : 'demonstration';

/**
 * STAGING_PARTNER_TEST=true (ADR-108). The server refuses to start with it anywhere but a
 * production build named staging, or together with any live integration.
 */
export function partnerTestMode(env: NodeJS.ProcessEnv, production: boolean) {
  const value = env.STAGING_PARTNER_TEST?.trim();
  if (!value || value === 'false') return false;
  if (value !== 'true') throw new Error('STAGING_PARTNER_TEST must be true or false.');
  if (!production || env.ETRAVEL_ENVIRONMENT !== 'staging')
    throw new Error(
      'STAGING_PARTNER_TEST=true needs NODE_ENV=production and ETRAVEL_ENVIRONMENT=staging (ADR-108).',
    );
  if (env.ETRAVEL_LIVE_INTEGRATIONS?.trim())
    throw new Error('STAGING_PARTNER_TEST=true refuses ETRAVEL_LIVE_INTEGRATIONS (ADR-108).');
  return true;
}
export type TravellerOidc = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** RP-initiated logout target after each callback: APP_ORIGIN + '/' (ADR-053/054). */
  postLogoutRedirectUri: string;
};
/** The callback path the traveller broker client registers (ADR-054). */
export const travellerCallbackPath = '/api/v1/auth/traveller/callback';
export function loadConfig(): Config {
  const production = process.env.NODE_ENV === 'production';
  const databaseUrl = process.env.DATABASE_URL ?? '',
    key = process.env.DATA_ENCRYPTION_KEY ?? '',
    origin = process.env.APP_ORIGIN ?? 'http://127.0.0.1:5180';
  if (!databaseUrl || Buffer.from(key, 'base64').length !== 32)
    throw new Error(
      'DATABASE_URL and a 32-byte base64 DATA_ENCRYPTION_KEY are required. Run npm run db:setup locally.',
    );
  // Fail at start, not at the first write, when the sealing keyring is wrong (ADR-105).
  sealKeyring();
  const devLogin = process.env.DEV_LOGIN === 'true';
  if (
    production &&
    (devLogin ||
      !origin.startsWith('https://') ||
      !process.env.OIDC_ISSUER ||
      !process.env.OIDC_CLIENT_ID ||
      !process.env.OIDC_CLIENT_SECRET ||
      !process.env.OIDC_REDIRECT_URI)
  )
    throw new Error('Production requires HTTPS, configured OIDC and DEV_LOGIN=false.');
  if (production) {
    const callback = new URL(process.env.OIDC_REDIRECT_URI!);
    if (
      !process.env.OIDC_ISSUER!.startsWith('https://') ||
      callback.origin !== new URL(origin).origin ||
      callback.pathname !== '/api/v1/auth/callback' ||
      callback.hash ||
      callback.search
    )
      throw new Error(
        'Production OIDC requires an HTTPS issuer and a callback at APP_ORIGIN/api/v1/auth/callback.',
      );
    if (new URL(databaseUrl).searchParams.get('sslmode') !== 'verify-full')
      throw new Error('Production DATABASE_URL requires sslmode=verify-full.');
  }
  // S3 (13 Dec 2026 retest, ADR-097): the development sign-in trusts only a loopback socket.
  // Behind a reverse proxy every visitor would arrive from the proxy's (often loopback)
  // address, so DEV_LOGIN and a trusted proxy hop never run together.
  if (devLogin && trustProxyHops(process.env.TRUST_PROXY_HOPS) > 0)
    throw new Error('DEV_LOGIN=true refuses TRUST_PROXY_HOPS above 0.');
  // Refuses live mode without a signed contract reference and a live adapter (ADR-047).
  const integrations = loadIntegrationSettings(process.env);
  const partnerTest = partnerTestMode(process.env, production);
  const port = Number(process.env.PORT ?? 4180);
  return {
    databaseUrl,
    key,
    origin,
    production,
    devLogin: devLogin && !production,
    demoWorkflows:
      partnerTest ||
      (!production &&
        (process.env.DEMO_WORKFLOWS === undefined
          ? devLogin
          : process.env.DEMO_WORKFLOWS === 'true')),
    partnerTest,
    port,
    uploadDir: process.env.UPLOAD_DIR ?? '.local/objects',
    insurerSlaMinutes: slaMinutes(process.env.INSURER_SLA_MINUTES),
    metricsToken: metricsToken(process.env.METRICS_TOKEN),
    integrations,
    paymentGateway: easyposSettings(process.env, production && !partnerTest),
    travellerOidc: travellerOidc(process.env, production, origin, port),
    trustProxyHops: trustProxyHops(process.env.TRUST_PROXY_HOPS),
    clientIpHeader: clientIpHeader(
      process.env.CLIENT_IP_HEADER,
      trustProxyHops(process.env.TRUST_PROXY_HOPS),
    ),
  };
}

/**
 * CLIENT_IP_HEADER: one header name (letters, digits, hyphens). It is refused without a
 * trusted proxy, because a visitor could then set it to any address (ADR-093).
 */
export function clientIpHeader(value: string | undefined, hops: number) {
  if (value === undefined || value === '') return undefined;
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name))
    throw new Error('CLIENT_IP_HEADER must be one header name.');
  if (hops < 1) throw new Error('CLIENT_IP_HEADER needs TRUST_PROXY_HOPS of 1 or more.');
  return name;
}

/** TRUST_PROXY_HOPS: a whole number of proxy hops, 0 to 3; anything else is refused. */
export function trustProxyHops(value: string | undefined) {
  if (value === undefined || value === '') return 0;
  const hops = Number(value);
  if (!Number.isInteger(hops) || hops < 0 || hops > 3)
    throw new Error('TRUST_PROXY_HOPS must be a whole number from 0 to 3.');
  return hops;
}

/**
 * Traveller broker client (ADR-052/ADR-054): all three values or none. Unset = no traveller
 * broker sign-in. Production mirrors the staff OIDC rules: an HTTPS issuer and the callback at
 * APP_ORIGIN (DEV_LOGIN is already refused there). The traveller broker must never be the staff
 * broker: a staff issuer self-provisioning traveller accounts would bypass ADR-051.
 */
export function travellerOidc(
  env: NodeJS.ProcessEnv,
  production: boolean,
  origin: string,
  port: number,
): TravellerOidc | undefined {
  const issuer = env.TRAVELLER_OIDC_ISSUER ?? '',
    clientId = env.TRAVELLER_OIDC_CLIENT_ID ?? '',
    clientSecret = env.TRAVELLER_OIDC_CLIENT_SECRET ?? '';
  if (!issuer && !clientId && !clientSecret) return undefined;
  if (!issuer || !clientId || !clientSecret)
    throw new Error(
      'TRAVELLER_OIDC_ISSUER, TRAVELLER_OIDC_CLIENT_ID and TRAVELLER_OIDC_CLIENT_SECRET are set together or not at all.',
    );
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    throw new Error('TRAVELLER_OIDC_ISSUER must be a URL.');
  }
  const bare = (value: string) => value.trim().replace(/\/+$/, '');
  if (env.OIDC_ISSUER && bare(env.OIDC_ISSUER) === bare(issuer))
    throw new Error('TRAVELLER_OIDC_ISSUER must differ from the staff OIDC_ISSUER (ADR-052).');
  if (production && url.protocol !== 'https:')
    throw new Error('Production traveller OIDC requires an HTTPS issuer.');
  // Locally the broker returns to the API port, like the staff broker proof (ADR-050).
  const redirectUri = production
    ? new URL(travellerCallbackPath, origin).href
    : `http://127.0.0.1:${port}${travellerCallbackPath}`;
  // The broker session is ended after every callback and returns here (strict match there).
  const postLogoutRedirectUri = new URL('/', origin).href;
  return { issuer, clientId, clientSecret, redirectUri, postLogoutRedirectUri };
}

/** 1 minute to 14 days; anything else falls back to the 4-hour demonstration default. */
function slaMinutes(value: string | undefined) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 20160 ? minutes : 240;
}
