import { createHash, randomUUID } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  uploadMaxBytes,
  uploadMediaTypes,
  uploadPurposes,
  type Context,
  type UploadItem,
  type UploadMediaType,
} from '../shared/contracts.js';
import { fail } from './auth.js';
import { newStorageKey, type ObjectStorage } from './storage.js';

// Upload storage boundary (ADR-023, migration 017). The request body is the raw file; its
// declared Content-Type must be on the allow-list and must match the file's signature. The
// size cap is enforced while streaming, the SHA-256 is computed on the way to storage, and
// the bytes are stored under a random key before the row is written. A new upload is
// PENDING until a scanner marks it CLEAN; nothing downloads before that.

export const uploadFlag = 'platform.uploads';

export const uploadQuery = z
  .object({
    purpose: z.enum(uploadPurposes),
    caseId: z.string().uuid().optional(),
  })
  .strict();

/** The declared media type, without parameters, if it is on the allow-list. */
export function declaredMediaType(header: unknown): UploadMediaType | null {
  if (typeof header !== 'string') return null;
  const type = header.split(';')[0].trim().toLowerCase();
  return (uploadMediaTypes as readonly string[]).includes(type) ? (type as UploadMediaType) : null;
}

const signatures: Record<UploadMediaType, Buffer> = {
  'application/pdf': Buffer.from('%PDF-', 'latin1'),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
};
export const signatureBytes = Math.max(...Object.values(signatures).map((s) => s.length));

/** True when the leading bytes are the signature of the declared type. */
export function matchesSignature(type: UploadMediaType, head: Buffer) {
  const signature = signatures[type];
  return head.length >= signature.length && head.subarray(0, signature.length).equals(signature);
}

export class UploadRejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export const tooLarge = () =>
  new UploadRejected(413, 'UPLOAD_TOO_LARGE', 'The file exceeds the 10 MiB limit.');
const wrongType = () =>
  new UploadRejected(415, 'UPLOAD_TYPE_MISMATCH', 'The file content does not match its type.');

/**
 * Passes bytes through while counting them against the cap, hashing them and checking the
 * declared type's signature before the first byte goes on. It errors instead of passing on
 * anything over the cap or of the wrong type.
 */
export class UploadInspector extends Transform {
  bytes = 0;
  private head: Buffer[] = [];
  private headBytes = 0;
  private checked = false;
  private readonly digest = createHash('sha256');
  constructor(
    private readonly type: UploadMediaType,
    private readonly limit = uploadMaxBytes,
  ) {
    super();
  }
  get sha256() {
    return this.digest.copy().digest('hex');
  }
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    this.bytes += chunk.length;
    if (this.bytes > this.limit) return done(tooLarge());
    this.digest.update(chunk);
    if (this.checked) return done(null, chunk);
    this.head.push(chunk);
    this.headBytes += chunk.length;
    if (this.headBytes < signatureBytes) return done();
    return this.release(done);
  }
  _flush(done: TransformCallback) {
    if (this.checked) return done();
    if (this.headBytes === 0)
      return done(new UploadRejected(400, 'UPLOAD_EMPTY', 'Send a file with content.'));
    return this.release(done);
  }
  private release(done: TransformCallback) {
    const head = Buffer.concat(this.head);
    if (!matchesSignature(this.type, head)) return done(wrongType());
    this.checked = true;
    this.head = [];
    return done(null, head);
  }
}

/**
 * Streams the request body through the inspector into storage. On a rejection the request
 * is unpiped and drained rather than destroyed, so the error response still reaches the
 * client; the server's request timeout bounds a client that never stops sending.
 */
export async function receive(req: Request, type: UploadMediaType, storage: ObjectStorage) {
  const inspector = new UploadInspector(type);
  const key = newStorageKey();
  const onClose = () => {
    if (!req.complete)
      inspector.destroy(new UploadRejected(400, 'UPLOAD_ABORTED', 'The upload was interrupted.'));
  };
  // A rejection can happen before storage starts reading, so it is captured here rather
  // than left as an unhandled stream error.
  let rejected: unknown;
  inspector.on('error', (error) => (rejected ??= error));
  req.once('close', onClose);
  req.once('error', (error) => inspector.destroy(error));
  req.pipe(inspector);
  try {
    await storage.put(key, inspector);
    if (rejected) {
      await storage.delete(key);
      throw rejected;
    }
  } catch (error) {
    // Stop storing, keep the socket for the error response, and discard the rest.
    req.unpipe(inspector);
    req.resume();
    throw rejected ?? error;
  } finally {
    req.off('close', onClose);
  }
  return { key, byteSize: inspector.bytes, sha256: inspector.sha256 };
}

const view = (row: Record<string, unknown>, ctx: Pick<Context, 'userId'>): UploadItem => ({
  id: String(row.id),
  purpose: row.purpose as UploadItem['purpose'],
  mediaType: row.media_type as UploadMediaType,
  byteSize: Number(row.byte_size),
  sha256: String(row.sha256),
  scanStatus: row.scan_status as UploadItem['scanStatus'],
  caseId: row.case_id ? String(row.case_id) : null,
  uploadedByMe: row.uploaded_by === ctx.userId,
  createdAt: new Date(row.created_at as string).toISOString(),
});

const audit = (db: PoolClient, ctx: Context, row: Record<string, unknown>, action: string) =>
  row.case_id
    ? db.query(
        'INSERT INTO audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action) VALUES($1,$2,$3,NULL,$4,$5)',
        [randomUUID(), ctx.tenantId, row.case_id, ctx.userId, action],
      )
    : undefined;

/** The case must be visible to the actor (case RLS) before any byte is stored. */
export async function assertCaseVisible(db: PoolClient, caseId: string) {
  if (!(await db.query('SELECT 1 FROM cases WHERE id=$1', [caseId])).rowCount)
    fail(404, 'NOT_FOUND', 'Application was not found.');
}

export async function recordUpload(
  db: PoolClient,
  ctx: Context,
  input: {
    purpose: UploadItem['purpose'];
    caseId?: string;
    mediaType: UploadMediaType;
    key: string;
    byteSize: number;
    sha256: string;
  },
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO uploads(id,tenant_id,case_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      id,
      ctx.tenantId,
      input.caseId ?? null,
      ctx.userId,
      input.purpose,
      input.mediaType,
      input.byteSize,
      input.sha256,
      input.key,
    ],
  );
  const row = await findUpload(db, id);
  await audit(db, ctx, row, 'upload.created');
  return view(row, ctx);
}

/** A row RLS lets the actor see and that is not soft-deleted, or 404. */
export async function findUpload(db: PoolClient, id: string) {
  z.string().uuid().parse(id);
  const row = (await db.query('SELECT * FROM uploads WHERE id=$1 AND deleted_at IS NULL', [id]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'File was not found.');
  return row as Record<string, unknown>;
}

export async function uploadMetadata(db: PoolClient, ctx: Context, id: string) {
  return view(await findUpload(db, id), ctx);
}

/** The row for a download: only CLEAN files leave storage. */
export async function downloadable(db: PoolClient, id: string) {
  const row = await findUpload(db, id);
  if (row.scan_status === 'PENDING')
    fail(409, 'UPLOAD_SCAN_PENDING', 'The file is still being checked. Try again later.');
  if (row.scan_status !== 'CLEAN')
    fail(409, 'UPLOAD_REJECTED', 'The file did not pass the safety check and cannot be opened.');
  return {
    key: String(row.storage_key),
    mediaType: row.media_type as UploadMediaType,
    sha256: String(row.sha256),
    byteSize: Number(row.byte_size),
    purpose: String(row.purpose),
  };
}

/** Soft delete by the uploader. Others (including case colleagues) get 404. */
export async function deleteUpload(db: PoolClient, ctx: Context, id: string) {
  const row = await findUpload(db, id);
  const result = await db.query(
    'UPDATE uploads SET deleted_at=now() WHERE id=$1 AND uploaded_by=$2 AND deleted_at IS NULL',
    [id, ctx.userId],
  );
  if (!result.rowCount) fail(404, 'NOT_FOUND', 'File was not found.');
  await audit(db, ctx, row, 'upload.deleted');
  return { id, deleted: true };
}

const extensions: Record<UploadMediaType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
/** A generic download name: never the uploaded name, a person or a document number. */
export function downloadName(id: string, type: UploadMediaType) {
  return `etravel-file-${id.slice(0, 8)}.${extensions[type]}`;
}
