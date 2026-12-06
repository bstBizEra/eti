import { z } from 'zod';

// Border officer phone app (ADR-037, migration 031). Synthetic data only.

export const borderFlag = 'portal.border';

export const borderIssueReasons = [
  'qr_unreadable',
  'not_on_list',
  'headcount_mismatch',
  'document_mismatch',
  'status_concern',
  'other',
] as const;
export type BorderIssueReason = (typeof borderIssueReasons)[number];

export type BorderDirection = 'entry' | 'exit';

/** One recorded entry or exit for a traveller-trip, as the officer's list sees it. */
export type BorderConfirmation = {
  kind: BorderDirection;
  checkpointCode: string;
  /** True when it was recorded at one of this officer's own checkpoints. */
  here: boolean;
  recordedAt: string;
};

/**
 * One expected crossing. The allow-list of fields is the whole contract: no full name,
 * document number, birth date, nationality, case reference or destination.
 */
export type BorderArrival = {
  id: string;
  checkpointCode: string;
  direction: BorderDirection;
  expectedDate: string;
  /** Opaque group id and label for group mode; null for an individual trip. */
  groupId: string | null;
  groupLabel: string | null;
  groupSize: number | null;
  maskedName: string;
  qrRef: string;
  /** SHA-256 (hex) of the traveller's QR token, matched offline on the device. */
  qrHash: string;
  /** Insurance and TeleTour permit are separate statuses (Separate Status Rule). */
  coverageStatus: string;
  permitStatus: string;
  version: number;
  revoked: boolean;
  confirmations: BorderConfirmation[];
};

/**
 * A code expected at the officer's checkpoint on another day (UX test finding 8): just
 * enough to answer "known, arrives 9 Dec" instead of "unknown code". No name, status or
 * group, and nothing can be confirmed from it.
 */
export type BorderOtherDay = Pick<
  BorderArrival,
  'checkpointCode' | 'direction' | 'expectedDate' | 'qrRef' | 'qrHash'
>;
/** How far the other-day index reaches: a week back and a month ahead. */
export const borderOtherDays = { back: 7, ahead: 30 } as const;

export type BorderArrivals = {
  checkpoints: { code: string; label: string }[];
  window: { from: string; to: string };
  generatedAt: string;
  items: BorderArrival[];
  otherDays: BorderOtherDay[];
  synthetic: true;
  noCoverage: true;
  noPermit: true;
};

export const borderActionLimit = 100;

export const borderAction = z
  .object({
    idempotencyKey: z.string().uuid(),
    arrivalId: z.string().uuid(),
    kind: z.enum(['entry', 'exit', 'flag']),
    reason: z.enum(borderIssueReasons).optional(),
    note: z.string().trim().min(1).max(280).optional(),
    arrivalVersion: z.number().int().min(1),
    recordedAt: z.string().datetime(),
  })
  .strict()
  .refine((a) => (a.kind === 'flag') === (a.reason !== undefined), {
    message: 'An issue needs a reason; entry and exit take none.',
    path: ['reason'],
  })
  .refine((a) => a.kind === 'flag' || a.note === undefined, {
    message: 'Only an issue takes a note.',
    path: ['note'],
  });
export type BorderAction = z.infer<typeof borderAction>;

export const borderSync = z
  .object({ actions: z.array(borderAction).min(1).max(borderActionLimit) })
  .strict();

export type BorderSyncOutcome = 'RECORDED' | 'DUPLICATE' | 'CONFLICT' | 'REJECTED';
export type BorderSyncCode =
  | 'NOT_ON_LIST'
  | 'CASE_REVOKED'
  | 'CASE_CHANGED'
  | 'ALREADY_CONFIRMED'
  | 'WRONG_DIRECTION'
  | 'KEY_REUSED'
  | 'NOTE_IDENTITY';

export type BorderSyncResult = {
  idempotencyKey: string;
  outcome: BorderSyncOutcome;
  code?: BorderSyncCode;
  /** The server's current view of the row (server wins); null when not visible. */
  arrival: BorderArrival | null;
};

/**
 * A note must not carry identity details. Reject runs of digits or document-number-like
 * tokens (two or more letters followed by six or more digits).
 */
export const noteLooksLikeIdentity = (note: string) =>
  /\d{6,}/.test(note.replace(/[\s-]/g, '')) || /\b[A-Za-z]{1,2}\d{6,}\b/.test(note);
