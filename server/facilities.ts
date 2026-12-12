import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  facilityInput,
  type Context,
  type Facility,
  type FacilityDirectory,
} from '../shared/contracts.js';
import { fail } from './auth.js';
import { demoNetworksFor } from './insurer.js';
import { placeCatalogVersion, provinceDistrict, provinceOptions } from './references.js';

// Hospital finder directory (ADR-029, migration 021). Reference data read by any signed-in
// user; written only by the admin and staff roles. RLS repeats both rules, so a missed
// check here still cannot widen access.

export const directoryEditors = ['admin', 'staff'] as const;
const editor = (ctx: Pick<Context, 'role'>) =>
  (directoryEditors as readonly string[]).includes(ctx.role);

const directoryQuery = z
  .object({
    province: z
      .string()
      .regex(/^\d{1,4}$/)
      .optional(),
    // Editors may ask for retired rows too; for everyone else RLS hides them anyway.
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

function view(row: Record<string, unknown>): Facility {
  const place = provinceDistrict(String(row.province_id), String(row.district_id));
  const fallback = (id: unknown) => ({ id: String(id), en: String(id), lo: String(id) });
  return {
    id: String(row.id),
    nameEn: String(row.name_en),
    nameLo: String(row.name_lo),
    kind: row.kind as Facility['kind'],
    province: place?.province ?? fallback(row.province_id),
    district: place?.district ?? fallback(row.district_id),
    address: String(row.address),
    phone: row.phone === null ? null : String(row.phone),
    openingHours: String(row.opening_hours),
    openingHoursLo: String(row.opening_hours_lo ?? ''),
    emergency24h: Boolean(row.emergency_24h),
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    insurerNetworks: (row.insurer_networks as string[]) ?? [],
    source: String(row.source),
    verifiedOn:
      row.verified_on === null
        ? null
        : typeof row.verified_on === 'string'
          ? row.verified_on.slice(0, 10)
          : localDay(row.verified_on as Date),
    active: Boolean(row.active),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}
// pg parses a date column as local midnight; read it back as the same calendar date.
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Active facilities, optionally in one province, emergency-capable first, then by name. */
export async function listFacilities(
  db: PoolClient,
  ctx: Context,
  query: unknown,
  withDemoNetworks = false,
): Promise<FacilityDirectory> {
  const q = directoryQuery.parse(query ?? {});
  if (q.province && !provinceOptions().some((p) => p.id === q.province))
    fail(400, 'VALIDATION_ERROR', 'Choose a province from the place catalog.');
  const inactive = q.includeInactive === 'true' && editor(ctx);
  const rows = (
    await db.query(
      `SELECT * FROM facilities WHERE ($1::int IS NULL OR province_id=$1) AND ($2 OR active)
       ORDER BY emergency_24h DESC, name_en, id LIMIT 500`,
      [q.province ? Number(q.province) : null, inactive],
    )
  ).rows;
  const items = rows.map(view);
  // Insurer workspace (ADR-034): only while its flag is on for the actor, and only the marks
  // of the actor's own trip insurers (RLS repeats that rule).
  if (withDemoNetworks) {
    const marks = await demoNetworksFor(
      db,
      items.map((item) => item.id),
    );
    for (const item of items) item.demoNetworks = marks.get(item.id) ?? [];
  }
  return {
    catalogVersion: placeCatalogVersion,
    provinces: provinceOptions(),
    province: q.province ?? null,
    items,
  };
}

function parse(body: unknown) {
  const input = facilityInput.parse(body);
  if (!provinceDistrict(input.provinceId, input.districtId))
    fail(400, 'VALIDATION_ERROR', 'Choose a district inside the chosen province.');
  return input;
}

const writable = (ctx: Context) => {
  if (!editor(ctx)) fail(403, 'FORBIDDEN', 'Only eTravel staff can change the hospital directory.');
};

const values = (input: ReturnType<typeof parse>) => [
  input.nameEn,
  input.nameLo,
  input.kind,
  Number(input.provinceId),
  Number(input.districtId),
  placeCatalogVersion,
  input.address,
  input.phone,
  input.openingHours,
  input.emergency24h,
  input.latitude,
  input.longitude,
  input.insurerNetworks,
  input.source,
  input.verifiedOn,
  input.active,
  input.openingHoursLo,
];

export async function createFacility(db: PoolClient, ctx: Context, body: unknown) {
  writable(ctx);
  const input = parse(body);
  const id = randomUUID();
  const row = (
    await db.query(
      `INSERT INTO facilities(name_en,name_lo,kind,province_id,district_id,catalog_version,address,
        phone,opening_hours,emergency_24h,latitude,longitude,insurer_networks,source,verified_on,
        active,opening_hours_lo,id,created_by,updated_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19) RETURNING *`,
      [...values(input), id, ctx.userId],
    )
  ).rows[0];
  return view(row);
}

export async function updateFacility(db: PoolClient, ctx: Context, id: string, body: unknown) {
  writable(ctx);
  z.string().uuid().parse(id);
  const input = parse(body);
  const row = (
    await db.query(
      `UPDATE facilities SET name_en=$1,name_lo=$2,kind=$3,province_id=$4,district_id=$5,
        catalog_version=$6,address=$7,phone=$8,opening_hours=$9,emergency_24h=$10,latitude=$11,
        longitude=$12,insurer_networks=$13,source=$14,verified_on=$15,active=$16,
        opening_hours_lo=$17,updated_by=$19
       WHERE id=$18 RETURNING *`,
      [...values(input), id, ctx.userId],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Facility was not found.');
  return view(row);
}
