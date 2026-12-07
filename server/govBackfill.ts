import type { PoolClient } from 'pg';
import type { Application } from '../shared/contracts.js';
import { decrypt } from './domain.js';
import { destinationIds } from './references.js';

// Government dashboard counts (ADR-073, ADR-075). The four trip facts a confirmed individual
// bind copies beside itself, and the one-time backfill for binds made before migration 063
// (owner decision 7 December 2026: count policies bought before this release).

export type IndividualTripFacts = {
  startDate: string;
  endDate: string;
  people: number;
  provinceId: number;
  districtId: number;
};

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Trip dates, the number of people and the catalog destination ids of an individual
 * application; null for a typed destination, a stale catalog value or odd dates. No name,
 * birth date, document or amount leaves this function.
 */
export function individualTripFacts(
  p: Pick<Application, 'startDate' | 'endDate' | 'travellers' | 'destinationPlace'>,
): IndividualTripFacts | null {
  const place = destinationIds(p.destinationPlace);
  const people = Array.isArray(p.travellers) ? p.travellers.length : 0;
  if (!place || people < 1 || people > 1000) return null;
  if (!isoDate.test(String(p.startDate)) || !isoDate.test(String(p.endDate))) return null;
  if (p.endDate < p.startDate) return null;
  return {
    startDate: p.startDate,
    endDate: p.endDate,
    people,
    provinceId: place.provinceId,
    districtId: place.districtId,
  };
}

/** The runtime insert (RLS insert policy, migration 063); the backfill adds ON CONFLICT. */
export const insertIndividualTrip =
  'INSERT INTO individual_policy_trips(bind_id,case_id,tenant_id,start_date,end_date,people,province_id,district_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)';

export const tripArgs = (
  bindId: string,
  caseId: string,
  tenantId: string,
  f: IndividualTripFacts,
) => [bindId, caseId, tenantId, f.startDate, f.endDate, f.people, f.provinceId, f.districtId];

export type BackfillResult = {
  /** Confirmed individual binds that had no trip row. */
  candidates: number;
  /** Rows written. */
  added: number;
  /** Typed or out-of-catalog destination, or unusable dates: stay uncounted. */
  notCatalog: number;
  /** The bound version's sealed payload could not be read with this key. */
  unreadable: number;
  /** Trip start months of the rows added (YYYY-MM-01), oldest first, for the rollup. */
  months: string[];
};

/**
 * One-time backfill (ADR-075): for every confirmed individual bind without a trip row,
 * reads the bound insurance version's sealed payload and writes the trip facts. Runs as the
 * migration identity (it reads every tenant's cases); idempotent, so a second run adds
 * nothing. The caller owns the transaction (commit, or roll back for a dry run). Returns
 * counts only: never a case, bind or person id.
 */
export async function backfillIndividualTrips(
  client: PoolClient,
  key: string,
): Promise<BackfillResult> {
  const { rows } = await client.query<{
    bind_id: string;
    case_id: string;
    tenant_id: string;
    snapshot_id: string;
    payload: string;
  }>(
    `SELECT b.id AS bind_id, b.case_id, b.tenant_id, s.id AS snapshot_id, s.payload
       FROM bind_attempts b
       JOIN cases c ON c.id=b.case_id AND c.tenant_id=b.tenant_id AND c.kind='individual'
       JOIN quotes q ON q.id=b.quote_id AND q.tenant_id=b.tenant_id
       JOIN snapshots s ON s.id=q.snapshot_id AND s.tenant_id=b.tenant_id
      WHERE b.status='SIMULATED_CONFIRMED'
        AND NOT EXISTS(SELECT 1 FROM individual_policy_trips t WHERE t.bind_id=b.id)
      ORDER BY b.id`,
  );
  const result: BackfillResult = {
    candidates: rows.length,
    added: 0,
    notCatalog: 0,
    unreadable: 0,
    months: [],
  };
  const months = new Set<string>();
  for (const row of rows) {
    let app: Application;
    try {
      const sealed = decrypt<{ application?: Application } & Partial<Application>>(
        row.payload,
        `${row.tenant_id}:${row.snapshot_id}`,
        key,
      );
      app = (sealed.application ?? sealed) as Application;
    } catch {
      result.unreadable++;
      continue;
    }
    const facts = individualTripFacts(app);
    if (!facts) {
      result.notCatalog++;
      continue;
    }
    const inserted = await client.query(
      insertIndividualTrip + ' ON CONFLICT (bind_id) DO NOTHING',
      tripArgs(row.bind_id, row.case_id, row.tenant_id, facts),
    );
    if (!inserted.rowCount) continue;
    result.added++;
    months.add(facts.startDate.slice(0, 7) + '-01');
  }
  result.months = [...months].sort();
  return result;
}
