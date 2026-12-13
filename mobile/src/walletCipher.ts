// Encryption at rest for the offline wallet file (S9, 13 Dec 2026 retest). The wallet keeps
// names and QR verification tokens on the phone so they still show offline; the file is now
// AES-256-GCM ciphertext under a random key that lives only in expo-secure-store (iOS
// Keychain this-device-only, Android Keystore-backed storage, excluded from backups), never
// in the file system. Deleting the key makes any copy of the file unreadable.
//
// - The key is made on the first save (32 random bytes) and deleted with the wallet on every
//   sign-in and sign-out, so a new account starts with a new key.
// - Session expiry keeps both the key and the file: the agreed offline behaviour (10 Dec 2026)
//   still holds, and each card drops once its trip has ended (walletCache.ts).
// - A plaintext file written by an earlier build is read once and rewritten encrypted.
// - A file that cannot be decrypted (key gone, file damaged) is deleted and reads as absent.
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  getRandomBytesAsync,
} from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

/** Where the cache text is kept (the file, or memory in tests). */
export interface TextStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  clear(): Promise<void>;
}

/** Holds the wallet key (base64). */
export interface KeyStore {
  get(): Promise<string | null>;
  set(keyBase64: string): Promise<void>;
  clear(): Promise<void>;
}

/** AES-256-GCM over bytes; `seal` returns IV + ciphertext + tag as base64. */
export interface Aes {
  seal(plain: Uint8Array, keyBase64: string): Promise<string>;
  open(sealedBase64: string, keyBase64: string): Promise<Uint8Array>;
  newKey(): Promise<string>;
}

// --- UTF-8 (Lao names are multi-byte; no reliance on TextDecoder in Hermes) ----------------

export function utf8Encode(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000)
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
  }
  return Uint8Array.from(out);
}

export function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    const need = b < 0x80 ? 0 : b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : -1;
    if (need < 0 || i + need > bytes.length - 1) throw new Error('Bad UTF-8');
    let code = need === 0 ? b : b & (0x3f >> need);
    for (let k = 1; k <= need; k++) {
      const next = bytes[i + k];
      if ((next & 0xc0) !== 0x80) throw new Error('Bad UTF-8');
      code = (code << 6) | (next & 63);
    }
    out += String.fromCodePoint(code);
    i += need + 1;
  }
  return out;
}

// --- Native implementations ---------------------------------------------------------------

const keyName = 'etravel.walletKey.v1';
const keyOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const secureKeyStore: KeyStore = {
  get: () => SecureStore.getItemAsync(keyName, keyOptions),
  set: (keyBase64) => SecureStore.setItemAsync(keyName, keyBase64, keyOptions),
  clear: () => SecureStore.deleteItemAsync(keyName, keyOptions),
};

const toBase64 = (bytes: Uint8Array) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

export const nativeAes: Aes = {
  seal: async (plain, keyBase64) => {
    const key = await AESEncryptionKey.import(keyBase64, 'base64');
    const sealed = await aesEncryptAsync(plain, key);
    return sealed.combined('base64');
  },
  open: async (sealedBase64, keyBase64) => {
    const key = await AESEncryptionKey.import(keyBase64, 'base64');
    return aesDecryptAsync(AESSealedData.fromCombined(sealedBase64), key);
  },
  newKey: async () => toBase64(await getRandomBytesAsync(32)),
};

// --- The encrypted store ------------------------------------------------------------------

/** The file format: version 2 is the sealed wallet; version 1 was the plaintext JSON. */
type Sealed = { v: 2; alg: 'A256GCM'; data: string };
const isSealed = (value: unknown): value is Sealed =>
  !!value &&
  (value as Sealed).v === 2 &&
  (value as Sealed).alg === 'A256GCM' &&
  typeof (value as Sealed).data === 'string';
const isLegacyPlaintext = (value: unknown) =>
  !!value &&
  (value as { v?: unknown }).v === 1 &&
  Array.isArray((value as { cards?: unknown }).cards);

/**
 * Wraps the raw file store: `write` seals the wallet JSON, `read` opens it (migrating an
 * older plaintext file), `clear` deletes the file and the key.
 */
export function encryptedStore(
  file: TextStore,
  keys: KeyStore = secureKeyStore,
  aes: Aes = nativeAes,
): TextStore {
  const keyForWrite = async () => {
    const existing = await keys.get();
    if (existing) return existing;
    const created = await aes.newKey();
    await keys.set(created);
    return created;
  };
  const seal = async (text: string) => {
    const sealed: Sealed = {
      v: 2,
      alg: 'A256GCM',
      data: await aes.seal(utf8Encode(text), await keyForWrite()),
    };
    await file.write(JSON.stringify(sealed));
  };
  const discard = async () => {
    await file.clear();
    await keys.clear();
  };
  return {
    read: async () => {
      const raw = await file.read();
      if (!raw) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        await discard();
        return null;
      }
      if (isLegacyPlaintext(parsed)) {
        // Written by an earlier build: encrypt it now, and hand back the text as it was.
        await seal(raw);
        return raw;
      }
      if (!isSealed(parsed)) {
        await discard();
        return null;
      }
      const key = await keys.get();
      if (!key) {
        await discard();
        return null;
      }
      try {
        return utf8Decode(await aes.open(parsed.data, key));
      } catch {
        await discard();
        return null;
      }
    },
    write: seal,
    clear: discard,
  };
}
