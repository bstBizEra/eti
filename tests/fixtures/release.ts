// Test helpers for the release ring manifest (ADR-046). Nothing here touches release/rings.json.
import { releaseManifestSchema, type ReleaseManifest } from '../../shared/release.js';
import { manifest } from '../../scripts/pilot.js';

/** A copy of the repository manifest with every gate (optionally except some ids) met. */
export function metManifest(except: string[] = [], base: ReleaseManifest = manifest) {
  const copy = structuredClone(base);
  for (const ring of copy.rings)
    for (const gate of ring.gates)
      if (!except.includes(gate.id)) {
        gate.status = 'met';
        gate.evidence = `https://example.invalid/evidence/${gate.id}`;
      }
  return releaseManifestSchema.parse(copy);
}

/**
 * The repository manifest with extra test flags appended to a ring, so DB tests can switch
 * throwaway flags instead of real ones.
 */
export function withTestFlags(ring: number, flags: string[], met = true) {
  const copy = structuredClone(manifest);
  copy.rings[ring].flags.push(...flags);
  const parsed = releaseManifestSchema.parse(copy);
  return met ? metManifest([], parsed) : parsed;
}
