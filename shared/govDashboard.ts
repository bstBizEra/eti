import { z } from 'zod';

// Government oversight dashboard (ADR-058, migration 053). Counts only: the contract has no
// field that can carry a person, a case or a traveller key. Synthetic data until the
// reviewed aggregation job replaces the seed.

export const govDashboardFlag = 'gov.dashboard';

export const govRoles = ['gov_ministry', 'gov_department', 'gov_province', 'gov_district'] as const;
export type GovRole = (typeof govRoles)[number];
export const isGovRole = (role: string): role is GovRole =>
  (govRoles as readonly string[]).includes(role);

/** Metrics counted per district (border crossings are counted per checkpoint). */
export const areaMetrics = [
  'insured_travellers',
  // The two parts of insured_travellers (ADR-073): travellers who bought a policy alone, and
  // travellers insured with a group tour. Cells store individual_travellers; the API derives
  // group_travellers as the difference and discloses all three together (discloseSplit).
  'individual_travellers',
  'group_travellers',
  'traveller_nights',
  'group_tours_approved',
  'hospital_visits',
  'sos_cases',
] as const;
export type AreaMetric = (typeof areaMetrics)[number];
export type GovMetric = AreaMetric | 'border_crossings';

export const govDashboardQuery = z
  .object({
    period: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
    province: z
      .string()
      .regex(/^[0-9]{1,4}$/)
      .optional(),
    district: z
      .string()
      .regex(/^[0-9]{1,6}$/)
      .optional(),
  })
  .strict();
export type GovDashboardQuery = z.infer<typeof govDashboardQuery>;

/**
 * A disclosed count. `value` is null when the count was withheld: either it is between 1 and
 * minCell-1 ("small"), or it was hidden so a small count cannot be worked out from a total
 * ("secondary"). A withheld count never reaches the browser.
 */
export type GovCount = { value: number | null; withheld: null | 'small' | 'secondary' };

export type GovName = { en: string; lo: string };
export type GovLevel = 'national' | 'province' | 'district';

export type GovArea = {
  level: GovLevel;
  provinceId: string | null;
  districtId: string | null;
  name: GovName;
};

export type GovBreakdownRow = {
  /** Province id at national level, district id at province level. */
  code: string;
  name: GovName;
  /** True when the officer may open this area (it is inside their jurisdiction). */
  canOpen: boolean;
  counts: Record<AreaMetric, GovCount>;
};

export const govDataSources = ['synthetic_seed', 'activity_rollup'] as const;
export type GovDataSource = (typeof govDataSources)[number];

export type GovDashboard = {
  role: GovRole;
  /** Areas the officer may open: the starting points of their jurisdiction. */
  homes: GovArea[];
  area: GovArea;
  /** Path from Lao PDR to the current area, for the breadcrumb. */
  trail: GovArea[];
  periods: string[];
  period: string | null;
  minCell: number;
  totals: Record<GovMetric, GovCount>;
  /** Next level down: provinces (national) or districts (province). Empty at district level. */
  breakdown: GovBreakdownRow[];
  checkpoints: { code: string; name: GovName; count: GovCount }[];
  trend: { period: string; count: GovCount }[];
  /**
   * Which cells are shown (ADR-070): the seeded sample, or counts the rollup job made from
   * eTravel records. Chosen in the approved disclosure policy (Settings).
   */
  source: GovDataSource;
  /** When the rollup last rebuilt the shown month; null for the sample. */
  refreshedAt: string | null;
  synthetic: true;
  aggregatesOnly: true;
};

/**
 * Small-cell rule (ADR-058). Counts 1..min-1 are withheld. In a list whose total is shown,
 * a single withheld cell could be worked out by subtraction, so the smallest other non-zero
 * cell is withheld too ("secondary").
 */
export function discloseList(values: number[], min: number): GovCount[] {
  const out: GovCount[] = values.map((v) =>
    v > 0 && v < min ? { value: null, withheld: 'small' } : { value: v, withheld: null },
  );
  const small = out.filter((c) => c.withheld === 'small').length;
  if (small === 1) {
    let pick = -1;
    values.forEach((v, i) => {
      if (out[i].withheld === null && v > 0 && (pick < 0 || v < values[pick])) pick = i;
    });
    if (pick >= 0) out[pick] = { value: null, withheld: 'secondary' };
  }
  return out;
}

export const discloseOne = (value: number, min: number): GovCount =>
  value > 0 && value < min ? { value: null, withheld: 'small' } : { value, withheld: null };

/**
 * Small-cell rule across a total and its two parts (ADR-073): insured travellers =
 * individual + group, so any one of the three can be worked out from the other two.
 *  - a withheld total withholds both parts;
 *  - a part withheld while the total is shown withholds the other part too.
 * Applied to the area totals and to every breakdown row; on a breakdown, each column's
 * own rule (discloseList) is re-applied until nothing changes (see discloseSplitTable).
 */
export function discloseSplit(total: GovCount, a: GovCount, b: GovCount): [GovCount, GovCount] {
  const hide = (c: GovCount): GovCount =>
    c.withheld ? c : c.value === 0 ? c : { value: null, withheld: 'secondary' };
  if (total.withheld) return [hide(a), hide(b)];
  if (a.withheld && !b.withheld) return [a, hide(b)];
  if (b.withheld && !a.withheld) return [hide(a), b];
  return [a, b];
}

/**
 * Breakdown version of discloseSplit. `columns` are the disclosed columns of the total and
 * its two parts (already through discloseList), `raw` the true values. Hides more cells until
 * no row and no column leaves a single withheld cell that its total would give away.
 */
export function discloseSplitTable(
  raw: [number[], number[], number[]],
  columns: [GovCount[], GovCount[], GovCount[]],
): [GovCount[], GovCount[], GovCount[]] {
  const cols = columns.map((c) => [...c]) as [GovCount[], GovCount[], GovCount[]];
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < cols[0].length; i++) {
      const [a, b] = discloseSplit(cols[0][i], cols[1][i], cols[2][i]);
      if (a !== cols[1][i] || b !== cols[2][i]) {
        cols[1][i] = a;
        cols[2][i] = b;
        changed = true;
      }
    }
    for (let k = 0; k < 3; k++) {
      const col = cols[k];
      if (col.filter((c) => c.withheld).length !== 1) continue;
      let pick = -1;
      col.forEach((c, i) => {
        if (!c.withheld && raw[k][i] > 0 && (pick < 0 || raw[k][i] < raw[k][pick])) pick = i;
      });
      if (pick >= 0) {
        col[pick] = { value: null, withheld: 'secondary' };
        changed = true;
      }
    }
  }
  return cols;
}
