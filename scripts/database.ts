import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { config as dotenv } from 'dotenv';
import { migrate } from '../server/migrations.js';

const command = process.argv[2];
if (!['setup', 'migrate', 'seed', 'stop'].includes(command))
  throw new Error('Choose setup, migrate, seed or stop.');
if (command === 'seed') {
  const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
  if (
    process.env.NODE_ENV !== 'test' ||
    !target ||
    !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
  )
    throw new Error('Explicit seed requires NODE_ENV=test and a local disposable database.');
}
const local = resolve('.local');
const data = join(local, 'postgres');
const bin =
  process.env.PG_BIN ??
  (process.platform === 'win32' ? 'C:\\laragon\\bin\\postgresql\\postgresql-17.10\\bin' : '');
const executable = (name: string) =>
  bin ? join(bin, name + (process.platform === 'win32' ? '.exe' : '')) : name;
const run = (name: string, args: string[]) =>
  execFileSync(executable(name), args, { stdio: 'inherit', windowsHide: true });
if (command === 'stop') {
  if (existsSync(join(data, 'postmaster.pid')))
    run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  process.exit(0);
}
if (command === 'setup') {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Local setup is disabled in production.');
  mkdirSync(local, { recursive: true });
  if (!existsSync('.env')) {
    const password = randomBytes(24).toString('hex');
    writeFileSync(
      '.env',
      `PORT=4180\nAPP_ORIGIN=http://127.0.0.1:5180\nDATABASE_URL=postgresql://etravel_migrator:${password}@127.0.0.1:55438/etravel\nDATA_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\nDEV_LOGIN=true\n`,
    );
    dotenv({ override: true });
  }
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55438' || url.pathname !== '/etravel')
    throw new Error(
      'db:setup only operates on the isolated local database at 127.0.0.1:55438/etravel. Use db:migrate for a separately provisioned database.',
    );
  if (!existsSync(join(data, 'PG_VERSION'))) {
    const passwordFile = join(local, 'initial-password');
    writeFileSync(passwordFile, decodeURIComponent(url.password), { mode: 0o600 });
    try {
      run('initdb', [
        '-D',
        data,
        '-U',
        decodeURIComponent(url.username),
        '--pwfile=' + passwordFile,
        '-A',
        'scram-sha-256',
        '--encoding=UTF8',
        '--locale=C',
      ]);
    } finally {
      unlinkSync(passwordFile);
    }
  }
  if (!existsSync(join(data, 'postmaster.pid')))
    run('pg_ctl', [
      '-D',
      data,
      '-l',
      join(local, 'postgres.log'),
      '-o',
      '-h 127.0.0.1 -p 55438',
      '-w',
      'start',
    ]);
  const admin = new pg.Pool({ connectionString: new URL('postgres', url).href });
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname='etravel'")).rowCount)
    await admin.query('CREATE DATABASE etravel');
  await admin.end();
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await migrate(pool);
const client = await pool.connect();
try {
  console.log('Database migrations are applied.');
  if (command === 'setup' || command === 'seed') {
    await client.query('BEGIN');
    const seeds = [
      [
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000101',
        'customer',
        'Individual workspace',
        'individual',
        'Mali · traveller',
      ],
      [
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000102',
        'submitter',
        'Mekong Journeys',
        'operator',
        'Sone · tour operator',
      ],
      [
        '00000000-0000-4000-8000-000000000003',
        '00000000-0000-4000-8000-000000000103',
        'tourism',
        'Tourism review workspace',
        'agency',
        'Noy · tourism reviewer',
      ],
      [
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000104',
        'security',
        'Security review workspace',
        'agency',
        'Kham · security reviewer',
      ],
      [
        '00000000-0000-4000-8000-000000000005',
        '00000000-0000-4000-8000-000000000105',
        'submitter',
        'Independent Tours',
        'operator',
        'Vieng · unrelated operator',
      ],
      [
        '00000000-0000-4000-8000-000000000006',
        '00000000-0000-4000-8000-000000000106',
        'customer',
        'Second individual workspace',
        'individual',
        'Dao · unrelated traveller',
      ],
      [
        '00000000-0000-4000-8000-000000000007',
        '00000000-0000-4000-8000-000000000102',
        'preparer',
        'Mekong Journeys',
        'operator',
        'Phet · tour preparer',
      ],
      ...['A', 'B', 'C', 'D', 'E'].map((letter, index) => [
        `00000000-0000-4000-8000-${String(index + 8).padStart(12, '0')}`,
        `00000000-0000-4000-8000-${String(index + 201).padStart(12, '0')}`,
        'insurer',
        `Demo Insurer ${letter}`,
        'insurer',
        `Insurer ${letter} · demo portal`,
      ]),
    ];
    for (const [user, tenant, role, name, kind, display] of seeds) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        'INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [tenant, name, kind],
      );
      await client.query(
        'INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [user, tenant, role],
      );
    }
    await client.query(
      "INSERT INTO memberships(user_id,tenant_id,role) VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000102','preparer') ON CONFLICT DO NOTHING",
    );
    // Planned-portal officers (migration 014). They hold a jurisdiction but no case access.
    const officers = [
      [
        '00000000-0000-4000-8000-000000000013',
        '00000000-0000-4000-8000-000000000301',
        'gov_province',
        'Luang Prabang Provincial Tourism',
        'government',
        'Bounmy · province officer',
        'province',
        '6',
        'Louang Phabang',
        'lao-datamaps-6e9a38a-2026-06-05',
      ],
      [
        '00000000-0000-4000-8000-000000000014',
        '00000000-0000-4000-8000-000000000302',
        'border',
        'Boten Checkpoint',
        'government',
        'Khamla · border officer',
        'checkpoint',
        '20',
        'Boten',
        'lao-datamaps-6e9a38a-2026-06-06',
      ],
    ];
    for (const [user, tenant, role, name, kind, display, scope, code, label, version] of officers) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        'INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [tenant, name, kind],
      );
      await client.query(
        'INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [user, tenant, role],
      );
      await client.query(
        'INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [randomUUID(), user, tenant, scope, code, label, version],
      );
    }
    await client.query('COMMIT');
    console.log(
      'Synthetic local accounts are ready. No real policies or payment records were created.',
    );
  }
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
