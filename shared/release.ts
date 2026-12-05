// Ringed rollout manifest (ADR-046). `release/rings.json` lists which feature flags belong to
// which release ring, how a ring may be targeted (by tenant cohort or by role) and the gate
// items that must be met, with evidence, before any flag of that ring may be switched on.
// The release CLI (`scripts/pilot.ts`, `npm run release` / `npm run pilot`) refuses an enable
// while a gate of the flag's ring, or of any lower ring, is open. Disabling is never gated.
// Marking a gate met is a reviewed pull request that edits the manifest and links evidence.
import { z } from 'zod';

/** Roles a feature_flag_rules row may name (CHECK in migration 015). */
export const flagRuleRoles = [
  'customer',
  'preparer',
  'submitter',
  'tourism',
  'security',
  'insurer',
  'admin',
  'staff',
  'finance',
  'hospital',
  'gov_ministry',
  'gov_department',
  'gov_province',
  'gov_district',
  'border',
] as const;
export type FlagRuleRole = (typeof flagRuleRoles)[number];

const flagKey = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/);

export const releaseGateSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
    description: z.string().trim().min(10).max(500),
    owner: z.string().trim().min(2).max(120),
    status: z.enum(['open', 'met']),
    /** Link or repository path proving the gate is met; null while open. */
    evidence: z.string().trim().min(1).max(500).nullable(),
    /** When set, the gate guards only these flags of its ring (e.g. the SOS live drill). */
    flags: z.array(flagKey).min(1).optional(),
    /**
     * Environments where this gate does not block an enable. Only staging can be named, so a
     * production enable always needs every gate (the kill-switch rehearsal needs something on).
     */
    waivedIn: z.array(z.literal('staging')).length(1).optional(),
  })
  .strict()
  .refine((g) => (g.status === 'met' ? !!g.evidence : g.evidence === null), {
    message: 'A met gate needs evidence; an open gate has evidence null.',
  });

export const releaseRingSchema = z
  .object({
    ring: z.number().int().min(0).max(9),
    name: z.string().trim().min(3).max(80),
    /** tenant: rules name a tenant cohort; role: rules name listed roles (optionally per tenant). */
    scope: z.enum(['tenant', 'role']),
    roles: z.array(z.enum(flagRuleRoles)).min(1).optional(),
    flags: z.array(flagKey),
    gates: z.array(releaseGateSchema).min(1),
  })
  .strict()
  .refine((r) => (r.scope === 'role') === (r.roles !== undefined), {
    message: 'A role-scoped ring lists its roles; a tenant-scoped ring lists none.',
  })
  .refine((r) => r.gates.every((g) => (g.flags ?? []).every((f) => r.flags.includes(f))), {
    message: 'A gate may only guard flags of its own ring.',
  });

export const releaseManifestSchema = z
  .object({
    version: z.number().int().min(1),
    description: z.string().trim().min(10).max(1000),
    rings: z.array(releaseRingSchema).min(1),
    /** Flags deliberately left out of every ring; the CLI never switches them. */
    outsideRings: z.array(z.object({ flag: flagKey, reason: z.string().trim().min(10) }).strict()),
  })
  .strict()
  .superRefine((m, ctx) => {
    m.rings.forEach((r, i) => {
      if (r.ring !== i) ctx.addIssue({ code: 'custom', message: `Ring ${i} is out of order.` });
    });
    const flags = [...m.rings.flatMap((r) => r.flags), ...m.outsideRings.map((o) => o.flag)];
    const dupFlags = flags.filter((f, i) => flags.indexOf(f) !== i);
    if (dupFlags.length)
      ctx.addIssue({ code: 'custom', message: `Flag listed twice: ${dupFlags.join(', ')}.` });
    const gates = m.rings.flatMap((r) => r.gates.map((g) => g.id));
    const dupGates = gates.filter((g, i) => gates.indexOf(g) !== i);
    if (dupGates.length)
      ctx.addIssue({ code: 'custom', message: `Gate id listed twice: ${dupGates.join(', ')}.` });
  });

export type ReleaseManifest = z.infer<typeof releaseManifestSchema>;
export type ReleaseRing = ReleaseManifest['rings'][number];
export type ReleaseGate = ReleaseRing['gates'][number];

/** The ring a flag belongs to, or undefined when it is outside every ring. */
export const ringOf = (manifest: ReleaseManifest, flag: string) =>
  manifest.rings.find((r) => r.flags.includes(flag));

/**
 * Gates that block switching these flags on: every gate of each flag's ring and of all lower
 * rings that is not met with evidence. A gate limited to some flags counts only for those; a
 * gate waived in the confirmed environment (staging only) does not count there.
 */
export function unmetGates(manifest: ReleaseManifest, flags: string[], environment?: string) {
  const top = Math.max(-1, ...flags.map((f) => ringOf(manifest, f)?.ring ?? -1));
  const unmet: { ring: number; gate: ReleaseGate }[] = [];
  for (const ring of manifest.rings) {
    if (ring.ring > top) break;
    for (const gate of ring.gates) {
      if (gate.flags && !gate.flags.some((f) => flags.includes(f))) continue;
      if (environment === 'staging' && gate.waivedIn?.includes('staging')) continue;
      if (gate.status !== 'met' || !gate.evidence?.trim()) unmet.push({ ring: ring.ring, gate });
    }
  }
  return unmet;
}
