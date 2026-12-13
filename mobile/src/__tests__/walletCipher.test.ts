import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { vientianeToday } from '../dates';
import {
  buildWalletCache,
  clearWalletCache,
  memoryCacheStore,
  readWalletCache,
  saveWalletCache,
  setCacheStore,
  type WalletCache,
} from '../walletCache';
import {
  encryptedStore,
  utf8Decode,
  utf8Encode,
  type Aes,
  type KeyStore,
} from '../walletCipher';
import type { WalletPayload } from '../api';

// S9 (13 Dec 2026 retest): the offline wallet is AES-256-GCM ciphertext under a key kept
// only in secure storage. Node's AES-GCM stands in for expo-crypto; the layout matches it
// (12-byte IV, ciphertext, 16-byte tag, base64). Synthetic values only.
const nodeAes: Aes = {
  seal: async (plain, keyBase64) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyBase64, 'base64'), iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
  },
  open: async (sealedBase64, keyBase64) => {
    const all = Buffer.from(sealedBase64, 'base64');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyBase64, 'base64'),
      all.subarray(0, 12),
    );
    decipher.setAuthTag(all.subarray(all.length - 16));
    return new Uint8Array(
      Buffer.concat([decipher.update(all.subarray(12, all.length - 16)), decipher.final()]),
    );
  },
  newKey: async () => randomBytes(32).toString('base64'),
};

const memoryKeys = (): KeyStore & { peek(): string | null } => {
  let key: string | null = null;
  return {
    get: async () => key,
    set: async (value) => {
      key = value;
    },
    clear: async () => {
      key = null;
    },
    peek: () => key,
  };
};

const DAY = 86_400_000;
const token = 'Q'.repeat(43);
const name = 'Synthetic Traveller ສົມໃຈ';
const payload = {
  generatedAt: '2026-12-13T07:00:00Z',
  cards: [
    {
      caseId: 'case-1',
      reference: 'ETI-0042',
      kind: 'individual',
      destination: 'Vientiane',
      startDate: vientianeToday(Date.now() - DAY),
      endDate: vientianeToday(Date.now() + 3 * DAY),
      travellers: [{ name, verificationToken: token }],
      packageName: 'Silver',
      insurerName: 'Placeholder insurer A',
      paymentStatus: 'SIMULATED_SUCCEEDED',
      insurerStatus: null,
      ePolicyStatus: 'NOT_ISSUED',
      insurerHotline: null,
      synthetic: true,
    },
  ],
} as unknown as WalletPayload;
const digest = async () => 'cd'.repeat(32);

let file: ReturnType<typeof memoryCacheStore>;
let keys: ReturnType<typeof memoryKeys>;
beforeEach(() => {
  file = memoryCacheStore();
  keys = memoryKeys();
  setCacheStore(encryptedStore(file, keys, nodeAes));
});

const decodedData = () => {
  const raw = JSON.parse(file.peek()!) as { v: number; alg: string; data: string };
  return { raw, bytes: Buffer.from(raw.data, 'base64') };
};

describe('UTF-8 helpers', () => {
  it('round-trips English, Lao and astral characters like Node does', () => {
    for (const text of ['abc', name, 'ການເດີນທາງ', '🧳 trip', '']) {
      expect(Buffer.from(utf8Encode(text)).equals(Buffer.from(text, 'utf8'))).toBe(true);
      expect(utf8Decode(utf8Encode(text))).toBe(text);
    }
    expect(() => utf8Decode(Uint8Array.from([0xe0, 0x80]))).toThrow();
  });
});

describe('encrypted wallet file', () => {
  it('writes ciphertext under a new secure-store key and reads it back', async () => {
    const cache = await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest);
    await saveWalletCache(cache);
    expect(keys.peek()).toHaveLength(44);
    const { raw, bytes } = decodedData();
    expect(raw.v).toBe(2);
    expect(raw.alg).toBe('A256GCM');
    // Decoded first (base64 can contain any short word by chance): no plaintext inside.
    expect(bytes.includes(Buffer.from(token))).toBe(false);
    expect(bytes.includes(Buffer.from('Synthetic Traveller'))).toBe(false);
    expect(bytes.includes(Buffer.from('ETI-0042'))).toBe(false);
    expect(file.peek()).not.toContain('"cards"');
    const read = await readWalletCache();
    expect(read?.cards[0].travellers[0]).toEqual(
      expect.objectContaining({ name, token }),
    );
  });

  it('uses a fresh IV on every save', async () => {
    const cache = await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest);
    await saveWalletCache(cache);
    const first = decodedData().raw.data;
    await saveWalletCache(cache);
    expect(decodedData().raw.data).not.toBe(first);
  });

  it('migrates a plaintext file from an earlier build on first read', async () => {
    const cache: WalletCache = await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest);
    await file.write(JSON.stringify(cache));
    expect(keys.peek()).toBeNull();
    const read = await readWalletCache();
    expect(read?.cards).toHaveLength(1);
    expect(read?.cards[0].reference).toBe('ETI-0042');
    const { raw, bytes } = decodedData();
    expect(raw.v).toBe(2);
    expect(bytes.includes(Buffer.from(token))).toBe(false);
    expect(keys.peek()).not.toBeNull();
    // And it still reads after the migration.
    expect((await readWalletCache())?.cards[0].travellers[0].token).toBe(token);
  });

  it('deletes the file when the key is gone or the ciphertext was changed', async () => {
    const cache = await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest);
    await saveWalletCache(cache);
    await keys.clear();
    expect(await readWalletCache()).toBeNull();
    expect(file.peek()).toBeNull();

    await saveWalletCache(cache);
    const { raw, bytes } = decodedData();
    bytes[20] ^= 1;
    await file.write(JSON.stringify({ ...raw, data: bytes.toString('base64') }));
    expect(await readWalletCache()).toBeNull();
    expect(file.peek()).toBeNull();
    expect(keys.peek()).toBeNull();
  });

  it('clearing (sign-in, sign-out) deletes the file and the key', async () => {
    await saveWalletCache(await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest));
    await clearWalletCache();
    expect(file.peek()).toBeNull();
    expect(keys.peek()).toBeNull();
    // A new save makes a new key.
    await saveWalletCache(await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest));
    expect(keys.peek()).not.toBeNull();
  });

  it('still drops a trip once it has ended (Vientiane date), as before encryption', async () => {
    const cache = await buildWalletCache(payload, '2026-12-13T07:00:00Z', digest);
    await saveWalletCache(cache);
    expect(await readWalletCache(Date.now() + 10 * DAY)).toBeNull();
    expect(file.peek()).toBeNull();
  });
});
