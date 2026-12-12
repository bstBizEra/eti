import type { PoolClient } from 'pg';
import type { Context } from '../shared/contracts.js';
import {
  areaMetrics,
  discloseList,
  discloseOne,
  discloseSplit,
  discloseSplitTable,
  govDashboardQuery,
  isGovRole,
  type AreaMetric,
  type GovArea,
  type GovBreakdownRow,
  type GovCount,
  type GovDashboard,
  type GovDataSource,
  type GovMetric,
  type GovName,
} from '../shared/govDashboard.js';
import { fail } from './auth.js';
import { borders, places } from './references.js';
import { placeEn } from '../shared/placeNames.js';
import { checkpointLabel } from '../shared/checkpointNames.js';

// Government oversight dashboard (ADR-058, migration 053). Every query runs as the runtime
// role under the officer's RLS context: gov_stat_cells returns only cells inside the
// jurisdiction the officer holds. This module then sums cells and applies the small-cell
// rule before anything leaves the server. No per-person table is read.

export { govDashboardFlag } from '../shared/govDashboard.js';

export function assertGov(ctx: Context) {
  if (!isGovRole(ctx.role)) fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

const lao: GovName = { en: 'Lao PDR', lo: 'ສປປ ລາວ' };
const provinceById = new Map(places.provinces.map((p) => [String(p.pid), p]));
const districtById = new Map(places.districts.map((d) => [String(d.did), d]));
const checkpointById = new Map(borders.checkpoints.map((c) => [String(c.id), c]));
const nameOf = (row: { name_en: string; name_lo: string } | undefined, code: string): GovName =>
  row ? { en: row.name_en, lo: row.name_lo } : { en: `Area ${code}`, lo: `ເຂດ ${code}` };

/** English: official romanisation with the common name beside it (ADR-074); Lao unchanged. */
const placeName = (
  level: 'province' | 'district',
  row: { name_en: string; name_lo: string } | undefined,
  code: string,
): GovName => {
  const name = nameOf(row, code);
  return row ? { ...name, en: placeEn(level, code, name.en) } : name;
};

const national = (): GovArea => ({
  level: 'national',
  provinceId: null,
  districtId: null,
  name: lao,
});
const provinceArea = (id: string): GovArea => ({
  level: 'province',
  provinceId: id,
  districtId: null,
  name: placeName('province', provinceById.get(id), id),
});
const districtArea = (id: string): GovArea => {
  const d = districtById.get(id);
  return {
    level: 'district',
    provinceId: d ? String(d.pid) : null,
    districtId: id,
    name: placeName('district', d, id),
  };
};

type Cell = {
  period: string;
  metric: GovMetric;
  province_id: number;
  district_id: number | null;
  checkpoint_code: string | null;
  value: number;
  refreshed_at: Date;
};

export async function govDashboard(
  db: PoolClient,
  ctx: Context,
  rawQuery: unknown,
): Promise<GovDashboard> {
  assertGov(ctx);
  const parsed = govDashboardQuery.safeParse(rawQuery ?? {});
  if (!parsed.success) fail(400, 'VALIDATION_FAILED', 'Check the period and area.');
  const query = parsed.success ? parsed.data : {};

  // The officer's own active jurisdictions in the selected tenant.
  const held = (
    await db.query<{ scope: string; code: string }>(
      `SELECT scope,code FROM jurisdiction_assignments
        WHERE active AND user_id=$1 AND tenant_id=$2 ORDER BY scope,code`,
      [ctx.userId, ctx.tenantId],
    )
  ).rows;
  const isNational = held.some((j) => j.scope === 'national');
  const heldProvinces = new Set(held.filter((j) => j.scope === 'province').map((j) => j.code));
  const heldDistricts = new Set(held.filter((j) => j.scope === 'district').map((j) => j.code));
  const canProvince = (id: string) => isNational || heldProvinces.has(id);
  const canDistrict = (id: string) => {
    const d = districtById.get(id);
    return isNational || heldDistricts.has(id) || (!!d && heldProvinces.has(String(d.pid)));
  };
  const homes: GovArea[] = isNational
    ? [national()]
    : [
        ...[...heldProvinces].map(provinceArea),
        ...[...heldDistricts]
          .filter((d) => !canProvince(districtArea(d).provinceId ?? ''))
          .map(districtArea),
      ];
  if (!homes.length)
    fail(403, 'NO_JURISDICTION', 'Your account has no assigned area yet. Ask an administrator.');

  // Area: an explicit request must sit inside the jurisdiction; otherwise the first home.
  let area: GovArea;
  if (query.district) {
    if (!districtById.has(query.district) || !canDistrict(query.district))
      fail(403, 'OUTSIDE_JURISDICTION', 'This area is outside your assigned jurisdiction.');
    area = districtArea(query.district);
  } else if (query.province) {
    if (!provinceById.has(query.province) || !canProvince(query.province))
      fail(403, 'OUTSIDE_JURISDICTION', 'This area is outside your assigned jurisdiction.');
    area = provinceArea(query.province);
  } else area = homes[0];
  const trail: GovArea[] = [];
  if (isNational) trail.push(national());
  if (area.level !== 'national' && area.provinceId && canProvince(area.provinceId))
    trail.push(provinceArea(area.provinceId));
  if (area.level === 'district') trail.push(area);
  if (!trail.length) trail.push(area);

  const policy = (
    await db.query<{ min_cell: number; months_shown: number; data_source: GovDataSource }>(
      'SELECT min_cell,months_shown,data_source FROM gov_dashboard_policy',
    )
  ).rows[0] ?? { min_cell: 5, months_shown: 6, data_source: 'synthetic_seed' };
  const min = policy.min_cell;
  const source = policy.data_source;

  // Area filter in SQL on top of RLS (RLS already removes everything outside jurisdiction).
  // Only the cells of the approved source (ADR-070); $1 is always the source.
  const filter =
    area.level === 'district'
      ? { sql: 'source=$1 AND district_id=$2::int', args: [source, Number(area.districtId)] }
      : area.level === 'province'
        ? { sql: 'source=$1 AND province_id=$2::int', args: [source, Number(area.provinceId)] }
        : { sql: 'source=$1', args: [source] as (string | number)[] };
  const periods = (
    await db.query<{ p: string }>(
      `SELECT DISTINCT to_char(period,'YYYY-MM') AS p FROM gov_stat_cells WHERE ${filter.sql}
        ORDER BY p DESC LIMIT 24`,
      filter.args,
    )
  ).rows.map((r) => r.p);
  const period =
    query.period && periods.includes(query.period) ? query.period : (periods[0] ?? null);
  const empty = (): Record<GovMetric, GovCount> => ({
    insured_travellers: discloseOne(0, min),
    individual_travellers: discloseOne(0, min),
    group_travellers: discloseOne(0, min),
    traveller_nights: discloseOne(0, min),
    group_tours_approved: discloseOne(0, min),
    hospital_visits: discloseOne(0, min),
    sos_cases: discloseOne(0, min),
    border_crossings: discloseOne(0, min),
  });
  const base = {
    role: ctx.role as GovDashboard['role'],
    homes,
    area,
    trail,
    periods,
    period,
    minCell: min,
    source,
    refreshedAt: null as string | null,
    synthetic: true as const,
    aggregatesOnly: true as const,
  };
  if (!period) return { ...base, totals: empty(), breakdown: [], checkpoints: [], trend: [] };

  const trendPeriods = periods.slice(0, policy.months_shown).reverse();
  const cells = (
    await db.query<Cell>(
      `SELECT to_char(period,'YYYY-MM') AS period,metric,province_id,district_id,checkpoint_code,value,
              refreshed_at
         FROM gov_stat_cells
        WHERE ${filter.sql} AND to_char(period,'YYYY-MM')=ANY($${filter.args.length + 1}::text[])`,
      [...filter.args, trendPeriods.includes(period) ? trendPeriods : [...trendPeriods, period]],
    )
  ).rows;
  const now = cells.filter((c) => c.period === period);

  const stored = (rows: Cell[], metric: GovMetric) =>
    rows.filter((c) => c.metric === metric).reduce((n, c) => n + c.value, 0);
  // Travellers in group tours are not stored: they are insured travellers less individual
  // ones (ADR-073). Sample months without individual cells show every traveller as group.
  const sum = (rows: Cell[], metric: GovMetric) =>
    metric === 'group_travellers'
      ? Math.max(0, stored(rows, 'insured_travellers') - stored(rows, 'individual_travellers'))
      : stored(rows, metric);
  const totals = empty();
  for (const metric of [...areaMetrics, 'border_crossings'] as GovMetric[])
    totals[metric] = discloseOne(sum(now, metric), min);
  [totals.individual_travellers, totals.group_travellers] = discloseSplit(
    totals.insured_travellers,
    totals.individual_travellers,
    totals.group_travellers,
  );

  // Breakdown one level down, with the small-cell rule applied per metric column.
  const childKey = (c: Cell) =>
    area.level === 'national' ? String(c.province_id) : String(c.district_id);
  let breakdown: GovBreakdownRow[] = [];
  if (area.level !== 'district') {
    const codes = [
      ...new Set(now.filter((c) => c.metric !== 'border_crossings').map(childKey)),
    ].sort((a, b) => Number(a) - Number(b));
    const raw = codes.map((code) => {
      const rows = now.filter((c) => c.metric !== 'border_crossings' && childKey(c) === code);
      return Object.fromEntries(areaMetrics.map((m) => [m, sum(rows, m)])) as Record<
        AreaMetric,
        number
      >;
    });
    const columns = Object.fromEntries(
      areaMetrics.map((m) => [
        m,
        discloseList(
          raw.map((r) => r[m]),
          min,
        ),
      ]),
    ) as Record<AreaMetric, GovCount[]>;
    [columns.insured_travellers, columns.individual_travellers, columns.group_travellers] =
      discloseSplitTable(
        [
          raw.map((r) => r.insured_travellers),
          raw.map((r) => r.individual_travellers),
          raw.map((r) => r.group_travellers),
        ],
        [columns.insured_travellers, columns.individual_travellers, columns.group_travellers],
      );
    breakdown = codes.map((code, i) => ({
      code,
      name:
        area.level === 'national'
          ? placeName('province', provinceById.get(code), code)
          : placeName('district', districtById.get(code), code),
      canOpen: area.level === 'national' ? canProvince(code) : canDistrict(code),
      counts: Object.fromEntries(areaMetrics.map((m) => [m, columns[m][i]])) as Record<
        AreaMetric,
        GovCount
      >,
    }));
    // Largest first by insured travellers; withheld rows last.
    breakdown.sort(
      (a, b) =>
        (b.counts.insured_travellers.value ?? -1) - (a.counts.insured_travellers.value ?? -1),
    );
  }

  const crossings = now.filter((c) => c.metric === 'border_crossings');
  const cpCodes = [...new Set(crossings.map((c) => c.checkpoint_code!))];
  const cpRaw = cpCodes.map((code) =>
    crossings.filter((c) => c.checkpoint_code === code).reduce((n, c) => n + c.value, 0),
  );
  const cpCounts = discloseList(cpRaw, min);
  const checkpoints = cpCodes
    .map((code, i) => {
      const row = checkpointById.get(code);
      // English: the D3 checkpoint label (ADR-082); Lao unchanged.
      const name = nameOf(row && { ...row, name_en: checkpointLabel(row.id, row.name_en) }, code);
      return { code, name, count: cpCounts[i] };
    })
    .sort((a, b) => (b.count.value ?? -1) - (a.count.value ?? -1));

  const trend = trendPeriods.map((p) => ({
    period: p,
    count: discloseOne(
      sum(
        cells.filter((c) => c.period === p),
        'insured_travellers',
      ),
      min,
    ),
  }));

  const refreshedAt =
    source === 'activity_rollup' && now.length
      ? new Date(Math.max(...now.map((c) => new Date(c.refreshed_at).getTime()))).toISOString()
      : null;
  return { ...base, refreshedAt, totals, breakdown, checkpoints, trend };
}
