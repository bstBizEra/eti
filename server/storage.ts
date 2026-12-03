import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  type CipherGCM,
} from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { once } from 'node:events';
import type { Readable } from 'node:stream';

/**
 * Provider-neutral object storage (ADR-023). Objects are addressed only by a server-chosen
 * random key; there is deliberately no listing, so a caller can reach an object only through
 * a database row that RLS has already let it see.
 */
export interface ObjectStorage {
  /** Stores the stream under `key`. A failed or aborted write leaves nothing behind. */
  put(key: string, body: Readable): Promise<void>;
  /** The whole object (bounded by the upload cap), after any integrity check. */
  get(key: string): Promise<Buffer>;
  /** Removes the object; removing a missing object is not an error. */
  delete(key: string): Promise<void>;
}

const keyPattern = /^[0-9a-f]{64}$/;
/** 32 random bytes in hex. Never derived from a file name, user or case. */
export function newStorageKey() {
  return randomBytes(32).toString('hex');
}
export function assertStorageKey(key: string) {
  if (!keyPattern.test(key)) throw new Error('Invalid storage key.');
  return key;
}

const magic = Buffer.from('ETU1');
const ivBytes = 12,
  tagBytes = 16;

/**
 * Local development and test adapter: one file per object under a gitignored directory
 * (default `.local/objects`). Each object is sealed with AES-256-GCM using a key derived by
 * HKDF from DATA_ENCRYPTION_KEY, with the storage key as associated data, so a copied or
 * swapped file fails to open. Layout: "ETU1" | IV (12) | ciphertext | tag (16).
 * Reads decrypt the whole object and verify the tag before returning any byte.
 *
 * Losing DATA_ENCRYPTION_KEY makes these objects unrecoverable, like the case payloads.
 * The key is never logged. Production storage is a private S3-compatible service in Laos
 * with its own server-side encryption, versioning and malware scanning: see S3Storage.
 */
export class LocalObjectStorage implements ObjectStorage {
  private readonly root: string;
  private readonly key: Buffer;
  constructor(root: string, dataKeyBase64: string) {
    this.root = resolve(root);
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(dataKeyBase64, 'base64'),
        Buffer.alloc(0),
        'etravel-upload-local-v1',
        32,
      ),
    );
  }
  private path(key: string) {
    assertStorageKey(key);
    // The key is fixed-width hex, so the path cannot leave the root.
    return join(this.root, key.slice(0, 2), key);
  }
  async put(key: string, body: Readable) {
    const target = this.path(key);
    await mkdir(join(this.root, key.slice(0, 2)), { recursive: true, mode: 0o700 });
    const temporary = `${target}.${randomBytes(6).toString('hex')}.partial`;
    const iv = randomBytes(ivBytes);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv) as CipherGCM;
    cipher.setAAD(Buffer.from(key));
    const file = createWriteStream(temporary, { flags: 'wx', mode: 0o600 });
    // Wait for the file to exist before reading the source: otherwise a source that fails
    // first lets the cleanup below run before the stream creates the file, leaving it behind.
    await once(file, 'open');
    const write = async (chunk: Buffer) => {
      if (chunk.length && !file.write(chunk)) await once(file, 'drain');
    };
    try {
      await write(Buffer.concat([magic, iv]));
      for await (const chunk of body) await write(cipher.update(chunk as Buffer));
      await write(cipher.final());
      await write(cipher.getAuthTag());
      file.end();
      await finished(file);
      await rename(temporary, target);
    } catch (error) {
      // Writes still in flight fail once the stream is destroyed; the original error wins.
      file.on('error', () => {});
      file.destroy();
      if (!file.closed) await new Promise((resolve) => file.once('close', resolve));
      await rm(temporary, { force: true });
      throw error;
    }
  }
  async get(key: string) {
    const data = await readFile(this.path(key));
    if (data.length < magic.length + ivBytes + tagBytes || !data.subarray(0, 4).equals(magic))
      throw new Error('Stored object is not readable.');
    const iv = data.subarray(4, 4 + ivBytes);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(data.subarray(data.length - tagBytes));
    return Buffer.concat([
      decipher.update(data.subarray(4 + ivBytes, data.length - tagBytes)),
      decipher.final(),
    ]);
  }
  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
}

/**
 * TODO(ADR-023, PENDING provider): private S3-compatible object storage in Laos. Not
 * implemented and never constructed: no provider, region, credentials, bucket policy,
 * versioning, retention (ADR-008) or malware scanner is contracted. When one is, implement
 * ObjectStorage with the provider's S3 API (bucket private, server-side encryption with a
 * managed key, versioning on, no public ACLs, no listing permission for the API identity),
 * stream `get` instead of buffering, and add contract tests against a local S3 emulator.
 */
export class S3Storage implements ObjectStorage {
  constructor() {
    throw new Error('S3-compatible storage is not configured (ADR-023 PENDING).');
  }
  put(): Promise<void> {
    throw new Error('Not implemented.');
  }
  get(): Promise<Buffer> {
    throw new Error('Not implemented.');
  }
  delete(): Promise<void> {
    throw new Error('Not implemented.');
  }
}
