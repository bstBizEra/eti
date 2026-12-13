import {
  disablePush,
  enablePush,
  pushState,
  type PushPlatform,
  type PushTokenStore,
} from '../push';
import { memoryTokenStore, setTokenStore, tokenStore } from '../session';

jest.mock('expo-notifications', () => ({}));

// ADR-096: phone notifications register the Expo push token for the signed-in account only
// after the traveller turns them on and allows them; off or sign-out removes the device.
type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
const pushToken = 'ExponentPushToken[synthetic-test-0001]';

const memoryPushStore = (): PushTokenStore & { value: string | null } => {
  const store = {
    value: null as string | null,
    get: async () => store.value,
    set: async (token: string) => {
      store.value = token;
    },
    clear: async () => {
      store.value = null;
    },
  };
  return store;
};
const phone = (over: Partial<PushPlatform> = {}): PushPlatform => ({
  os: 'android',
  projectId: () => '00000000-0000-4000-8000-00000000eas0',
  requestPermission: async () => true,
  token: async () => pushToken,
  ...over,
});

beforeEach(async () => {
  calls = [];
  setTokenStore(memoryTokenStore());
  await tokenStore().set({
    token: 'A'.repeat(43),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return { ok: true, status: 201, json: async () => ({}) } as Response;
  }) as typeof fetch;
});

describe('phone notifications', () => {
  it('registers the token for this account once allowed, and removes it when turned off', async () => {
    const store = memoryPushStore();
    await expect(enablePush(phone(), store)).resolves.toBe('on');
    expect(calls[0].url).toBe('http://localhost:4180/api/v1/notifications/devices');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      token: pushToken,
      platform: 'android',
    });
    await expect(pushState(store)).resolves.toBe('on');
    await expect(disablePush(store)).resolves.toBe('off');
    expect(calls[1].url).toBe('http://localhost:4180/api/v1/notifications/devices/remove');
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ token: pushToken });
    await expect(pushState(store)).resolves.toBe('off');
  });

  it('asks nothing and sends nothing without an EAS project, on the web, or when denied', async () => {
    const store = memoryPushStore();
    const ask = jest.fn(async () => true);
    await expect(
      enablePush(phone({ projectId: () => null, requestPermission: ask }), store),
    ).resolves.toBe('unavailable');
    await expect(enablePush(phone({ os: 'web', requestPermission: ask }), store)).resolves.toBe(
      'unavailable',
    );
    expect(ask).not.toHaveBeenCalled();
    await expect(enablePush(phone({ requestPermission: async () => false }), store)).resolves.toBe(
      'denied',
    );
    expect(calls).toHaveLength(0);
    expect(store.value).toBeNull();
  });

  it('forgets the token locally even when the server cannot be reached', async () => {
    const store = memoryPushStore();
    store.value = pushToken;
    global.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    await expect(disablePush(store)).resolves.toBe('off');
    expect(store.value).toBeNull();
  });
});
