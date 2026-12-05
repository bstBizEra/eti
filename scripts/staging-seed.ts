// Synthetic staging tenants and memberships (ADR-049). Staging runs NODE_ENV=production, so the
// development seed (scripts/database.ts) and its demonstration catalogue are refused there; this
// script gives the staging operator a few clearly labelled synthetic organisations to sign in to
// and to name as a release cohort. It never touches feature flags, rules, cases or money.
//
//   ETRAVEL_ENVIRONMENT=staging DATABASE_URL=<migrator URL, sslmode=verify-full> \
//     npm run staging:seed -- organisations
//   ETRAVEL_ENVIRONMENT=staging OIDC_ISSUER=<staging issuer> DATABASE_URL=<migrator URL> \
//     npm run staging:seed -- grant --subject <OIDC sub> --tenant operations --role admin
//
// `grant` needs the person to have signed in to staging once (the OIDC callback creates the
// user row); it adds a membership in one of the synthetic organisations below only.
import 'dotenv/config';
import pg from 'pg';

export class StagingSeedRefused extends Error {}

/** Fixed ids so the cohort file and runbook stay stable; the 9xx range is unused elsewhere. */
export const syntheticStagingOrganisations = [
  {
    key: 'operations',
    id: '00000000-0000-4000-8000-000000000901',
    kind: 'operations',
    name: 'SYNTHETIC STAGING · eTravel operations (no real data)',
  },
  {
    key: 'traveller',
    id: '00000000-0000-4000-8000-000000000902',
    kind: 'individual',
    name: 'SYNTHETIC STAGING · traveller workspace (no real data)',
  },
  {
    key: 'operator',
    id: '00000000-0000-4000-8000-000000000903',
    kind: 'operator',
    name: 'SYNTHETIC STAGING · tour operator (no real data)',
  },
] as const;

const grantRoles = ['customer', 'preparer', 'submitter', 'admin', 'staff', 'finance'] as const;

/** Returns why this environment must not be seeded, or null for the staging database. */
export function stagingSeedRefusal(env: NodeJS.ProcessEnv): string | null {
  if (env.ETRAVEL_ENVIRONMENT !== 'staging')
    return 'Staging seed runs only with ETRAVEL_ENVIRONMENT=staging.';
  if (!env.DATABASE_URL) return 'DATABASE_URL (staging migrator identity) is required.';
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    return 'DATABASE_URL is not a URL.';
  }
  if (['127.0.0.1', 'localhost'].includes(url.hostname))
    return 'Staging seed refuses a local database; use npm run db:setup locally.';
  if (url.pathname !== '/etravel') return 'Staging seed expects the etravel database.';
  if (url.searchParams.get('sslmode') !== 'verify-full' || !url.searchParams.get('sslrootcert'))
    return 'Staging DATABASE_URL needs sslmode=verify-full and sslrootcert.';
  return null;
}

export type SeedCommand =
  | { command: 'organisations' }
  | { command: 'grant'; subject: string; tenant: string; role: (typeof grantRoles)[number] };

export function parseSeedArgs(argv: string[]): SeedCommand {
  const [command, ...rest] = argv;
  if (command === 'organisations' && rest.length === 0) return { command };
  if (command !== 'grant')
    throw new StagingSeedRefused(
      'Usage: staging:seed -- organisations | grant --subject <sub> --tenant <key> --role <role>',
    );
  const values: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = /^--(subject|tenant|role)$/.exec(rest[i])?.[1];
    if (!name || rest[i + 1] === undefined || name in values)
      throw new StagingSeedRefused(`Unexpected argument "${rest[i]}".`);
    values[name] = rest[i + 1];
  }
  const tenant = syntheticStagingOrganisations.find((o) => o.key === values.tenant);
  if (!tenant)
    throw new StagingSeedRefused(
      `--tenant must be one of ${syntheticStagingOrganisations.map((o) => o.key).join(', ')}.`,
    );
  if (!(grantRoles as readonly string[]).includes(values.role))
    throw new StagingSeedRefused(`--role must be one of ${grantRoles.join(', ')}.`);
  if (!values.subject || values.subject.length > 255)
    throw new StagingSeedRefused('--subject must be the OIDC subject (1-255 characters).');
  return {
    command,
    subject: values.subject,
    tenant: tenant.key,
    role: values.role as (typeof grantRoles)[number],
  };
}

/** Idempotent: inserts the synthetic organisations; existing rows are left as they are. */
export async function seedOrganisations(db: pg.ClientBase) {
  let created = 0;
  for (const o of syntheticStagingOrganisations)
    created +=
      (
        await db.query(
          'INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3) ON CONFLICT (id) DO NOTHING',
          [o.id, o.name, o.kind],
        )
      ).rowCount ?? 0;
  return created;
}

/** Adds (or reactivates) one membership in a synthetic staging organisation. */
export async function grantMembership(
  db: pg.ClientBase,
  issuer: string,
  grant: Extract<SeedCommand, { command: 'grant' }>,
) {
  const tenant = syntheticStagingOrganisations.find((o) => o.key === grant.tenant)!;
  const user = (
    await db.query<{ id: string }>('SELECT id FROM users WHERE issuer=$1 AND subject=$2', [
      issuer,
      grant.subject,
    ])
  ).rows[0];
  if (!user)
    throw new StagingSeedRefused(
      'No user with that OIDC subject; sign in to staging once, then grant.',
    );
  const org = await db.query('SELECT 1 FROM organisations WHERE id=$1', [tenant.id]);
  if (!org.rowCount) throw new StagingSeedRefused('Run `organisations` first.');
  await db.query(
    `INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)
     ON CONFLICT (user_id,tenant_id) DO UPDATE SET role=EXCLUDED.role,active=true`,
    [user.id, tenant.id, grant.role],
  );
}

async function main() {
  const refusal = stagingSeedRefusal(process.env);
  if (refusal) throw new StagingSeedRefused(refusal);
  const command = parseSeedArgs(process.argv.slice(2));
  if (command.command === 'grant' && !process.env.OIDC_ISSUER?.startsWith('https://'))
    throw new StagingSeedRefused('grant needs OIDC_ISSUER (the staging issuer, https).');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (command.command === 'organisations') {
      const created = await seedOrganisations(client);
      console.log(
        `Synthetic staging organisations: ${created} created, ${syntheticStagingOrganisations.length - created} already present.`,
      );
    } else {
      await grantMembership(client, process.env.OIDC_ISSUER!, command);
      console.log(`Granted ${command.role} in the synthetic ${command.tenant} organisation.`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
