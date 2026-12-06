import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Context } from '../shared/contracts.js';
import {
  borderOtherDays,
  borderSync,
  noteLooksLikeIdentity,
  type BorderAction,
  type BorderArrival,
  type BorderArrivals,
  type BorderSyncResult,
} from '../shared/border.js';
import { fail } from './auth.js';
import { vientianeDate } from './support.js';

// Border officer phone app (ADR-037, migration 031). Every query runs as the runtime role
// under the officer's RLS context: border_arrivals shows only the officer's authority tenant
// and checkpoints; border_events only traveller-trips on that list.

export { borderFlag } from '../shared/border.js';

export function assertBorder(ctx: Context) {
  if (ctx.role !== 'border') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

const addDays = (day: string, days: number) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Explicit column list: the projection's allow-list (no identity fields exist to leak). */
const arrivalColumns = `a.id,a.checkpoint_code,a.direction,to_char(a.expected_date,'YYYY-MM-DD') AS expected_date,
 a.group_key,a.group_label,a.group_size,a.masked_name,a.qr_ref,a.qr_hash,a.coverage_status,
 a.permit_status,a.version,a.revoked,a.traveller_key`;

type ArrivalRow = {
  id: string;
  checkpoint_code: string;
  direction: 'entry' | 'exit';
  expected_date: string;
  group_key: string | null;
  group_label: string | null;
  group_size: number | null;
  masked_name: string;
  qr_ref: string;
  qr_hash: string;
  coverage_status: string;
  permit_status: string;
  version: number;
  revoked: boolean;
  traveller_key: string;
};

async function confirmationsFor(db: PoolClient, keys: string[], codes: Set<string>) {
  const byKey = new Map<string, BorderArrival['confirmations']>();
  if (!keys.length) return byKey;
  const rows = (
    await db.query<{
      traveller_key: string;
      kind: 'entry' | 'exit';
      checkpoint_code: string;
      recorded_at: Date;
    }>(
      "SELECT traveller_key,kind,checkpoint_code,recorded_at FROM border_events WHERE traveller_key=ANY($1::uuid[]) AND kind IN ('entry','exit') ORDER BY recorded_at",
      [keys],
    )
  ).rows;
  for (const row of rows) {
    const list = byKey.get(row.traveller_key) ?? [];
    list.push({
      kind: row.kind,
      checkpointCode: row.checkpoint_code,
      here: codes.has(row.checkpoint_code),
      recordedAt: new Date(row.recorded_at).toISOString(),
    });
    byKey.set(row.traveller_key, list);
  }
  return byKey;
}

async function actorCodes(db: PoolClient) {
  return new Set(
    (
      await db.query<{ code: string }>("SELECT actor_jurisdiction_codes('checkpoint') AS code")
    ).rows.map((r) => r.code),
  );
}

const view = (row: ArrivalRow, confirmations: BorderArrival['confirmations']): BorderArrival => ({
  id: row.id,
  checkpointCode: row.checkpoint_code,
  direction: row.direction,
  expectedDate: row.expected_date,
  groupId: row.group_key,
  groupLabel: row.group_label,
  groupSize: row.group_size === null ? null : Number(row.group_size),
  maskedName: row.masked_name,
  qrRef: row.qr_ref,
  qrHash: row.qr_hash,
  coverageStatus: row.coverage_status,
  permitStatus: row.permit_status,
  version: Number(row.version),
  revoked: row.revoked,
  confirmations,
});

/** Today's and tomorrow's expected crossings (Asia/Vientiane dates) at the officer's checkpoints. */
export async function expectedArrivals(
  db: PoolClient,
  ctx: Context,
  now = new Date(),
): Promise<BorderArrivals> {
  assertBorder(ctx);
  const from = vientianeDate(now),
    to = addDays(from, 1);
  const checkpoints = (
    await db.query<{ code: string; label: string }>(
      "SELECT code,label FROM jurisdiction_assignments WHERE active AND scope='checkpoint' ORDER BY label",
    )
  ).rows;
  const rows = (
    await db.query<ArrivalRow>(
      `SELECT ${arrivalColumns} FROM border_arrivals a WHERE a.expected_date BETWEEN $1::date AND $2::date
       ORDER BY a.expected_date,a.direction,a.group_label NULLS FIRST,a.masked_name,a.id LIMIT 5000`,
      [from, to],
    )
  ).rows;
  const codes = await actorCodes(db);
  const confirmations = await confirmationsFor(
    db,
    [...new Set(rows.map((r) => r.traveller_key))],
    codes,
  );
  // Codes expected on another day at the same checkpoints (RLS keeps the officer's own
  // authority and checkpoints): only the date and direction, so a scan can say "arrives
  // 9 Dec" rather than "unknown". Revoked rows are left out: they read as unknown.
  const otherDays = (
    await db.query<{
      checkpoint_code: string;
      direction: 'entry' | 'exit';
      expected_date: string;
      qr_ref: string;
      qr_hash: string;
    }>(
      `SELECT a.checkpoint_code,a.direction,to_char(a.expected_date,'YYYY-MM-DD') AS expected_date,a.qr_ref,a.qr_hash
       FROM border_arrivals a WHERE NOT a.revoked AND a.expected_date BETWEEN $1::date AND $2::date
       AND a.expected_date NOT BETWEEN $3::date AND $4::date
       ORDER BY a.expected_date,a.qr_ref,a.id LIMIT 5000`,
      [addDays(from, -borderOtherDays.back), addDays(from, borderOtherDays.ahead), from, to],
    )
  ).rows.map((r) => ({
    checkpointCode: r.checkpoint_code,
    direction: r.direction,
    expectedDate: r.expected_date,
    qrRef: r.qr_ref,
    qrHash: r.qr_hash,
  }));
  return {
    checkpoints,
    window: { from, to },
    generatedAt: now.toISOString(),
    items: rows.map((r) => view(r, confirmations.get(r.traveller_key) ?? [])),
    otherDays,
    synthetic: true,
    noCoverage: true,
    noPermit: true,
  };
}

async function arrivalView(db: PoolClient, id: string) {
  const row = (
    await db.query<ArrivalRow>(`SELECT ${arrivalColumns} FROM border_arrivals a WHERE a.id=$1`, [
      id,
    ])
  ).rows[0];
  if (!row) return { row: null, arrival: null };
  const codes = await actorCodes(db);
  const confirmations = await confirmationsFor(db, [row.traveller_key], codes);
  return { row, arrival: view(row, confirmations.get(row.traveller_key) ?? []) };
}

/**
 * Applies one queued device action. Server wins: anything stale, revoked, off-list or
 * already confirmed elsewhere is answered with the server's current row and not recorded.
 */
export async function applyBorderAction(
  db: PoolClient,
  ctx: Context,
  action: BorderAction,
): Promise<BorderSyncResult> {
  const result = (
    outcome: BorderSyncResult['outcome'],
    arrival: BorderArrival | null,
    code?: BorderSyncResult['code'],
  ): BorderSyncResult => ({
    idempotencyKey: action.idempotencyKey,
    outcome,
    ...(code ? { code } : {}),
    arrival,
  });
  // Serialise one device key (retries can race) and one traveller-trip's confirmations.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,31))', [
    `${ctx.tenantId}:${action.idempotencyKey}`,
  ]);
  const prior = (
    await db.query<{ arrival_id: string; kind: string; officer_id: string }>(
      'SELECT arrival_id,kind,officer_id FROM border_events WHERE idempotency_key=$1',
      [action.idempotencyKey],
    )
  ).rows[0];
  const { row, arrival } = await arrivalView(db, action.arrivalId);
  if (prior)
    return prior.arrival_id === action.arrivalId &&
      prior.kind === action.kind &&
      prior.officer_id === ctx.userId
      ? result('DUPLICATE', arrival)
      : result('REJECTED', null, 'KEY_REUSED');
  if (!row) return result('REJECTED', null, 'NOT_ON_LIST');
  if (action.note && noteLooksLikeIdentity(action.note))
    return result('REJECTED', arrival, 'NOTE_IDENTITY');
  if (action.kind !== 'flag') {
    if (row.revoked) return result('CONFLICT', arrival, 'CASE_REVOKED');
    if (Number(row.version) !== action.arrivalVersion)
      return result('CONFLICT', arrival, 'CASE_CHANGED');
    if (row.direction !== action.kind) return result('REJECTED', arrival, 'WRONG_DIRECTION');
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,31))', [
      `${ctx.tenantId}:${row.traveller_key}:${action.kind}`,
    ]);
  }
  const inserted = await db.query(
    `INSERT INTO border_events(id,authority_tenant_id,officer_id,arrival_id,traveller_key,checkpoint_code,
      kind,reason,note,arrival_version,idempotency_key,recorded_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
    [
      randomUUID(),
      ctx.tenantId,
      ctx.userId,
      row.id,
      row.traveller_key,
      row.checkpoint_code,
      action.kind,
      action.reason ?? null,
      action.note ?? null,
      action.arrivalVersion,
      action.idempotencyKey,
      action.recordedAt,
    ],
  );
  const after = (await arrivalView(db, row.id)).arrival;
  if (!inserted.rowCount) return result('CONFLICT', after, 'ALREADY_CONFIRMED');
  return result('RECORDED', after);
}

export function parseBorderSync(body: unknown) {
  return borderSync.parse(body).actions;
}

/** Device clock sanity: an action dated far in the future is refused before it is stored. */
export function checkRecordedAt(actions: BorderAction[], now = Date.now()) {
  for (const a of actions)
    if (Date.parse(a.recordedAt) > now + 10 * 60_000)
      fail(400, 'VALIDATION_ERROR', 'An action is dated in the future. Check the phone clock.');
}
