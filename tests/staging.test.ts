// Staging environment as code (ADR-049): deploy workflow triggers, placeholder-only tfvars,
// seed guards and the staging restore-drill guard. No cloud call is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import pg from 'pg';
import { loadConfig } from '../server/config.js';
import { easyposProductionHosts } from '../server/easypos.js';
import {
  StagingSeedRefused,
  grantMembership,
  parseSeedArgs,
  seedOrganisations,
  stagingSeedRefusal,
  syntheticStagingOrganisations,
} from '../scripts/staging-seed.js';

const read = (path: string) => readFileSync(path, 'utf8');
const workflow = read('.github/workflows/staging-deploy.yml');
const runbook = (() => {
  const doc = read('docs/ENGINEERING.md');
  const start = doc.indexOf('### Staging (ADR-049)');
  assert.ok(start >= 0, 'docs/ENGINEERING.md needs the "Staging (ADR-049)" section');
  const next = doc.indexOf('\n### ', start + 5);
  return doc.slice(start, next < 0 ? undefined : next);
})();

/** Top-level `on:` block of a workflow, as the keys directly under it. */
function triggers(yaml: string) {
  const lines = yaml.split('\n');
  const start = lines.findIndex((l) => /^on:\s*$/.test(l));
  assert.ok(start >= 0, 'workflow has a block-style on:');
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const key = /^ {2}([A-Za-z_]+):/.exec(line)?.[1];
    if (key) keys.push(key);
  }
  return keys;
}

test('staging deploy runs only on manual dispatch from main, behind the staging environment', () => {
  assert.deepEqual(triggers(workflow), ['workflow_dispatch']);
  assert.doesNotMatch(workflow, /^\s*(push|pull_request|pull_request_target|schedule):/m);
  assert.match(workflow, /^\s+environment: staging\s*$/m);
  assert.match(workflow, /github\.ref != 'refs\/heads\/main'/);
  assert.match(workflow, /--build-arg GIT_SHA=/);
  // S11 (ADR-097): the commit is checked on the token-protected metrics endpoint, not on the
  // public /health/live.
  assert.match(workflow, /has\("gitSha"\) \| not/);
  assert.match(workflow, /Authorization: Bearer \$METRICS_TOKEN/);
  assert.match(workflow, /etravel_build_info\\\{\.\*git_sha=/);
  assert.match(workflow, /\/api\/v1\/health\/ready/);
  // Every other workflow keeps its own triggers; only this one deploys and it is manual.
  for (const file of readdirSync('.github/workflows'))
    if (file !== 'staging-deploy.yml')
      assert.doesNotMatch(read(`.github/workflows/${file}`), /digitalocean|STAGING_/i);
});

test('every secret and variable the workflow reads is documented in the staging runbook', () => {
  const names = new Set(
    [...workflow.matchAll(/\$\{\{\s*(?:secrets|vars)\.([A-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]),
  );
  assert.ok(names.has('DIGITALOCEAN_ACCESS_TOKEN'));
  for (const name of names) assert.ok(runbook.includes(`\`${name}\``), `${name} undocumented`);
});

test('terraform example holds placeholders only and every account-bound variable has no default', () => {
  const example = read('infra/staging/terraform.tfvars.example');
  const variables = read('infra/staging/variables.tf');
  // No DigitalOcean token, long hex/base64 secret, real address or real-looking domain.
  assert.doesNotMatch(example, /dop_v1_|do[or]_v1_/);
  assert.doesNotMatch(example, /[0-9a-f]{32,}/i);
  assert.doesNotMatch(example, /[A-Za-z0-9+/]{40,}={0,2}/);
  for (const [, ip] of example.matchAll(/(\d{1,3}(?:\.\d{1,3}){3})/g))
    assert.match(ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\./, `${ip} is not a documentation IP`);
  for (const [, host] of example.matchAll(/([a-z0-9.-]+\.[a-z]{2,})(?=["/])/g))
    assert.match(host, /\.(invalid|example)$|^example\.invalid$/, `${host} is not a reserved name`);
  for (const [, email] of example.matchAll(/([^\s"@]+@[^\s"]+)/g))
    assert.match(email, /@example\.invalid$/);

  const blocks = [...variables.matchAll(/variable "([a-z_]+)" \{([\s\S]*?)\n\}/g)];
  assert.ok(blocks.length > 10);
  const required = blocks.filter(([, , body]) => !/\bdefault\s*=/.test(body)).map(([, n]) => n);
  for (const name of [
    'do_token',
    'registry_name',
    'staging_domain',
    'alert_emails',
    'operator_cidrs',
    'oidc_client_secret',
    'migrator_db_password',
    'runtime_db_password',
    'data_encryption_key',
    'metrics_token',
  ])
    assert.ok(required.includes(name), `${name} must have no default`);
  for (const name of required)
    assert.match(example, new RegExp(`^${name}\\s*=`, 'm'), `${name} missing from example`);
  for (const [, name, body] of blocks)
    if (/token|password|secret|key$/.test(name) && name !== 'image_repository')
      assert.match(body, /sensitive\s*=\s*true/, `${name} must be sensitive`);

  const ignore = read('.gitignore');
  for (const pattern of ['*.tfstate', '*.tfvars', '!*.tfvars.example', '.terraform/'])
    assert.ok(ignore.split('\n').includes(pattern), `.gitignore lacks ${pattern}`);
  const main = read('infra/staging/main.tf');
  assert.match(main, /version\s*=\s*"17"/);
  assert.match(main, /key\s*=\s*"NODE_ENV"\s*\n\s*value\s*=\s*"production"/);
  assert.match(main, /key\s*=\s*"ETRAVEL_ENVIRONMENT"\s*\n\s*value\s*=\s*"staging"/);
  assert.match(main, /key\s*=\s*"DEV_LOGIN"\s*\n\s*value\s*=\s*"false"/);
  assert.match(main, /sslmode=verify-full/);
  assert.match(main, /kind\s*=\s*"PRE_DEPLOY"/);
  assert.doesNotMatch(main, /ETRAVEL_LIVE_INTEGRATIONS"|_CONTRACT_REF"/);
  // ADR-108: the partner test is off unless the operator turns it on, and never names the real gateway.
  assert.match(variables, /variable "partner_test" \{[^}]*default\s*=\s*false/);
  assert.match(example, /^partner_test\s*=\s*false/m);
  assert.match(main, /STAGING_PARTNER_TEST = "true" \} : k => v if var\.partner_test/);
  for (const host of easyposProductionHosts)
    assert.equal((main + example).split(host).length, 1, `${host} must not be configured`);
  assert.match(read('infra/staging/versions.tf'), /version\s*=\s*"~> \d+\.\d+"/);
});

test('staging seed refuses every environment except the staging database over verified TLS', () => {
  const good = {
    ETRAVEL_ENVIRONMENT: 'staging',
    DATABASE_URL:
      'postgresql://eti_migrator:x@db.example.invalid:25060/etravel?sslmode=verify-full&sslrootcert=/tmp/ca.crt',
  };
  assert.equal(stagingSeedRefusal(good), null);
  for (const env of [
    { ...good, ETRAVEL_ENVIRONMENT: 'production' },
    { ...good, ETRAVEL_ENVIRONMENT: undefined },
    { ...good, DATABASE_URL: undefined },
    { ...good, DATABASE_URL: 'postgresql://u:p@127.0.0.1:55438/etravel?sslmode=verify-full' },
    { ...good, DATABASE_URL: good.DATABASE_URL.replace('/etravel?', '/defaultdb?') },
    { ...good, DATABASE_URL: good.DATABASE_URL.replace('verify-full', 'require') },
    { ...good, DATABASE_URL: good.DATABASE_URL.replace('&sslrootcert=/tmp/ca.crt', '') },
  ])
    assert.notEqual(stagingSeedRefusal(env), null, JSON.stringify(env));

  assert.deepEqual(parseSeedArgs(['organisations']), { command: 'organisations' });
  assert.deepEqual(
    parseSeedArgs(['grant', '--subject', 's1', '--tenant', 'operator', '--role', 'preparer']),
    {
      command: 'grant',
      subject: 's1',
      tenant: 'operator',
      role: 'preparer',
    },
  );
  for (const argv of [
    [],
    ['flags'],
    ['organisations', '--apply'],
    ['grant', '--subject', 's', '--tenant', 'ministry', '--role', 'customer'],
    ['grant', '--subject', 's', '--tenant', 'operator', '--role', 'tourism'],
    ['grant', '--tenant', 'operator', '--role', 'customer'],
  ])
    assert.throws(() => parseSeedArgs(argv), StagingSeedRefused, argv.join(' '));
});

test('staging seed writes only labelled synthetic organisations and is idempotent', async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['127.0.0.1', 'localhost'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  for (const o of syntheticStagingOrganisations) assert.match(o.name, /^SYNTHETIC STAGING · /);
  const client = new pg.Client({ connectionString: config.databaseUrl });
  await client.connect();
  const issuer = 'https://staging-issuer.invalid',
    subject = `synthetic-${randomUUID()}`,
    userId = randomUUID();
  try {
    await client.query('BEGIN');
    const first = await seedOrganisations(client);
    assert.equal(await seedOrganisations(client), 0);
    assert.ok(first === 0 || first === syntheticStagingOrganisations.length);
    await assert.rejects(
      grantMembership(client, issuer, {
        command: 'grant',
        subject,
        tenant: 'traveller',
        role: 'customer',
      }),
      StagingSeedRefused,
    );
    await client.query('INSERT INTO users(id,issuer,subject,name) VALUES($1,$2,$3,$4)', [
      userId,
      issuer,
      subject,
      'Synthetic staging tester',
    ]);
    await grantMembership(client, issuer, {
      command: 'grant',
      subject,
      tenant: 'traveller',
      role: 'customer',
    });
    await grantMembership(client, issuer, {
      command: 'grant',
      subject,
      tenant: 'traveller',
      role: 'customer',
    });
    const rows = (
      await client.query(
        'SELECT o.name,m.role,m.active FROM memberships m JOIN organisations o ON o.id=m.tenant_id WHERE m.user_id=$1',
        [userId],
      )
    ).rows;
    assert.deepEqual(rows, [
      { name: syntheticStagingOrganisations[1].name, role: 'customer', active: true },
    ]);
    const flagRules = await client.query(
      'SELECT 1 FROM feature_flag_rules WHERE tenant_id = ANY($1::uuid[])',
      [syntheticStagingOrganisations.map((o) => o.id)],
    );
    assert.equal(flagRules.rowCount, 0, 'the seed never writes flag rules');
  } finally {
    // Roll back so concurrent API tests never see these rows.
    await client.query('ROLLBACK');
    await client.end();
  }
});

test('staging seed and staging restore drill refuse before opening a connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const run = (script: string, env: Record<string, string>, args: string[] = []) =>
    promisify(execFile)(process.execPath, ['--import', 'tsx', script, ...args], {
      env: { ...process.env, ...env },
      windowsHide: true,
      timeout: 15000,
    });
  const stderr = (pattern: RegExp) => (error: unknown) =>
    pattern.test(String((error as { stderr: string }).stderr));
  try {
    const local = `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel`;
    await assert.rejects(
      run('scripts/staging-seed.ts', { ETRAVEL_ENVIRONMENT: 'staging', DATABASE_URL: local }, [
        'organisations',
      ]),
      stderr(/Staging seed refuses a local database/),
    );
    await assert.rejects(
      run('scripts/staging-seed.ts', { ETRAVEL_ENVIRONMENT: 'pilot-vte', DATABASE_URL: local }, [
        'organisations',
      ]),
      stderr(/only with ETRAVEL_ENVIRONMENT=staging/),
    );
    for (const env of [
      // Local host, wrong environment, missing verify-full: each refused.
      { NODE_ENV: 'development', ETRAVEL_ENVIRONMENT: 'staging', DATABASE_URL: local },
      {
        NODE_ENV: 'development',
        ETRAVEL_ENVIRONMENT: 'pilot-vte',
        DATABASE_URL: `postgresql://s:s@db.example.invalid:${port}/etravel?sslmode=verify-full&sslrootcert=/tmp/ca.crt`,
      },
      {
        NODE_ENV: 'development',
        ETRAVEL_ENVIRONMENT: 'staging',
        DATABASE_URL: `postgresql://s:s@db.example.invalid:${port}/etravel?sslmode=require`,
      },
    ])
      await assert.rejects(
        run('scripts/restore-drill.ts', { ...env, RESTORE_DRILL_TARGET: 'staging' }),
        stderr(/Staging restore drill requires ETRAVEL_ENVIRONMENT=staging/),
      );
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
