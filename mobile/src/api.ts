// API client for the traveller app (ADR-079). The base URL comes from the app config
// `extra.apiUrl` (EXPO_PUBLIC_API_URL at build/start time, see app.config.ts).
//
// Authentication (ADR-080): the app signs in with the one-time code on the native routes
// (`/auth/native/otp/start`, `/auth/native/otp/verify`), which return an opaque bearer token in
// the body. The token is kept in secure storage (src/session.ts) and sent as
// `Authorization: Bearer` on every call; no cookies and no CSRF token. A 401 deletes it, and
// sign-out revokes it on the server. Social sign-in (broker, PKCE, app redirect) is a later ADR.
//
// Feature flags and settings come from the API (release rings, ADR-046), never from the app
// bundle, so the app shows only what the server has switched on.
import type { DelegatedReview, EPolicyStatus } from '../../shared/insurerStatus';
import Constants from 'expo-constants';
import { clearSession, currentToken, saveSession } from './session';

const extra = () => (Constants.expoConfig?.extra ?? {}) as { apiUrl?: unknown; webUrl?: unknown };

/** The configured API base URL, as set at build time (shown on Profile). */
export function apiBaseUrl(): string {
  const url = extra().apiUrl;
  return typeof url === 'string' && url.length > 0 ? url : 'http://localhost:4180';
}

/**
 * A release build talks to the API only over https (S9, 13 Dec 2026 retest): the session
 * token and the wallet's QR tokens must not cross the network in clear text. Plain http is
 * allowed only in a development build (`__DEV__`), for the local synthetic API on a laptop.
 */
export class InsecureApiUrlError extends Error {
  constructor() {
    super('The API URL must use https in a release build.');
    this.name = 'InsecureApiUrlError';
  }
}

/** The base URL when it may be used, else null: https always, http only in development. */
export function checkApiUrl(url: string, dev: boolean): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === 'https:') return url.replace(/\/+$/, '');
  if (parsed.protocol === 'http:' && dev) return url.replace(/\/+$/, '');
  return null;
}

/** The base URL every request uses; throws InsecureApiUrlError for http in a release build. */
export function requestBaseUrl(dev: boolean = __DEV__, configured: string = apiBaseUrl()): string {
  const url = checkApiUrl(configured, dev);
  if (!url) throw new InsecureApiUrlError();
  return url;
}

/** The web app's origin: traveller QR codes carry its public verify link (`/#verify/<token>`). */
export function webBaseUrl(): string {
  const url = extra().webUrl;
  return typeof url === 'string' && url.length > 0
    ? url.replace(/\/+$/, '')
    : 'http://localhost:5180';
}

export type FieldError = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    /** Fields a VALIDATION_ERROR names (paths only are used; messages stay English). */
    readonly fields: FieldError[] = [],
  ) {
    super(`API ${status}${code ? ` ${code}` : ''}`);
  }
}

/**
 * A request that never got an answer from the server (offline, DNS, connection refused):
 * React Native's fetch rejects with a TypeError ("Network request failed").
 */
export const isNetworkFailure = (error: unknown) => error instanceof TypeError;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

/** Calls /api/v1`path` with the stored bearer token, if any, and returns the JSON body. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  // Checked before the token is read, so a release build never sends it over plain http.
  const base = requestBaseUrl();
  const token = await currentToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  if (!response.ok) {
    let code: string | undefined;
    let fields: FieldError[] = [];
    try {
      const body = (await response.json()) as {
        error?: { code?: string; fields?: unknown };
        code?: string;
      };
      code = body.error?.code ?? body.code;
      if (Array.isArray(body.error?.fields))
        fields = body.error.fields.filter(
          (f): f is FieldError => typeof (f as FieldError)?.path === 'string',
        );
    } catch {
      code = undefined;
    }
    // Expired, revoked or unknown: forget the token so the app asks the traveller to sign in.
    if (response.status === 401 && token) await clearSession();
    throw new ApiError(response.status, code, fields);
  }
  return (await response.json()) as T;
}

/** GET a JSON resource under /api/v1. */
export const getJson = <T>(path: string, init?: { signal?: AbortSignal }) =>
  request<T>(path, { signal: init?.signal });

/** Public liveness check; the synthetic API answers mode "demonstration", noCoverage true. */
export const getHealth = () =>
  getJson<{ status: string; mode?: string; noCoverage?: boolean }>('/health/live');

export type Destination =
  { channel: 'email'; destination: string } | { channel: 'sms'; destination: string };

/** Sends a one-time code. Outside production the API may return it, labelled synthetic. */
export const startSignIn = (destination: Destination) =>
  request<{
    status: 'CODE_SENT';
    expiresInSeconds: number;
    development?: { code: string; synthetic: true };
  }>('/auth/native/otp/start', { method: 'POST', body: destination });

/** Checks the code and stores the returned bearer token in secure storage. */
export async function verifySignIn(destination: Destination, code: string) {
  const result = await request<{
    status: 'SIGNED_IN';
    token: string;
    expiresAt: string;
    created: boolean;
  }>('/auth/native/otp/verify', { method: 'POST', body: { ...destination, code } });
  await saveSession({ token: result.token, expiresAt: result.expiresAt });
  return { created: result.created };
}

/** Revokes the session on the server, then forgets it here even if the server is unreachable. */
export async function signOut() {
  try {
    if (await currentToken()) await request('/auth/session', { method: 'DELETE' });
  } catch {
    // Offline or already revoked: the local token is deleted below either way.
  } finally {
    await clearSession('signOut');
  }
}

// --- Traveller data (read-only in M1) -------------------------------------------------------

/**
 * One row of `GET /api/v1/cases` for a traveller, as the web traveller app lists it. A local
 * copy of `CaseSummary` (shared/contracts.ts imports zod, which this app does not bundle);
 * only the fields the app shows.
 */
export type TripSummary = {
  id: string;
  reference: string;
  kind: 'individual' | 'group';
  status: string;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  updatedAt: string;
  insuranceStage:
    | 'NOT_STARTED'
    | 'QUOTE_ACCEPTED'
    | 'PAID_AWAITING_INSURER'
    | 'DELEGATED_REVIEW_PENDING'
    | 'DELEGATED_DECLINED'
    | 'INSURER_CONFIRMED_DEMO';
};

/** The signed-in traveller's trips (the same endpoint the web traveller app uses). */
export const listTrips = (init?: { signal?: AbortSignal }) => getJson<unknown>('/cases', init);

/**
 * One card of `GET /api/v1/wallet` (shared/contracts.ts `WalletCard`), the payload the web's
 * offline wallet (ADR-028) stores. Synthetic: an issued `ePolicyStatus` is a demonstration
 * record under delegated insurer authority, never coverage.
 */
export type WalletCard = {
  caseId: string;
  reference: string;
  kind?: 'individual' | 'group';
  destination: string;
  startDate: string;
  endDate: string;
  travellers: { name: string; verificationToken: string | null }[];
  packageName: string | null;
  insurerName: string | null;
  paymentStatus: string | null;
  insurerStatus: string | null;
  bindAuthority?: 'simulated' | 'delegated_demo' | null;
  /** The insurer's review of a delegated issue (D1, 12 Dec 2026); missing on older servers. */
  insurerReview?: DelegatedReview | null;
  ePolicyStatus: EPolicyStatus;
  insurerHotline: string | null;
  synthetic: true;
};
export type WalletPayload = { generatedAt: string; cards: WalletCard[] };

/** Cards for paid or insurer-answered trips, with each traveller's verification QR token. */
export const getWallet = (init?: { signal?: AbortSignal }) =>
  getJson<WalletPayload>('/wallet', init);
