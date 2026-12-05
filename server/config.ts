import 'dotenv/config';
import { metricsToken } from './observability.js';
import { loadIntegrationSettings, type IntegrationSettings } from './integrations.js';
export type Config = {
  databaseUrl: string;
  key: string;
  origin: string;
  production: boolean;
  devLogin: boolean;
  port: number;
  /** Local object storage directory (ADR-023); development and tests only. */
  uploadDir: string;
  /** Synthetic insurer response target in minutes (ADR-034); demonstration only. */
  insurerSlaMinutes: number;
  /** Bearer token for GET /api/v1/metrics (ADR-048); unset or under 32 characters = off. */
  metricsToken?: string;
  /** External integration modes requested by deployment configuration (ADR-047). */
  integrations: IntegrationSettings;
};
export function loadConfig(): Config {
  const production = process.env.NODE_ENV === 'production';
  const databaseUrl = process.env.DATABASE_URL ?? '',
    key = process.env.DATA_ENCRYPTION_KEY ?? '',
    origin = process.env.APP_ORIGIN ?? 'http://127.0.0.1:5180';
  if (!databaseUrl || Buffer.from(key, 'base64').length !== 32)
    throw new Error(
      'DATABASE_URL and a 32-byte base64 DATA_ENCRYPTION_KEY are required. Run npm run db:setup locally.',
    );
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
  // Refuses live mode without a signed contract reference and a live adapter (ADR-047).
  const integrations = loadIntegrationSettings(process.env);
  return {
    databaseUrl,
    key,
    origin,
    production,
    devLogin: devLogin && !production,
    port: Number(process.env.PORT ?? 4180),
    uploadDir: process.env.UPLOAD_DIR ?? '.local/objects',
    insurerSlaMinutes: slaMinutes(process.env.INSURER_SLA_MINUTES),
    metricsToken: metricsToken(process.env.METRICS_TOKEN),
    integrations,
  };
}

/** 1 minute to 14 days; anything else falls back to the 4-hour demonstration default. */
function slaMinutes(value: string | undefined) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 20160 ? minutes : 240;
}
