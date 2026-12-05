// Release rollout switch (ADR-046, extending the ADR-032 pilot cohort switch). Turns feature
// flags on or off by writing feature_flag_rules (ADR-021) for a ring of the release manifest
// `release/rings.json`, and records every written rule in feature_flag_changes (migration 041).
// `npm run release` and `npm run pilot` run this same script.
//
//   npm run release -- status  --ring 2
//   npm run release -- enable  --ring 2 --tenants-file cohort.txt            # dry run
//   npm run release -- enable  --ring 1 --roles staff,admin --operator ops.a --reason "..." --apply
//   npm run release -- disable --ring 5 --all --operator ops.a --reason "..." --apply  # kill switch
//   npm run pilot   -- enable  --flags traveller.app --tenants <uuid>,<uuid>   # as before
//
// Safety: a dry run is the default and prints the plan; only --apply writes, and --apply needs
// --operator and --reason (10-500 characters). Only flags of a manifest ring are accepted. An
// enable is refused unless every gate of the flag's ring and of all lower rings is met with
// evidence in the manifest (a gate limited to some flags, like the SOS live drill, counts only
// for those). Disable is never gated. A tenant-scoped ring takes only tenant rules; a
// role-scoped ring takes only its listed roles (optionally inside named tenants). An enable that
// would leave more than --max tenants (default 60, hard 500) in a flag's cohort is refused.
// With NODE_ENV=production the script refuses unless --i-understand-production is given AND
// --environment matches ETRAVEL_ENVIRONMENT. Every refusal happens before a change is written;
// argument and gate refusals happen before any database connection. Writes are idempotent: a
// rule already in the wanted state is left untouched and gets no change row. Uses DATABASE_URL
// (the migration / operations identity; the runtime role cannot write rules or changes).
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import {
  flagRuleRoles,
  releaseManifestSchema,
  ringOf,
  unmetGates,
  type ReleaseManifest,
} from '../shared/release.js';

export const defaultMaxTenants = 60;
const hardMaxTenants = 500;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const operatorPattern = /^[A-Za-z0-9][A-Za-z0-9._@+-]{1,99}$/;

export class PilotRefused extends Error {}
const refuse = (message: string): never => {
  throw new PilotRefused(message);
};

/** Reads and validates a ring manifest; an invalid manifest refuses every command. */
export function loadManifest(
  path: string | URL = new URL('../release/rings.json', import.meta.url),
): ReleaseManifest {
  const parsed = releaseManifestSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.success)
    refuse(`Invalid ring manifest: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  return parsed.data!;
}

export const manifest = loadManifest();
/** Every flag the CLI may switch: the flags of the manifest rings. */
export const pilotFlags: readonly string[] = manifest.rings.flatMap((r) => r.flags);

export type PilotOptions = {
  command: 'enable' | 'disable' | 'status';
  flags: string[];
  tenants: string[];
  roles: string[];
  /** disable only: switch off every rule currently on for the flags (kill switch). */
  all: boolean;
  apply: boolean;
  max: number;
  ring: number | null;
  operator: string | null;
  reason: string | null;
  environment: string;
  /** Confirmed environment whose gate waivers apply (staging), else undefined. */
  gateEnvironment?: string;
  manifestVersion: number;
  /** Ring number of each flag. */
  flagRings: Record<string, number>;
  limit: number;
};

const usage =
  'Usage: npm run release -- <enable|disable|status> (--ring N | --flags a,b) [--tenants id,id | --tenants-file path] [--roles r,s] [--all] [--max N] [--operator name --reason text --apply]';

const list = (value: string | undefined) => [
  ...new Set(
    (value ?? '')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean),
  ),
];

/**
 * The environment whose gate waivers apply: only a production-mode run whose --environment was
 * confirmed against ETRAVEL_ENVIRONMENT. A local or test run never gets a waiver.
 */
export function gateEnvironment(env: NodeJS.ProcessEnv, environment: string | undefined) {
  return env.NODE_ENV === 'production' && environment && environment === env.ETRAVEL_ENVIRONMENT
    ? environment
    : undefined;
}

/** Parses and validates arguments and gates. Throws PilotRefused before any database connection. */
export function parseArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  rings: ReleaseManifest = manifest,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): PilotOptions {
  const [command, ...rest] = argv;
  if (command !== 'enable' && command !== 'disable' && command !== 'status') refuse(usage);
  const values: Record<string, string> = {};
  const switches = new Set<string>();
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) refuse(`Unexpected argument "${arg}". ${usage}`);
    const [, name, inline] = match!;
    if (['apply', 'dry-run', 'i-understand-production', 'all'].includes(name)) {
      if (inline !== undefined) refuse(`--${name} takes no value.`);
      switches.add(name);
    } else if (
      [
        'flags',
        'tenants',
        'tenants-file',
        'max',
        'environment',
        'ring',
        'roles',
        'operator',
        'reason',
        'limit',
      ].includes(name)
    ) {
      const value = inline ?? rest[++i];
      if (value === undefined || value.startsWith('--')) refuse(`--${name} needs a value.`);
      if (name in values) refuse(`--${name} given twice.`);
      values[name] = value;
    } else refuse(`Unknown option --${name}. ${usage}`);
  }
  if (switches.has('apply') && switches.has('dry-run')) refuse('Choose --apply or --dry-run.');

  if (env.NODE_ENV === 'production') {
    const confirmed = env.ETRAVEL_ENVIRONMENT;
    if (
      !switches.has('i-understand-production') ||
      !values.environment ||
      !confirmed ||
      values.environment !== confirmed
    )
      refuse(
        'NODE_ENV=production: pass --i-understand-production and --environment <name> matching ETRAVEL_ENVIRONMENT.',
      );
  }

  // Flags: a whole ring, a subset of one ring, or a list of ring flags.
  let ring: number | null = null;
  if (values.ring !== undefined) {
    if (!/^\d$/.test(values.ring) || !rings.rings[Number(values.ring)])
      refuse(`--ring must be one of ${rings.rings.map((r) => r.ring).join(', ')}.`);
    ring = Number(values.ring);
  }
  const allowed = rings.rings.flatMap((r) => r.flags);
  let flags = list(values.flags);
  if (ring !== null) {
    const ringFlags = rings.rings[ring].flags;
    const outside = flags.filter((f) => !ringFlags.includes(f));
    if (outside.length) refuse(`Flag(s) not in ring ${ring}: ${outside.join(', ')}.`);
    if (!flags.length) flags = [...ringFlags];
    if (!flags.length) refuse(`Ring ${ring} has no flags; it holds platform gates only.`);
  }
  if (!flags.length) refuse('Name a ring with --ring or at least one flag with --flags.');
  const unknown = flags.filter((f) => !allowed.includes(f));
  if (unknown.length)
    refuse(
      `Unknown pilot flag(s) (outside every release ring): ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`,
    );
  const flagRings: Record<string, number> = {};
  for (const f of flags) flagRings[f] = ringOf(rings, f)!.ring;
  const flagRingDefs = [...new Set(Object.values(flagRings))].map((n) => rings.rings[n]);

  if (values.tenants && values['tenants-file'])
    refuse('Use --tenants or --tenants-file, not both.');
  const raw = values['tenants-file']
    ? readFile(values['tenants-file'])
        .split('\n')
        .map((line) => line.replace(/#.*/, ''))
        .join(',')
    : (values.tenants ?? '');
  const tenants = [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const invalid = tenants.filter((t) => !uuidPattern.test(t));
  if (invalid.length) refuse(`Not a tenant id: ${invalid.slice(0, 5).join(', ')}.`);

  const roles = list(values.roles);
  const badRoles = roles.filter((r) => !(flagRuleRoles as readonly string[]).includes(r));
  if (badRoles.length) refuse(`Unknown role(s): ${badRoles.join(', ')}.`);

  const all = switches.has('all');
  if (all && command !== 'disable') refuse('--all is only for disable (the kill switch).');
  if (all && (tenants.length || roles.length))
    refuse('--all switches off every rule; do not combine it with --tenants or --roles.');

  if (command === 'enable') {
    // Scope: role rules only for a role-scoped ring and only its listed roles.
    if (flagRingDefs.some((r) => r.scope !== flagRingDefs[0].scope))
      refuse('These flags belong to rings with different scopes; switch them separately.');
    const scope = flagRingDefs[0].scope;
    if (scope === 'tenant') {
      if (roles.length)
        refuse(
          `Role-scoped rules are allowed only for a ring the manifest scopes by role; ring ${flagRingDefs[0].ring} is tenant-scoped.`,
        );
      if (!tenants.length) refuse('Name the cohort with --tenants or --tenants-file.');
    } else {
      if (!roles.length)
        refuse(
          `Ring ${flagRingDefs[0].ring} is role-scoped: name --roles (${flagRingDefs[0].roles!.join(', ')}).`,
        );
      const listed = flagRingDefs.flatMap((r) => r.roles ?? []);
      const notListed = roles.filter(
        (r) => !flagRingDefs.every((d) => ((d.roles ?? []) as readonly string[]).includes(r)),
      );
      if (notListed.length)
        refuse(
          `Role(s) not listed for this ring: ${notListed.join(', ')}. Allowed: ${[...new Set(listed)].join(', ')}.`,
        );
    }
  } else if (command === 'disable' && !all && !tenants.length && !roles.length)
    refuse('Name the cohort with --tenants, --tenants-file or --roles, or use --all.');

  const max = values.max === undefined ? defaultMaxTenants : Number(values.max);
  if (!/^\d+$/.test(values.max ?? '0') || !Number.isInteger(max) || max < 1 || max > hardMaxTenants)
    refuse(`--max must be a whole number from 1 to ${hardMaxTenants}.`);
  if (command === 'enable' && tenants.length > max)
    refuse(`${tenants.length} tenants exceed the cohort cap of ${max}.`);

  const limit = values.limit === undefined ? 20 : Number(values.limit);
  if (!/^\d+$/.test(values.limit ?? '1') || limit < 1 || limit > 500)
    refuse('--limit must be a whole number from 1 to 500.');

  const operator = values.operator?.trim() || null;
  const reason = values.reason?.trim() || null;
  if (operator !== null && !operatorPattern.test(operator))
    refuse('--operator must be 2-100 characters: letters, digits and . _ @ + -.');
  if (reason !== null && (reason.length < 10 || reason.length > 500))
    refuse('--reason must be 10-500 characters.');
  const apply = switches.has('apply');
  if (apply && command !== 'status' && (!operator || !reason))
    refuse('--apply needs --operator <name> and --reason <10-500 characters> for the audit row.');

  // Gates: never for disable or status.
  const waiverEnvironment = gateEnvironment(env, values.environment);
  if (command === 'enable') {
    const unmet = unmetGates(rings, flags, waiverEnvironment);
    if (unmet.length)
      refuse(
        `Release gate(s) not met: ${unmet.map((u) => `ring ${u.ring} ${u.gate.id}`).join(', ')}. ` +
          'Mark a gate met (status "met" with evidence) in release/rings.json through a reviewed pull request.',
      );
  }

  return {
    command: command as PilotOptions['command'],
    flags,
    tenants,
    roles,
    all,
    apply,
    max,
    ring,
    operator,
    reason,
    environment: values.environment ?? env.ETRAVEL_ENVIRONMENT ?? env.NODE_ENV ?? 'development',
    gateEnvironment: waiverEnvironment,
    manifestVersion: rings.version,
    flagRings,
    limit,
  };
}

export type PlanRow = {
  flag: string;
  tenantId: string | null;
  role: string | null;
  action: 'create' | 'update' | 'unchanged';
  before: boolean | null;
  enabled: boolean;
};
type RuleRow = { flag: string; tenantId: string | null; role: string | null; enabled: boolean };
export type ChangeRow = {
  flag: string;
  tenantId: string | null;
  role: string | null;
  enabledBefore: boolean | null;
  enabledAfter: boolean;
  ring: number | null;
  operator: string;
  reason: string;
  environment: string;
  createdAt: Date;
};
export type Plan = {
  rows: PlanRow[];
  cohortAfter: Record<string, number>;
  status?: RuleRow[];
  changes?: ChangeRow[];
};

const ruleKey = (tenantId: string | null, role: string | null) =>
  `${tenantId ?? '*'}|${role ?? '*'}`;
const cohortSize = (rules: Map<string, { tenantId: string | null; enabled: boolean }>) =>
  new Set([...rules.values()].filter((r) => r.enabled && r.tenantId).map((r) => r.tenantId)).size;

/** Reads current rules and works out what an enable or disable would change. */
export async function planCohort(db: pg.ClientBase, options: PilotOptions): Promise<Plan> {
  const known = (
    await db.query<{ key: string }>('SELECT key FROM feature_flags WHERE key = ANY($1)', [
      options.flags,
    ])
  ).rows.map((r) => r.key);
  const missing = options.flags.filter((f) => !known.includes(f));
  if (missing.length)
    refuse(`Flag(s) not defined in this database: ${missing.join(', ')}. Apply migrations first.`);
  const rules = (
    await db.query<RuleRow>(
      `SELECT flag_key AS flag,tenant_id::text AS "tenantId",role,enabled FROM feature_flag_rules
       WHERE flag_key = ANY($1) ORDER BY flag_key,tenant_id NULLS FIRST,role NULLS FIRST`,
      [options.flags],
    )
  ).rows;
  if (options.command === 'status') {
    const status = options.tenants.length
      ? rules.filter((r) => r.tenantId && options.tenants.includes(r.tenantId))
      : rules;
    const changes = (
      await db.query<ChangeRow>(
        `SELECT flag_key AS flag,tenant_id::text AS "tenantId",role,enabled_before AS "enabledBefore",
          enabled_after AS "enabledAfter",ring,operator,reason,environment,created_at AS "createdAt"
         FROM feature_flag_changes WHERE flag_key = ANY($1) ORDER BY created_at DESC,id LIMIT $2`,
        [options.flags, options.limit],
      )
    ).rows;
    const cohortAfter: Record<string, number> = {};
    for (const flag of options.flags)
      cohortAfter[flag] = cohortSize(
        new Map(rules.filter((r) => r.flag === flag).map((r) => [ruleKey(r.tenantId, r.role), r])),
      );
    return { rows: [], cohortAfter, status, changes };
  }
  if (options.tenants.length) {
    const existingTenants = (
      await db.query<{ id: string }>(
        'SELECT id::text FROM organisations WHERE id = ANY($1::uuid[])',
        [options.tenants],
      )
    ).rows.map((r) => r.id);
    const absent = options.tenants.filter((t) => !existingTenants.includes(t));
    if (absent.length) refuse(`Unknown tenant id(s): ${absent.slice(0, 5).join(', ')}.`);
  }

  const wanted = options.command === 'enable';
  const targets: { tenantId: string | null; role: string | null }[] = [];
  if (!options.all) {
    const tenantList = options.tenants.length ? options.tenants : [null];
    const roleList = options.roles.length ? options.roles : [null];
    for (const tenantId of tenantList)
      for (const role of roleList) targets.push({ tenantId, role });
  }
  const rows: PlanRow[] = [];
  const cohortAfter: Record<string, number> = {};
  for (const flag of options.flags) {
    const current = new Map(
      rules.filter((r) => r.flag === flag).map((r) => [ruleKey(r.tenantId, r.role), { ...r }]),
    );
    const flagTargets = options.all
      ? [...current.values()].filter((r) => r.enabled)
      : targets.map((t) => ({ ...t }));
    for (const { tenantId, role } of flagTargets) {
      const key = ruleKey(tenantId, role);
      const now = current.get(key)?.enabled;
      rows.push({
        flag,
        tenantId,
        role,
        before: now ?? null,
        enabled: wanted,
        action: now === undefined ? 'create' : now === wanted ? 'unchanged' : 'update',
      });
      current.set(key, { flag, tenantId, role, enabled: wanted });
    }
    cohortAfter[flag] = cohortSize(current);
    if (wanted && cohortAfter[flag] > options.max)
      refuse(
        `Enabling would put ${cohortAfter[flag]} tenants in the ${flag} cohort, over the cap of ${options.max}.`,
      );
  }
  return { rows, cohortAfter };
}

/**
 * Writes the changed rules and one feature_flag_changes row per written rule, in the caller's
 * transaction; unchanged rules are not touched and get no change row.
 */
export async function applyPlan(db: pg.ClientBase, plan: Plan, options: PilotOptions) {
  if (!options.operator || !options.reason) refuse('--apply needs --operator and --reason.');
  const runId = randomUUID();
  let written = 0;
  for (const row of plan.rows) {
    if (row.action === 'unchanged') continue;
    const result = await db.query<{ before: boolean | null }>(
      `WITH prior AS (SELECT enabled FROM feature_flag_rules
         WHERE flag_key=$2 AND tenant_id IS NOT DISTINCT FROM $3::uuid AND role IS NOT DISTINCT FROM $4::text)
       INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT (flag_key,tenant_id,role) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=now()
       WHERE feature_flag_rules.enabled IS DISTINCT FROM EXCLUDED.enabled
       RETURNING (SELECT enabled FROM prior) AS before`,
      [randomUUID(), row.flag, row.tenantId, row.role, row.enabled],
    );
    if (!result.rowCount) continue;
    await db.query(
      `INSERT INTO feature_flag_changes(id,run_id,flag_key,tenant_id,role,enabled_before,enabled_after,
        ring,manifest_version,operator,reason,environment) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        randomUUID(),
        runId,
        row.flag,
        row.tenantId,
        row.role,
        result.rows[0].before,
        row.enabled,
        options.flagRings[row.flag] ?? null,
        options.manifestVersion,
        options.operator,
        options.reason,
        options.environment,
      ],
    );
    written++;
  }
  return written;
}

/** Plans, and with --apply writes rules and change rows, in one transaction under a lock. */
export async function runPilot(db: pg.ClientBase, options: PilotOptions) {
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(7934613)');
    const plan = await planCohort(db, options);
    const written =
      options.apply && options.command !== 'status' ? await applyPlan(db, plan, options) : 0;
    await db.query(options.apply ? 'COMMIT' : 'ROLLBACK');
    return { plan, written };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

const target = (tenantId: string | null, role: string | null) =>
  `${tenantId ?? 'all tenants'}${role ? ` role ${role}` : ''}`;

export function summary(
  options: PilotOptions,
  plan: Plan,
  written: number,
  rings: ReleaseManifest = manifest,
) {
  const lines: string[] = [];
  if (options.command === 'status') {
    for (const n of [...new Set(Object.values(options.flagRings))].sort()) {
      const ring = rings.rings[n];
      lines.push(`Ring ${n} ${ring.name} (${ring.scope}-scoped):`);
      for (const gate of ring.gates)
        lines.push(
          `  gate ${gate.status.padEnd(4)} ${gate.id}${gate.flags ? ` [${gate.flags.join(',')}]` : ''}${gate.waivedIn ? ` (waived in ${gate.waivedIn.join(',')})` : ''}  ${gate.evidence ?? ''}`,
        );
    }
    const unmet = unmetGates(rings, options.flags, options.gateEnvironment);
    lines.push(
      unmet.length
        ? `Enable blocked by ${unmet.length} open gate(s) in this ring or lower rings.`
        : 'All gates for these flags are met.',
    );
    for (const s of plan.status ?? [])
      lines.push(`  rule ${s.flag}  ${target(s.tenantId, s.role)}  ${s.enabled ? 'on' : 'off'}`);
    lines.push(`Last ${plan.changes?.length ?? 0} change(s):`);
    for (const c of plan.changes ?? [])
      lines.push(
        `  ${new Date(c.createdAt).toISOString()} ${c.environment} ${c.operator} ${c.flag} ${target(c.tenantId, c.role)} ${c.enabledBefore ?? '-'} -> ${c.enabledAfter}: ${c.reason}`,
      );
  } else {
    lines.push(
      options.apply
        ? `APPLIED ${options.command}: ${written} rule(s) written, ${written} change row(s) recorded.`
        : `DRY RUN ${options.command}: nothing written. Re-run with --operator, --reason and --apply to write.`,
    );
    for (const row of plan.rows)
      lines.push(
        `  ${row.action.padEnd(9)} ${row.flag}  ${target(row.tenantId, row.role)}  -> ${row.enabled ? 'on' : 'off'}`,
      );
    const count = (a: PlanRow['action']) => plan.rows.filter((r) => r.action === a).length;
    lines.push(
      `  create ${count('create')}, update ${count('update')}, unchanged ${count('unchanged')}`,
    );
  }
  for (const [flag, n] of Object.entries(plan.cohortAfter))
    lines.push(
      `  ${flag}: ${n} tenant(s) on${options.command === 'status' ? '' : ' after this run'} (cap ${options.max})`,
    );
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (!process.env.DATABASE_URL) refuse('DATABASE_URL is required.');
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const { plan, written } = await runPilot(client, options);
      console.log(summary(options, plan, written));
    } finally {
      await client.end();
    }
  } catch (error) {
    if (error instanceof PilotRefused) {
      console.error(`Refused: ${error.message}`);
      process.exitCode = 2;
    } else throw error;
  }
}
