import { ApiError, signOut, type WalletPayload } from '../api';
import { vientianeToday } from '../dates';
import { clearSession, memoryTokenStore, saveSession, setTokenStore } from '../session';
import {
  buildWalletCache,
  clearWalletCache,
  installWalletCacheGuard,
  loadWallet,
  memoryCacheStore,
  readWalletCache,
  saveWalletCache,
  setCacheStore,
} from '../walletCache';

// Synthetic values only. The digest stands in for expo-crypto's SHA-256 (hex).
const token = 'T'.repeat(43);
const digest = async () => 'ab'.repeat(32);
const DAY = 86_400_000;
const later = () => new Date(Date.now() + 3600_000).toISOString();

const payload = (over: Record<string, unknown> = {}): WalletPayload =>
  ({
    generatedAt: '2026-12-10T07:00:00Z',
    cards: [
      {
        caseId: 'case-1',
        reference: 'ETI-0001',
        kind: 'individual',
        destination: 'Luang Prabang',
        // Relative to today so the saved card has not ended when the suite runs.
        startDate: vientianeToday(Date.now() - 2 * DAY),
        endDate: vientianeToday(Date.now() + 5 * DAY),
        travellers: [
          {
            name: 'Synthetic Traveller',
            verificationToken: token,
            documentNumber: 'DOC-1',
            birthDate: '1990-01-01',
          },
          { name: 'Second Traveller', verificationToken: null },
        ],
        packageName: 'Gold',
        insurerName: 'Placeholder insurer B',
        paymentStatus: 'SIMULATED_SUCCEEDED',
        insurerStatus: 'SIMULATED_CONFIRMED',
        bindAuthority: 'delegated_demo',
        ePolicyStatus: 'NOT_ISSUED',
        insurerHotline: null,
        synthetic: true,
        payload: { secret: true },
        ...over,
      },
    ],
  }) as unknown as WalletPayload;

let cache: ReturnType<typeof memoryCacheStore>;
beforeEach(() => {
  cache = memoryCacheStore();
  setCacheStore(cache);
  setTokenStore(memoryTokenStore());
});

describe('wallet cache', () => {
  it('keeps only what the card shows, with the printed short reference', async () => {
    const built = await buildWalletCache(payload(), '2026-12-10T07:00:00Z', digest);
    const [card] = built.cards;
    expect(card.travellers).toEqual([
      { name: 'Synthetic Traveller', token, shortRef: 'NENT-QAXB' },
      { name: 'Second Traveller', token: null, shortRef: null },
    ]);
    expect(card.bindAuthority).toBe('delegated_demo');
    // An older server sends no review: kept as null, which the card shows as pending (D1).
    expect(card.insurerReview).toBeNull();
    const reviewed = await buildWalletCache(
      payload({ insurerReview: 'ACCEPTED' }),
      '2026-12-10T07:00:00Z',
      digest,
    );
    expect(reviewed.cards[0].insurerReview).toBe('ACCEPTED');
    expect(card.kind).toBe('individual');
    expect(card.synthetic).toBe(true);
    const text = JSON.stringify(built);
    expect(text).not.toContain('DOC-1');
    expect(text).not.toContain('1990-01-01');
    expect(text).not.toContain('secret');
  });

  it('writes, reads back and clears', async () => {
    await saveWalletCache(await buildWalletCache(payload(), '2026-12-10T07:00:00Z', digest));
    const read = await readWalletCache();
    expect(read?.savedAt).toBe('2026-12-10T07:00:00Z');
    expect(read?.cards[0].reference).toBe('ETI-0001');
    await clearWalletCache();
    expect(await readWalletCache()).toBeNull();
    expect(cache.peek()).toBeNull();
  });

  it('ignores a corrupt or foreign file', async () => {
    await cache.write('{not json');
    expect(await readWalletCache()).toBeNull();
    await cache.write(JSON.stringify({ v: 2, cards: [] }));
    expect(await readWalletCache()).toBeNull();
    await cache.write(
      JSON.stringify({
        v: 1,
        savedAt: 'x',
        cards: [
          {
            endDate: vientianeToday(Date.now() + DAY),
            travellers: [{ name: 'A', token: 'short' }],
          },
        ],
      }),
    );
    expect((await readWalletCache())?.cards[0].travellers[0]).toEqual({
      name: 'A',
      token: null,
      shortRef: null,
    });
  });

  it('never stores the session token', async () => {
    await saveSession({ token: 'S'.repeat(43), expiresAt: later() });
    await loadWallet({ fetchWallet: async () => payload(), digest });
    expect(cache.peek()).not.toContain('S'.repeat(43));
  });
});

describe('offline fallback', () => {
  it('saves online and shows the saved copy, marked offline, with no network', async () => {
    const online = await loadWallet({
      fetchWallet: async () => payload(),
      digest,
      now: () => '2026-12-10T07:00:00Z',
    });
    expect(online).toMatchObject({ offline: false, error: null });
    const offline = await loadWallet({
      fetchWallet: async () => {
        throw new TypeError('Network request failed');
      },
      digest,
    });
    expect(offline.offline).toBe(true);
    expect(offline.cache?.savedAt).toBe('2026-12-10T07:00:00Z');
    expect(offline.cache?.cards[0].travellers[0].token).toBe(token);
  });

  it('reports a server error without calling it offline', async () => {
    const result = await loadWallet({
      fetchWallet: async () => {
        throw new ApiError(500, 'INTERNAL_ERROR');
      },
      digest,
    });
    expect(result).toMatchObject({ offline: false, cache: null });
    expect(result.error).toBeInstanceOf(ApiError);
  });

  it('offline with nothing saved returns no cache', async () => {
    const result = await loadWallet({
      fetchWallet: async () => {
        throw new TypeError('Network request failed');
      },
      digest,
    });
    expect(result).toEqual({ cache: null, offline: true, error: null });
  });
});

describe('clear on session change', () => {
  let stop: () => void;
  beforeEach(() => {
    stop = installWalletCacheGuard();
    global.fetch = jest.fn(
      async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response,
    ) as typeof fetch;
  });
  afterEach(() => stop());

  it('deletes the saved wallet on sign-out, even offline', async () => {
    await saveSession({ token: 'A'.repeat(43), expiresAt: later() });
    await saveWalletCache(await buildWalletCache(payload(), undefined, digest));
    (global.fetch as jest.Mock).mockRejectedValueOnce(new TypeError('Network request failed'));
    await signOut();
    expect(await readWalletCache()).toBeNull();
  });

  it('keeps it when a request answers 401, for offline use until the trip ends', async () => {
    await saveSession({ token: 'A'.repeat(43), expiresAt: later() });
    await saveWalletCache(await buildWalletCache(payload(), undefined, digest));
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: { code: 'SESSION_EXPIRED' } }),
    } as Response);
    await loadWallet({ digest });
    expect(cache.peek()).not.toBeNull();
    expect((await readWalletCache())?.cards).toHaveLength(1);
  });

  it('keeps it when the session expires', async () => {
    await saveSession({ token: 'A'.repeat(43), expiresAt: later() });
    await saveWalletCache(await buildWalletCache(payload(), undefined, digest));
    await clearSession('expired');
    expect((await readWalletCache())?.cards).toHaveLength(1);
  });

  it('deletes another session’s wallet when someone signs in', async () => {
    await saveWalletCache(await buildWalletCache(payload(), undefined, digest));
    await saveSession({ token: 'B'.repeat(43), expiresAt: later() });
    expect(await readWalletCache()).toBeNull();
  });
});

describe('trip end', () => {
  it('drops a card once its trip has ended (Vientiane calendar) and removes the empty file', async () => {
    const built = await buildWalletCache(payload(), undefined, digest);
    await saveWalletCache(built);
    const end = built.cards[0].endDate;
    // 23:59 in Vientiane on the last day: still shown.
    const lastDay = Date.parse(`${end}T16:59:00Z`);
    expect((await readWalletCache(lastDay))?.cards).toHaveLength(1);
    // 00:00 the next day in Vientiane: gone, and the file with it.
    expect(await readWalletCache(lastDay + 60_000)).toBeNull();
    expect(cache.peek()).toBeNull();
  });

  it('keeps ongoing trips and rewrites the file without ended ones', async () => {
    const built = await buildWalletCache(payload(), undefined, digest);
    const ended = {
      ...built.cards[0],
      caseId: 'old',
      endDate: vientianeToday(Date.now() - 3 * DAY),
    };
    await saveWalletCache({ ...built, cards: [built.cards[0], ended] });
    const read = await readWalletCache();
    expect(read?.cards.map((c) => c.caseId)).toEqual([built.cards[0].caseId]);
    expect(JSON.parse(cache.peek() ?? '{}').cards).toHaveLength(1);
  });
});
