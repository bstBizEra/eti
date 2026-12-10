import { ApiError, getJson, signOut, startSignIn, verifySignIn } from '../api';
import { currentToken, memoryTokenStore, setTokenStore, tokenStore } from '../session';

// ADR-080: the client sends the stored token as a bearer header, never a cookie or CSRF token,
// and forgets it on 401 and on sign-out. Synthetic values only.
type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let replies: { status: number; body: unknown }[] = [];
const token = 'A'.repeat(43);
const later = () => new Date(Date.now() + 3600_000).toISOString();

beforeEach(() => {
  calls = [];
  replies = [];
  setTokenStore(memoryTokenStore());
  global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const reply = replies.shift() ?? { status: 200, body: {} };
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    } as Response;
  }) as typeof fetch;
});
const headers = (i: number) => calls[i].init.headers as Record<string, string>;

describe('native sign-in and bearer requests', () => {
  it('stores the verified token and sends it as a bearer header', async () => {
    replies.push({ status: 202, body: { status: 'CODE_SENT', expiresInSeconds: 600 } });
    await startSignIn({ channel: 'email', destination: 'a@example.test' });
    expect(calls[0].url).toBe('http://localhost:4180/api/v1/auth/native/otp/start');
    expect(headers(0).Authorization).toBeUndefined();
    replies.push({
      status: 201,
      body: { status: 'SIGNED_IN', token, expiresAt: later(), created: true },
    });
    await expect(
      verifySignIn({ channel: 'email', destination: 'a@example.test' }, '123456'),
    ).resolves.toEqual({ created: true });
    expect(await currentToken()).toBe(token);
    replies.push({ status: 200, body: { role: 'customer' } });
    await getJson('/me');
    expect(headers(2).Authorization).toBe(`Bearer ${token}`);
    expect(headers(2).Cookie).toBeUndefined();
    expect(headers(2)['X-CSRF-Token']).toBeUndefined();
  });

  it('forgets the token on 401 and reads the API error code', async () => {
    await tokenStore().set({ token, expiresAt: later() });
    replies.push({ status: 401, body: { error: { code: 'SESSION_EXPIRED' } } });
    await expect(getJson('/me')).rejects.toEqual(new ApiError(401, 'SESSION_EXPIRED'));
    expect(await currentToken()).toBeNull();
  });

  it('does not send an expired token', async () => {
    await tokenStore().set({ token, expiresAt: new Date(Date.now() - 1000).toISOString() });
    await getJson('/health/live');
    expect(headers(0).Authorization).toBeUndefined();
    expect(await tokenStore().get()).toBeNull();
  });

  it('revokes on sign-out and clears the token even when the server is unreachable', async () => {
    await tokenStore().set({ token, expiresAt: later() });
    replies.push({ status: 200, body: { status: 'SIGNED_OUT' } });
    await signOut();
    expect(calls[0].url).toBe('http://localhost:4180/api/v1/auth/session');
    expect(calls[0].init.method).toBe('DELETE');
    expect(headers(0).Authorization).toBe(`Bearer ${token}`);
    expect(await currentToken()).toBeNull();
    await tokenStore().set({ token, expiresAt: later() });
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await signOut();
    expect(await currentToken()).toBeNull();
  });
});
