// API client stub for the traveller app (ADR-079). The base URL comes from the app config
// `extra.apiUrl` (EXPO_PUBLIC_API_URL at build/start time, see app.config.ts).
//
// No authentication yet. The web uses an HttpOnly session cookie plus a CSRF token; a native
// app needs token-based auth (for example OIDC with PKCE through the identity broker and
// short-lived access tokens in secure storage). That is a separate, PENDING ADR: do not add
// cookies, stored tokens or credentials here until it is accepted.
//
// Feature flags and settings come from the API (release rings, ADR-046), never from the app
// bundle, so the app shows only what the server has switched on.
import Constants from 'expo-constants';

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

/** GET a JSON resource under /api/v1. Unauthenticated until the token-auth ADR lands. */
export async function getJson<T>(path: string, init?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(`${apiBaseUrl()}/api/v1${path}`, {
    headers: { Accept: 'application/json' },
    signal: init?.signal,
  });
  if (!response.ok) {
    let code: string | undefined;
    try {
      code = ((await response.json()) as { code?: string }).code;
    } catch {
      code = undefined;
    }
    throw new ApiError(response.status, code);
  }
  return (await response.json()) as T;
}

/** Public liveness check; the synthetic API answers mode "demonstration", noCoverage true. */
export const getHealth = () =>
  getJson<{ status: string; mode?: string; noCoverage?: boolean }>('/health/live');
