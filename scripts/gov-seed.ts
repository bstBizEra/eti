import type pg from 'pg';

// Government oversight dashboard seed (ADR-058, migration 053). Synthetic monthly COUNTS for
// the last six months, by district and border checkpoint, plus three government officer
// accounts. Deterministic: the same month always gets the same numbers. Nothing here is a
// person or a case; every cell is marked synthetic by the table itself.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const govMinistryOfficer = id(5801);
export const govDepartmentOfficer = id(5802);
export const govDistrictOfficer = id(5803);
export const govMinistryTenant = id(5810);
export const govDepartmentTenant = id(5811);
export const govDistrictTenant = id(5812);

const placesVersion = 'lao-datamaps-6e9a38a-2026-06-05';
const bordersVersion = 'lao-datamaps-6e9a38a-2026-06-06';

const officers = [
  [
    govMinistryOfficer,
    govMinistryTenant,
    'gov_ministry',
    'Ministry of Culture and Tourism (sample)',
    'Keo · ministry officer',
    'national',
    'LA',
    'Lao PDR',
  ],
  [
    govDepartmentOfficer,
    govDepartmentTenant,
    'gov_department',
    'Immigration Department (sample)',
    'Somphone · department officer',
    'national',
    'LA',
    'Lao PDR',
  ],
  [
    govDistrictOfficer,
    govDistrictTenant,
    'gov_district',
    'Luangprabang District Office (sample)',
    'Phonsavanh · district officer',
    'district',
    '601',
    'Luangprabang',
  ],
] as const;

// Relative visitor weight by province (pid); unlisted provinces get 1.
const provinceWeight: Record<number, number> = { 1: 9, 6: 8, 10: 6, 16: 4, 13: 3, 3: 2, 9: 2 };
// Larger weight for the main tourist districts.
const districtBoost: Record<number, number> = { 101: 3, 102: 2, 601: 4, 1005: 4, 1601: 2 };
// Checkpoints that carry most crossings (border-access id → province pid).
const checkpoints: [string, number, number][] = [
  ['4', 1, 60],
  ['13', 1, 38],
  ['10', 6, 24],
  ['20', 3, 20],
  ['17', 3, 16],
  ['12', 16, 9],
  ['14', 13, 8],
  ['16', 5, 3],
  ['33', 16, 1],
];

/** Small deterministic hash → [0,1). */
function noise(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

const vientianeMonth = (offset: number) => {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
  return d.toISOString().slice(0, 10);
};

export async function seedGovernment(
  client: pg.PoolClient | pg.Pool,
  districts: { did: number; pid: number }[],
) {
  for (const [user, tenant, role, org, display, scope, code, label] of officers) {
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
      [user, user, display],
    );
    await client.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,$2,'government') ON CONFLICT DO NOTHING",
      [tenant, org],
    );
    await client.query(
      'INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [user, tenant, role],
    );
    await client.query(
      `INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version)
       VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [user, tenant, scope, code, label, placesVersion],
    );
  }

  const rows: (string | number | null)[][] = [];
  for (let m = 0; m < 6; m++) {
    const period = vientianeMonth(m);
    const season = 0.75 + 0.5 * noise(period, 'season');
    for (const { did, pid } of districts) {
      const w = (provinceWeight[pid] ?? 1) * (districtBoost[did] ?? 1);
      const r = noise(period, did);
      // Many rural districts stay at 0-4 travellers so the small-cell rule shows.
      const travellers = Math.round(w * w * 9 * season * (0.4 + r) - (w <= 1 ? 6 : 0));
      if (travellers <= 0) continue;
      const nights = Math.round(travellers * (2.2 + 2 * noise(period, did, 'n')));
      const tours = Math.round(travellers / (18 + 10 * noise(period, did, 't')));
      const visits = Math.round(travellers * 0.012 * (0.5 + noise(period, did, 'h')));
      const sos = Math.round(travellers * 0.0025 * (0.5 + noise(period, did, 's')));
      // About a quarter to a half bought their own policy (ADR-072); the rest came in groups.
      const individual = Math.round(travellers * (0.25 + 0.25 * noise(period, did, 'i')));
      for (const [metric, value] of [
        ['insured_travellers', travellers],
        ['individual_travellers', individual],
        ['traveller_nights', nights],
        ['group_tours_approved', tours],
        ['hospital_visits', visits],
        ['sos_cases', sos],
      ] as const)
        if (value > 0) rows.push([period, metric, pid, did, null, value, placesVersion]);
    }
    for (const [code, pid, base] of checkpoints) {
      const value = Math.round(base * 14 * season * (0.6 + 0.8 * noise(period, 'cp', code)));
      if (value > 0)
        rows.push([period, 'border_crossings', pid, null, code, value, bordersVersion]);
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await client.query(
      `INSERT INTO gov_stat_cells(period,metric,province_id,district_id,checkpoint_code,value,catalog_version)
       VALUES ${chunk.map((_, j) => `($${j * 7 + 1}::date,$${j * 7 + 2},$${j * 7 + 3}::int,$${j * 7 + 4}::int,$${j * 7 + 5},$${j * 7 + 6}::int,$${j * 7 + 7})`).join(',')}
       ON CONFLICT DO NOTHING`,
      chunk.flat(),
    );
  }
}
