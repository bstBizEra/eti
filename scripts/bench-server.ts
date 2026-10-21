import { parentPort, workerData } from 'node:worker_threads';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (
  !parentPort ||
  workerData !== 'http://127.0.0.1:5180' ||
  process.env.NODE_ENV !== 'test' ||
  !target ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
)
  throw new Error('Benchmark API requires a local disposable synthetic database.');
const app = await createApp({ ...loadConfig(), origin: workerData as string, devLogin: true });
await app.listen(0, '127.0.0.1');
parentPort!.postMessage({ port: (app.getHttpServer().address() as { port: number }).port });
