import type { PoolClient } from 'pg';
import { decrypt, encrypt, sealKeyring, sealedVersion } from './domain.js';

/**
 * Sealing-key rotation (ADR-105, audit B1). Every column that holds a sealed value, with the
 * additional data (AAD) the application binds it to. A test fails when a sealed-looking column
 * is added to the schema without an entry here, so a rotation can never leave one behind.
 *
 * The rotation re-seals each value under the current key version without changing its
 * plaintext. It connects as the table owner (migration identity) and names the column it
 * rewrites in `etravel.reseal_column`; migration 090 lets exactly that UPDATE through the
 * immutable-record guards. Values are never printed.
 */
export type SealedColumn = {
  table: string;
  column: string;
  /** Primary key columns, in index order (keyset pagination). */
  key: string[];
  /** Extra columns the AAD needs, as `t.col` or a joined `alias.col AS name`. */
  extra?: string[];
  join?: string;
  aad: (row: Record<string, string>) => string;
};
const own = (r: Record<string, string>) => `${r.tenant_id}:${r.id}`;
export const sealedColumns: SealedColumn[] = [
  { table: 'cases', column: 'payload', key: ['id'], extra: ['t.tenant_id'], aad: own },
  { table: 'snapshots', column: 'payload', key: ['id'], extra: ['t.tenant_id'], aad: own },
  {
    table: 'profile_versions',
    column: 'payload',
    key: ['tenant_id', 'kind', 'owner_id', 'version'],
    aad: (r) => `${r.tenant_id}:${r.kind}:${r.owner_id}:${r.version}`,
  },
  {
    table: 'saved_people',
    column: 'payload',
    key: ['id'],
    extra: ['t.tenant_id', 't.version'],
    aad: (r) => `${r.tenant_id}:person:${r.id}:${r.version}`,
  },
  {
    table: 'verification_handles',
    column: 'token_cipher',
    key: ['id'],
    extra: ['t.tenant_id'],
    aad: own,
  },
  {
    table: 'insurer_endorsements',
    column: 'payload',
    key: ['id'],
    extra: ['t.tenant_id'],
    aad: own,
  },
  {
    table: 'support_requests',
    column: 'message_cipher',
    key: ['id'],
    extra: ['t.tenant_id'],
    aad: own,
  },
  {
    table: 'support_messages',
    column: 'body_cipher',
    key: ['id'],
    extra: ['t.tenant_id'],
    aad: own,
  },
  {
    table: 'hospital_notices',
    column: 'note_cipher',
    key: ['id'],
    extra: ['t.tenant_id'],
    aad: own,
  },
  { table: 'sos_case_log', column: 'note_cipher', key: ['id'], extra: ['t.tenant_id'], aad: own },
  {
    table: 'gop_events',
    column: 'note_cipher',
    key: ['id'],
    extra: ['t.gop_id'],
    aad: (r) => `${r.gop_id}:${r.id}`,
  },
  {
    table: 'claim_messages',
    column: 'body_cipher',
    key: ['id'],
    extra: ['t.claim_id'],
    aad: (r) => `claim:${r.claim_id}:${r.id}`,
  },
  {
    table: 'claim_medical',
    column: 'summary_cipher',
    key: ['claim_id'],
    aad: (r) => `claim:${r.claim_id}:medical`,
  },
  {
    table: 'otp_identities',
    column: 'destination_sealed',
    key: ['user_id'],
    aad: (r) => `otp-destination:${r.user_id}`,
  },
  {
    table: 'push_devices',
    column: 'token_sealed',
    key: ['id'],
    extra: ['t.user_id'],
    aad: (r) => `push-device:${r.user_id}`,
  },
  {
    table: 'setting_secrets',
    column: 'cipher',
    key: ['version_id', 'name'],
    extra: ['v.tenant_id AS tenant_id'],
    join: 'JOIN setting_versions v ON v.id=t.version_id',
    aad: (r) => `setting-secret:${r.tenant_id}:${r.name}`,
  },
  {
    table: 'traveller_signin_pending',
    column: 'sealed',
    key: ['token_hash'],
    aad: (r) => `traveller-pending:${r.token_hash}`,
  },
];
/** Columns whose names say "sealed" but hold no sealed value. */
export const notSealed = new Set(['outbox_events.payload', 'payment_attempts.qr_payload']);

export type VersionCount = { table: string; column: string; version: string; rows: number };
/** How many stored values each key version seals; `none` is the pre-version format. */
export async function sealReport(db: PoolClient): Promise<VersionCount[]> {
  const out: VersionCount[] = [];
  for (const c of sealedColumns) {
    const rows = (
      await db.query(
        `SELECT coalesce(substring(${c.column} from '^(v[0-9]{1,3}):'),'none') AS version,
                count(*)::int AS rows
           FROM ${c.table} WHERE ${c.column} IS NOT NULL GROUP BY 1 ORDER BY 1`,
      )
    ).rows as { version: string; rows: number }[];
    for (const r of rows) out.push({ table: c.table, column: c.column, ...r });
  }
  return out;
}

export type ColumnResult = {
  table: string;
  column: string;
  /** Values read (verify) or re-sealed (apply). */
  done: number;
  /** Values already at the current version (apply only). */
  current: number;
  /** Values that would not open with the configured keys and AAD: left as they are. */
  unreadable: number;
  /** Values that changed between read and write (apply only): the next run takes them. */
  changed: number;
};

/**
 * Verify (open every value) or apply (re-seal every value not at the current version) one
 * batch transaction at a time. The caller must hold an owner connection (assertRotationRole).
 */
export async function sealRotate(
  db: PoolClient,
  dataKey: string,
  mode: 'verify' | 'apply',
  batch = 500,
  only?: string,
): Promise<ColumnResult[]> {
  const current = sealKeyring().current;
  const results: ColumnResult[] = [];
  for (const c of sealedColumns) {
    if (only && only !== c.table && only !== `${c.table}.${c.column}`) continue;
    const result: ColumnResult = {
      table: c.table,
      column: c.column,
      done: 0,
      current: 0,
      unreadable: 0,
      changed: 0,
    };
    const keys = c.key.map((k) => `t.${k}`);
    const cols = [...keys, ...(c.extra ?? []), `t.${c.column} AS sealed_value`];
    let after: string[] | null = null;
    for (;;) {
      const params: unknown[] = [];
      let where = `t.${c.column} IS NOT NULL`;
      if (after) {
        params.push(...after);
        where += ` AND (${keys.join(',')}) > (${after.map((_, i) => `$${i + 1}`).join(',')})`;
      }
      params.push(batch);
      await db.query('BEGIN');
      try {
        await db.query("SELECT set_config('etravel.reseal_column',$1,true)", [c.column]);
        const rows = (
          await db.query(
            `SELECT ${cols.join(',')} FROM ${c.table} t ${c.join ?? ''}
              WHERE ${where} ORDER BY ${keys.join(',')} LIMIT $${params.length}`,
            params,
          )
        ).rows as Record<string, string>[];
        for (const row of rows) {
          const stored = row.sealed_value;
          if (mode === 'apply' && sealedVersion(stored) === current) {
            result.current++;
            continue;
          }
          const aad = c.aad(stringify(row));
          let plain: unknown;
          try {
            plain = decrypt(stored, aad, dataKey);
          } catch {
            result.unreadable++;
            continue;
          }
          if (mode === 'verify') {
            result.done++;
            continue;
          }
          const resealed = encrypt(plain, aad, dataKey);
          const match = c.key.map((k, i) => `${k}=$${i + 3}`).join(' AND ');
          const updated = await db.query(
            `UPDATE ${c.table} SET ${c.column}=$1 WHERE ${c.column}=$2 AND ${match}`,
            [resealed, stored, ...c.key.map((k) => row[k])],
          );
          if (updated.rowCount === 1) result.done++;
          else result.changed++;
        }
        await db.query('COMMIT');
        if (rows.length < batch) break;
        after = c.key.map((k) => rows[rows.length - 1][k]);
      } catch (error) {
        await db.query('ROLLBACK');
        throw new Error(`Re-seal of ${c.table}.${c.column} stopped: ${(error as Error).message}`);
      }
    }
    results.push(result);
  }
  return results;
}
function stringify(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)]));
}

/**
 * The rotation rewrites rows the application may not touch, so it runs only as the owner of
 * the tables, with no role switch: never as the runtime role or the application login.
 */
export async function assertRotationRole(db: PoolClient) {
  const r = (
    await db.query(
      `SELECT current_user=session_user AS same,
              (SELECT tableowner FROM pg_tables WHERE schemaname='public' AND tablename='cases')
                =current_user AS owner,
              current_user='etravel_runtime' AS runtime`,
    )
  ).rows[0];
  if (r.runtime || !r.same || !r.owner)
    throw new Error('Run the rotation as the table owner (migration identity), without SET ROLE.');
}
