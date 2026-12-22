import 'dotenv/config';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { loadConfig } from '../server/config.js';
import { brokerCaPath } from './identity-broker.js';

const mode = process.argv[2];
if (!['api', 'browser', 'bench', 'restore', 'lighthouse', 'identity', 'easypos'].includes(mode))
  throw new Error('Choose api, browser, bench, restore, lighthouse, identity or easypos.');
if (
  mode === 'bench' &&
  (process.argv.length !== 5 ||
    ![process.argv[3], process.argv[4]].every((value) => /^\d+$/.test(value)) ||
    !Number.isInteger(Number(process.argv[3])) ||
    !Number.isInteger(Number(process.argv[4])) ||
    Number(process.argv[3]) < 1 ||
    Number(process.argv[3]) > 90 ||
    Number(process.argv[4]) < 1 ||
    Number(process.argv[4]) > 900)
)
  throw new Error('Benchmark requires integer requests/second (1-90) and seconds (1-900).');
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
  ...(mode === 'lighthouse' ? { PORT: '4183', APP_ORIGIN: 'http://127.0.0.1:4174' } : {}),
  // ADR-050 local broker proof: Node trusts the broker's local CA only in this child process.
  ...(mode === 'identity' ? { NODE_EXTRA_CA_CERTS: brokerCaPath } : {}),
};
let activeChild: ChildProcess | undefined,
  interrupted = 0;
const onSignal = (code: number) => {
  interrupted = code;
  activeChild?.kill();
  process.exitCode = code;
};
const onInterrupt = () => onSignal(130),
  onTerminate = () => onSignal(143);
if (mode === 'bench' || mode === 'restore' || mode === 'easypos') {
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
}
const run = (args: string[]) =>
  new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
    activeChild = child;
    child.once('error', (error) => {
      activeChild = undefined;
      reject(error);
    });
    child.once('exit', (code) => {
      activeChild = undefined;
      resolve(code ?? 1);
    });
  });
let created = false;
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  if (!interrupted) {
    if (mode === 'browser') {
      const { seedLegacyBrowser } = await import('../tests/browser/legacy.fixture.js');
      await seedLegacyBrowser(target.href, loadConfig().key);
    }
    const seeded = await run(['--import', 'tsx', 'scripts/database.ts', 'seed']);
    if (seeded || interrupted) process.exitCode = interrupted || seeded;
    else if (mode === 'bench') {
      process.env.DATABASE_URL = target.href;
      process.env.NODE_ENV = 'test';
      process.env.DEV_LOGIN = 'true';
      await import('./bench.js');
    } else if (mode === 'restore') {
      process.env.DATABASE_URL = target.href;
      process.env.NODE_ENV = 'test';
      process.env.DEV_LOGIN = 'true';
      await import('./restore-drill.js');
    } else if (mode === 'easypos') {
      // Not a check: eTravel and the mock gateway, to click through on a database of their own.
      // The screens the walk-through needs are off by default.
      const sandbox = new pg.Client({ connectionString: target.href });
      await sandbox.connect();
      await sandbox.query(
        "UPDATE feature_flags SET default_enabled=true WHERE key IN ('traveller.app','admin.console','finance.console','agency.workspace','group.checkout','teletour.v2','insurer.workspace')",
      );
      await sandbox.end();
      process.exitCode = await run([
        '--import',
        'tsx',
        'scripts/mock-easypos.ts',
        '--with-etravel',
      ]);
    } else
      process.exitCode = await run(
        mode === 'lighthouse'
          ? ['--import', 'tsx', 'scripts/lighthouse.ts']
          : mode === 'identity'
            ? ['--import', 'tsx', 'scripts/identity-proof.ts']
            : mode === 'api'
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
  }
} finally {
  // Only the freshly created, validated disposable database can reach this cleanup.
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin.end();
  if (mode === 'bench' || mode === 'restore' || mode === 'easypos') {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  }
  if (interrupted) process.exitCode = interrupted;
}
