// Phase 1 pilot cohort switch (ADR-032). Turns allow-listed Phase 1 flags on or off for a
// named list of tenant ids by writing tenant-scoped feature_flag_rules (ADR-021).
//
//   npm run pilot -- enable  --flags traveller.app,pilot.analytics --tenants <uuid>,<uuid>
//   npm run pilot -- disable --flags traveller.app --tenants-file cohort.txt --apply
//   npm run pilot -- status  --flags traveller.app
//
// Safety: a dry run is the default and prints the plan; only --apply writes. Only flags in
// `pilotFlags` are accepted. Rules are always tenant-scoped (never role-wide or global), so
// no input can switch a flag on for everyone, and an enable that would leave more than
// --max tenants (default 60) in the cohort is refused. With NODE_ENV=production the script
// refuses unless --i-understand-production is given AND --environment matches the
// ETRAVEL_ENVIRONMENT variable of the target deployment. Writes are idempotent: a rule
// already in the wanted state is left untouched. Uses DATABASE_URL (the migration /
// operations identity; the runtime role cannot write rules).
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

/** Phase 1 flags the pilot may switch. Later steps append theirs (e.g. `traveller.signin`). */
export const pilotFlags = ['traveller.app', 'pilot.analytics'] as const;
export const defaultMaxTenants = 60;
const hardMaxTenants = 500;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PilotOptions = {
  command: 'enable' | 'disable' | 'status';
  flags: string[];
  tenants: string[];
  apply: boolean;
  max: number;
};

export class PilotRefused extends Error {}
const refuse = (message: string): never => {
  throw new PilotRefused(message);
};

const usage =
  'Usage: npm run pilot -- <enable|disable|status> --flags a,b (--tenants id,id | --tenants-file path) [--max N] [--apply]';

/** Parses and validates arguments. Throws PilotRefused before any database connection. */
export function parseArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  allowed: readonly string[] = pilotFlags,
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
    if (['apply', 'dry-run', 'i-understand-production'].includes(name)) {
      if (inline !== undefined) refuse(`--${name} takes no value.`);
      switches.add(name);
    } else if (['flags', 'tenants', 'tenants-file', 'max', 'environment'].includes(name)) {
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

  const flags = [
    ...new Set(
      (values.flags ?? '')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean),
    ),
  ];
  if (!flags.length) refuse('Name at least one flag with --flags.');
  const unknown = flags.filter((f) => !allowed.includes(f));
  if (unknown.length)
    refuse(`Unknown pilot flag(s): ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`);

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
  if (command !== 'status' && !tenants.length)
    refuse('Name the cohort with --tenants or --tenants-file.');

  const max = values.max === undefined ? defaultMaxTenants : Number(values.max);
  if (!/^\d+$/.test(values.max ?? '0') || !Number.isInteger(max) || max < 1 || max > hardMaxTenants)
    refuse(`--max must be a whole number from 1 to ${hardMaxTenants}.`);
  if (command === 'enable' && tenants.length > max)
    refuse(`${tenants.length} tenants exceed the cohort cap of ${max}.`);

  return { command, flags, tenants, apply: switches.has('apply'), max };
}

export type PlanRow = {
  flag: string;
  tenantId: string;
  action: 'create' | 'update' | 'unchanged';
  enabled: boolean;
};
export type Plan = {
  rows: PlanRow[];
  cohortAfter: Record<string, number>;
  status?: { flag: string; tenantId: string; enabled: boolean }[];
};

/** Reads current rules and works out what an enable or disable would change. */
export async function planCohort(
  db: pg.ClientBase,
  options: PilotOptions,
  allowed: readonly string[] = pilotFlags,
): Promise<Plan> {
  const known = (
    await db.query<{ key: string }>('SELECT key FROM feature_flags WHERE key = ANY($1)', [
      options.flags,
    ])
  ).rows.map((r) => r.key);
  const missing = options.flags.filter((f) => !known.includes(f) || !allowed.includes(f));
  if (missing.length)
    refuse(`Flag(s) not defined in this database: ${missing.join(', ')}. Apply migrations first.`);
  if (options.command === 'status') {
    const status = (
      await db.query<{ flag: string; tenantId: string; enabled: boolean }>(
        `SELECT flag_key AS flag,tenant_id::text AS "tenantId",enabled FROM feature_flag_rules
         WHERE flag_key = ANY($1) AND tenant_id IS NOT NULL AND role IS NULL
           AND ($2::uuid[] IS NULL OR tenant_id = ANY($2::uuid[]))
         ORDER BY flag_key,tenant_id`,
        [options.flags, options.tenants.length ? options.tenants : null],
      )
    ).rows;
    const cohortAfter: Record<string, number> = {};
    for (const flag of options.flags)
      cohortAfter[flag] = status.filter((s) => s.flag === flag && s.enabled).length;
    return { rows: [], cohortAfter, status };
  }
  const existingTenants = (
    await db.query<{ id: string }>(
      'SELECT id::text FROM organisations WHERE id = ANY($1::uuid[])',
      [options.tenants],
    )
  ).rows.map((r) => r.id);
  const absent = options.tenants.filter((t) => !existingTenants.includes(t));
  if (absent.length) refuse(`Unknown tenant id(s): ${absent.slice(0, 5).join(', ')}.`);

  const wanted = options.command === 'enable';
  const rules = (
    await db.query<{ flag: string; tenantId: string; enabled: boolean }>(
      `SELECT flag_key AS flag,tenant_id::text AS "tenantId",enabled FROM feature_flag_rules
       WHERE flag_key = ANY($1) AND tenant_id IS NOT NULL AND role IS NULL`,
      [options.flags],
    )
  ).rows;
  const rows: PlanRow[] = [];
  const cohortAfter: Record<string, number> = {};
  for (const flag of options.flags) {
    const current = new Map(
      rules.filter((r) => r.flag === flag).map((r) => [r.tenantId, r.enabled]),
    );
    for (const tenantId of options.tenants) {
      const now = current.get(tenantId);
      rows.push({
        flag,
        tenantId,
        enabled: wanted,
        action: now === undefined ? 'create' : now === wanted ? 'unchanged' : 'update',
      });
      current.set(tenantId, wanted);
    }
    cohortAfter[flag] = [...current.values()].filter(Boolean).length;
    if (wanted && cohortAfter[flag] > options.max)
      refuse(
        `Enabling would put ${cohortAfter[flag]} tenants in the ${flag} cohort, over the cap of ${options.max}.`,
      );
  }
  return { rows, cohortAfter };
}

/** Writes the changed rows in one transaction; unchanged rows are not touched. */
export async function applyPlan(db: pg.ClientBase, plan: Plan) {
  let written = 0;
  for (const row of plan.rows) {
    if (row.action === 'unchanged') continue;
    const result = await db.query(
      `INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,$3,NULL,$4)
       ON CONFLICT (flag_key,tenant_id,role) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=now()
       WHERE feature_flag_rules.enabled IS DISTINCT FROM EXCLUDED.enabled`,
      [randomUUID(), row.flag, row.tenantId, row.enabled],
    );
    written += result.rowCount ?? 0;
  }
  return written;
}

/** Plans, and with --apply writes, inside one transaction holding a pilot advisory lock. */
export async function runPilot(
  db: pg.ClientBase,
  options: PilotOptions,
  allowed: readonly string[] = pilotFlags,
) {
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(7934613)');
    const plan = await planCohort(db, options, allowed);
    const written = options.apply && options.command !== 'status' ? await applyPlan(db, plan) : 0;
    await db.query(options.apply ? 'COMMIT' : 'ROLLBACK');
    return { plan, written };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

export function summary(options: PilotOptions, plan: Plan, written: number) {
  const lines: string[] = [];
  if (options.command === 'status') {
    for (const s of plan.status ?? [])
      lines.push(`${s.flag}  ${s.tenantId}  ${s.enabled ? 'on' : 'off'}`);
  } else {
    lines.push(
      options.apply
        ? `APPLIED ${options.command}: ${written} rule(s) written.`
        : `DRY RUN ${options.command}: nothing written. Re-run with --apply to write.`,
    );
    for (const row of plan.rows)
      lines.push(
        `  ${row.action.padEnd(9)} ${row.flag}  ${row.tenantId}  -> ${row.enabled ? 'on' : 'off'}`,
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
