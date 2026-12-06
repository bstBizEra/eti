import type { PoolClient } from 'pg';
import {
  defaultInsurerPartners,
  parseSettingBody,
  publicInsurer,
  type InsurerPartner,
  type PublicInsurers,
} from '../shared/settings.js';
import { fail } from './auth.js';

// The insurer directory (ADR-062): the approved `insurer_partners` settings version of the
// publisher tenant, read through settings_public (migration 051), or the synthetic A-E
// defaults until one is approved. Every server path that maps a quote's brand to the insurer
// tenant that answers it, or names an insurer, reads it here; nothing trusts client input.

export type InsurerDirectory = {
  version: number | null;
  insurers: InsurerPartner[];
  /** Brand id -> insurer tenant, for every partner with a portal (any status). */
  tenants: Record<string, string>;
};

export async function insurerDirectory(db: PoolClient): Promise<InsurerDirectory> {
  const row = (
    await db.query<{ version: number; body: unknown }>(
      "SELECT version,body FROM settings_public('insurer_partners')",
    )
  ).rows[0];
  const body = row
    ? parseSettingBody('insurer_partners', row.body)
    : parseSettingBody('insurer_partners', defaultInsurerPartners);
  const tenants: Record<string, string> = {};
  for (const p of body.insurers) if (p.tenantId) tenants[p.id] = p.tenantId;
  return { version: row?.version ?? null, insurers: body.insurers, tenants };
}

/** Display name of a brand; the id itself when the directory no longer lists it. */
export const insurerName = (dir: InsurerDirectory, id: string) =>
  dir.insurers.find((p) => p.id === id)?.name.en ?? id;

/** A brand that can be quoted or paid now: listed, active and with a portal. */
export function assertQuotable(dir: InsurerDirectory, id: string) {
  const p = dir.insurers.find((i) => i.id === id);
  if (!p || p.status !== 'active' || !p.tenantId)
    fail(404, 'INSURER_NOT_FOUND', 'This insurer is not available.');
  return p!;
}

/** The brand served by an insurer tenant (the actor's own), never client input. */
export function brandOfTenant(dir: InsurerDirectory, tenantId: string) {
  return dir.insurers.find((p) => p.tenantId === tenantId)?.id ?? null;
}

export const publicInsurers = (dir: InsurerDirectory): PublicInsurers => ({
  version: dir.version,
  insurers: dir.insurers.map(publicInsurer),
});
