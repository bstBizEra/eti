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
import Constants from 'expo-constants';
import { currentToken, tokenStore } from './session';

export function apiBaseUrl(): string {
  const url = (Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined)?.apiUrl;
  return typeof url === 'string' && url.length > 0 ? url : 'http://localhost:4180';
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`API ${status}${code ? ` ${code}` : ''}`);
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

/** Calls /api/v1`path` with the stored bearer token, if any, and returns the JSON body. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = await currentToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${apiBaseUrl()}/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  if (!response.ok) {
    let code: string | undefined;
    try {
      const body = (await response.json()) as { error?: { code?: string }; code?: string };
      code = body.error?.code ?? body.code;
    } catch {
      code = undefined;
    }
    // Expired, revoked or unknown: forget the token so the app asks the traveller to sign in.
    if (response.status === 401 && token) await tokenStore().clear();
    throw new ApiError(response.status, code);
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
  await tokenStore().set({ token: result.token, expiresAt: result.expiresAt });
  return { created: result.created };
}

/** Revokes the session on the server, then forgets it here even if the server is unreachable. */
export async function signOut() {
  try {
    if (await currentToken()) await request('/auth/session', { method: 'DELETE' });
  } catch {
    // Offline or already revoked: the local token is deleted below either way.
  } finally {
    await tokenStore().clear();
  }
}
