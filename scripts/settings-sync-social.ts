/**
 * Hands the APPROVED social sign-in settings (Admin Settings, ADR-061) to the traveller sign-in
 * broker. The broker's blueprint reads each source's OAuth client from environment variables
 * (TRAVELLER_<PROVIDER>_CLIENT_ID / _CLIENT_SECRET, infra/identity/traveller-blueprints), and
 * authentik re-applies a blueprint when an !Env value it reads changes. So this command writes
 * those variables into the broker's gitignored env file; restarting the broker applies them.
 *
 *   npm run identity:sync-social                     # dry run: what would change (no values)
 *   npm run identity:sync-social -- --apply          # write infra/identity/.env
 *   npm run identity:sync-social -- --apply --env-file /run/secrets/traveller-broker.env
 *
 * Runs as the operations identity (DATABASE_URL owner) with DATA_ENCRYPTION_KEY: the only
 * place secret ciphertext is ever read and decrypted. Secrets are never printed. A provider
 * is written only when both its client ID and secret are approved; the release flag
 * `traveller.signin.<provider>` still decides whether travellers see it (ADR-046).
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { decrypt } from '../server/domain.js';
import { secretAad } from '../server/settings.js';
import {
  signinProviderIds,
  signinProvidersSchema,
  type SigninProviderId,
  type SigninProviders,
} from '../shared/settings.js';
import { brokerEnvPath } from './identity-broker.js';

export const envKeys = (p: SigninProviderId) => ({
  id: `TRAVELLER_${p.toUpperCase()}_CLIENT_ID`,
  secret: `TRAVELLER_${p.toUpperCase()}_CLIENT_SECRET`,
});

export type ProviderPlan = {
  provider: SigninProviderId;
  status: 'write' | 'missing_client_id' | 'missing_secret';
};

/** The env values to write and, per provider, why it is or is not written. */
export function envFromSettings(
  body: SigninProviders,
  secrets: Partial<Record<string, string>>,
): { values: Record<string, string>; plan: ProviderPlan[] } {
  const parsed = signinProvidersSchema.parse(body);
  const values: Record<string, string> = {};
  const plan: ProviderPlan[] = [];
  for (const provider of signinProviderIds) {
    const clientId = parsed.providers[provider].clientId;
    const secret = secrets[`${provider}.client_secret`];
    if (!clientId) plan.push({ provider, status: 'missing_client_id' });
    else if (!secret) plan.push({ provider, status: 'missing_secret' });
    else {
      const keys = envKeys(provider);
      values[keys.id] = clientId;
      values[keys.secret] = secret;
      plan.push({ provider, status: 'write' });
    }
  }
  if (plan.some((p) => p.provider === 'microsoft' && p.status === 'write'))
    values.TRAVELLER_MICROSOFT_AUDIENCE = parsed.providers.microsoft.audience;
  return { values, plan };
}

/** A .env value compose reads literally: bare when URL-safe, else single-quoted. */
export function envValue(value: string) {
  if (/[\r\n']/.test(value))
    throw new Error('A value with a quote or line break cannot be written.');
  return /^[A-Za-z0-9._~+/=:@-]+$/.test(value) ? value : `'${value}'`;
}

/**
 * Replaces the given keys in an env file's text, appending the ones it lacks, and keeps every
 * other line. Returns the new text and the keys whose value changed.
 */
export function mergeEnv(text: string, values: Record<string, string>) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const changed: string[] = [];
  const seen = new Set<string>();
  const out = lines.map((line) => {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m || !(m[1] in values)) return line;
    seen.add(m[1]);
    const next = `${m[1]}=${envValue(values[m[1]])}`;
    if (next !== line) changed.push(m[1]);
    return next;
  });
  for (const [key, value] of Object.entries(values))
    if (!seen.has(key)) {
      out.push(`${key}=${envValue(value)}`);
      changed.push(key);
    }
  return { text: out.join('\n') + '\n', changed };
}

/** The publisher's approved signin_providers version and its decrypted secrets. */
export async function readApproved(pool: pg.Pool, key: string) {
  const row = (
    await pool.query<{ id: string; tenant_id: string; version: number; body: unknown }>(
      `SELECT v.id,v.tenant_id,v.version,v.body FROM setting_versions v
       JOIN rules_publisher p ON p.tenant_id=v.tenant_id
       WHERE v.section='signin_providers' AND v.status='approved'`,
    )
  ).rows[0];
  if (!row) return null;
  const secrets: Record<string, string> = {};
  for (const s of (
    await pool.query<{ name: string; cipher: string }>(
      'SELECT name,cipher FROM setting_secrets WHERE version_id=$1',
      [row.id],
    )
  ).rows)
    secrets[s.name] = decrypt<string>(s.cipher, secretAad(row.tenant_id, s.name), key);
  return {
    version: row.version,
    body: signinProvidersSchema.parse(row.body),
    secrets,
  };
}

/** Refuses an env file inside the repository unless Git ignores it. */
function assertNotTracked(file: string) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const abs = path.resolve(file);
  if (!abs.startsWith(root + path.sep)) return;
  try {
    execFileSync('git', ['check-ignore', '-q', abs], { cwd: root, stdio: 'ignore' });
  } catch {
    throw new Error(
      `${file} is inside the repository and not ignored by Git: refusing to write secrets there.`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const fileArg = args.indexOf('--env-file');
  const envFile = fileArg >= 0 ? args[fileArg + 1] : brokerEnvPath;
  if (!envFile || args.some((a) => !['--apply', '--env-file', envFile].includes(a)))
    throw new Error('Usage: identity:sync-social [--apply] [--env-file <path>]');
  const key = process.env.DATA_ENCRYPTION_KEY ?? '';
  if (!process.env.DATABASE_URL || Buffer.from(key, 'base64').length !== 32)
    throw new Error('DATABASE_URL and a 32-byte base64 DATA_ENCRYPTION_KEY are required.');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const approved = await readApproved(pool, key);
    if (!approved) {
      console.log('No approved sign-in provider settings yet. Nothing to do.');
      return;
    }
    const { values, plan } = envFromSettings(approved.body, approved.secrets);
    console.log(`Approved sign-in providers version ${approved.version}:`);
    for (const p of plan)
      console.log(
        `  ${p.provider.padEnd(10)} ${
          p.status === 'write'
            ? `client ID ${approved.body.providers[p.provider].clientId}, secret set`
            : p.status === 'missing_client_id'
              ? 'skipped: no client ID'
              : 'skipped: no client secret'
        }`,
      );
    const current = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
    const merged = mergeEnv(current, values);
    if (!merged.changed.length) {
      console.log(`${envFile} is up to date.`);
      return;
    }
    console.log(
      `Variables that ${apply ? 'change' : 'would change'}: ${merged.changed.join(', ')}`,
    );
    if (!apply) {
      console.log('Dry run. Add --apply to write them.');
      return;
    }
    assertNotTracked(envFile);
    writeFileSync(envFile, merged.text, { mode: 0o600 });
    chmodSync(envFile, 0o600);
    console.log(
      `Wrote ${envFile}. Restart the traveller broker so authentik re-applies its blueprint:\n  docker compose -f infra/identity/compose.yaml up -d`,
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
