import 'dotenv/config';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';

const mode = process.argv[2];
if (!['api', 'browser'].includes(mode)) throw new Error('Choose api or browser checks.');
if (process.env.NODE_ENV === 'production' || !process.env.DATABASE_URL)
  throw new Error('Checks require a local development database server.');
const source = new URL(process.env.DATABASE_URL);
if (!['127.0.0.1', 'localhost'].includes(source.hostname))
  throw new Error('Disposable checks are restricted to a local database server.');
const name = `etravel_check_${process.pid}_${randomBytes(5).toString('hex')}`;
if (!/^etravel_check_\d+_[0-9a-f]+$/.test(name)) throw new Error('Invalid disposable name.');
const adminUrl = new URL(source);
adminUrl.pathname = '/postgres';
const admin = new pg.Pool({ connectionString: adminUrl.href });
const target = new URL(source);
target.pathname = '/' + name;
const env = {
  ...process.env,
  DATABASE_URL: target.href,
  NODE_ENV: 'test',
  DEV_LOGIN: 'true',
  ...(mode === 'browser' ? { PORT: '4182', APP_ORIGIN: 'http://127.0.0.1:5182' } : {}),
};
const run = (args: string[]) =>
  new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
let created = false;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  const seeded = await run(['--import', 'tsx', 'scripts/database.ts', 'seed']);
  if (seeded) process.exitCode = seeded;
  else
    process.exitCode = await run(
      mode === 'api'
        ? [
            '--import',
            'tsx',
            '--test',
            ...readdirSync('tests')
              .filter((file) => file.endsWith('.test.ts'))
              .map((file) => 'tests/' + file),
          ]
        : ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(3)],
    );
} finally {
  // Only the freshly created, validated disposable database can reach this cleanup.
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin.end();
}
