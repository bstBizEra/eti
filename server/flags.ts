import type { PoolClient } from 'pg';
import type { Context, FeatureFlags } from '../shared/contracts.js';
import { metrics } from './observability.js';

export type FlagDefinition = { key: string; defaultEnabled: boolean };
export type FlagRule = {
  flagKey: string;
  tenantId: string | null;
  role: string | null;
  enabled: boolean;
};

/** Specificity of a rule for this actor, or -1 when it does not apply. */
function specificity(rule: FlagRule, actor: Pick<Context, 'tenantId' | 'role'>) {
  if (rule.tenantId !== null && rule.tenantId !== actor.tenantId) return -1;
  if (rule.role !== null && rule.role !== actor.role) return -1;
  return (rule.tenantId !== null ? 2 : 0) + (rule.role !== null ? 1 : 0);
}

/**
 * Effective flags for one actor: tenant+role rule, then tenant rule, then role rule,
 * then the flag's default. Rules for another tenant or role never apply, and rules for
 * an unknown flag are ignored.
 */
export function resolveFlags(
  flags: FlagDefinition[],
  rules: FlagRule[],
  actor: Pick<Context, 'tenantId' | 'role'>,
): FeatureFlags {
  const result: FeatureFlags = {};
  const best: Record<string, number> = {};
  for (const flag of flags) {
    result[flag.key] = flag.defaultEnabled;
    best[flag.key] = -1;
  }
  for (const rule of rules) {
    const rank = specificity(rule, actor);
    if (!(rule.flagKey in result) || rank <= best[rule.flagKey]) continue;
    result[rule.flagKey] = rule.enabled;
    best[rule.flagKey] = rank;
  }
  return result;
}

/** Reads flags inside a runtime-role transaction; RLS hides other tenants' rules. */
export async function loadFlags(db: PoolClient, actor: Pick<Context, 'tenantId' | 'role'>) {
  try {
    return await readFlags(db, actor);
  } catch (error) {
    metrics.flagErrors.inc();
    throw error;
  }
}
async function readFlags(db: PoolClient, actor: Pick<Context, 'tenantId' | 'role'>) {
  const flags = (
    await db.query<FlagDefinition>(
      'SELECT key,default_enabled AS "defaultEnabled" FROM feature_flags ORDER BY key',
    )
  ).rows;
  const rules = (
    await db.query<FlagRule>(
      'SELECT flag_key AS "flagKey",tenant_id AS "tenantId",role,enabled FROM feature_flag_rules',
    )
  ).rows;
  return resolveFlags(flags, rules, actor);
}
