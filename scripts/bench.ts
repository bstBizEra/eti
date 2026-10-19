import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (
  process.env.NODE_ENV !== 'test' ||
  !target ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
)
  throw new Error('Benchmark requires a local disposable synthetic database.');
const rate = Number(process.argv[3]),
  seconds = Number(process.argv[4]);
if (
  process.argv.length !== 5 ||
  process.argv[2] !== 'bench' ||
  !Number.isInteger(rate) ||
  rate < 1 ||
  rate > 90 ||
  !Number.isInteger(seconds) ||
  seconds < 1 ||
  seconds > 900
)
  throw new Error('Benchmark requires integer requests/second (1-90) and seconds (1-900).');

const origin = 'http://127.0.0.1:5180';
const server = new Worker(new URL('./bench-server.ts', import.meta.url), { workerData: origin });
try {
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Benchmark API did not start in 10 seconds.')),
      10000,
    );
    server.once('message', (value: { port: number }) => {
      clearTimeout(timer);
      resolve(value.port);
    });
    server.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Benchmark API worker stopped during startup: ${code}`));
    });
  });
  console.log(JSON.stringify({ event: 'bench.server.ready', port }));
  const base = `http://127.0.0.1:${port}/api/v1`;
  const login = await fetch(`${base}/auth/dev`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ userId: '00000000-0000-4000-8000-000000000001' }),
    signal: AbortSignal.timeout(15000),
  });
  if (login.status !== 201) throw new Error(`Synthetic login failed: ${login.status}`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Synthetic login did not issue a session cookie.');
  const { csrf } = (await login.json()) as { csrf: string };
  const payload = () => ({
    kind: 'individual',
    destination: 'Synthetic benchmark destination',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    travellers: [
      {
        name: 'Synthetic Benchmark Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-${randomUUID().slice(0, 8)}`,
      },
    ],
    itinerary: [],
  });
  const request = (write: boolean) =>
    fetch(`${base}/cases${write ? '' : '/page'}`, {
      method: write ? 'POST' : 'GET',
      signal: AbortSignal.timeout(15000),
      headers: {
        Cookie: cookie,
        ...(write
          ? {
              'Content-Type': 'application/json',
              Origin: origin,
              'X-CSRF-Token': csrf,
            }
          : {}),
      },
      ...(write ? { body: JSON.stringify(payload()) } : {}),
    });
  for (let i = 0; i < 20; i++) {
    const seeded = await request(true);
    if (seeded.status !== 201) throw new Error(`Synthetic warm-up failed: ${seeded.status}`);
    await seeded.arrayBuffer();
  }
  const times = { read: [] as number[], write: [] as number[] },
    failures = { read: 0, write: 0 },
    inflight = new Set<Promise<void>>();
  let lateSlots = 0,
    capacitySlots = 0,
    maxScheduleLagMs = 0;
  const planned = rate * seconds,
    start = performance.now();
  for (let window = 0; window < seconds * 20; window++) {
    if (process.exitCode) throw new Error('Benchmark interrupted.');
    const scheduled = start + window * 50;
    const wait = scheduled - performance.now();
    if (wait > 0) await delay(wait);
    const lag = performance.now() - scheduled;
    maxScheduleLagMs = Math.max(maxScheduleLagMs, lag);
    const first = Math.floor((window * rate) / 20),
      last = Math.floor(((window + 1) * rate) / 20);
    // shortcut: 50 ms arrival windows avoid coarse Windows timers; use a separate load host for staging proof.
    if (lag >= 50) {
      lateSlots += last - first;
      continue;
    }
    for (let i = first; i < last; i++) {
      if (inflight.size >= 100) {
        capacitySlots++;
        continue;
      }
      const kind = i % 4 === 0 ? 'write' : 'read';
      const task = (async () => {
        const began = performance.now();
        try {
          const response = await request(kind === 'write');
          await response.arrayBuffer();
          if (response.status !== (kind === 'write' ? 201 : 200)) failures[kind]++;
          else times[kind].push(performance.now() - began);
        } catch {
          failures[kind]++;
        }
      })();
      inflight.add(task);
      void task.finally(() => inflight.delete(task));
    }
  }
  await Promise.all(inflight);
  const elapsedSeconds = (performance.now() - start) / 1000;
  const p95 = (values: number[]) =>
    values.length
      ? Math.round(values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1])
      : null;
  const completed = times.read.length + times.write.length + failures.read + failures.write;
  const skipped = lateSlots + capacitySlots;
  if (completed + skipped !== planned)
    throw new Error('Benchmark request accounting is incomplete.');
  console.log(
    JSON.stringify({
      environment:
        'isolated local synthetic HTTP, separate API worker; no gateway or partner calls',
      workload: '50 ms arrivals: 75% customer list reads, 25% draft creates; no quote or import',
      requestedRps: rate,
      planned,
      elapsedSeconds: Math.round(elapsedSeconds * 100) / 100,
      achievedRps: Math.round((completed / elapsedSeconds) * 100) / 100,
      completed,
      skipped,
      lateSlots,
      capacitySlots,
      maxScheduleLagMs: Math.round(maxScheduleLagMs),
      successes: { read: times.read.length, write: times.write.length },
      failures,
      p95Ms: { read: p95(times.read), write: p95(times.write) },
    }),
  );
  if (skipped || failures.read || failures.write) process.exitCode = 1;
} finally {
  await server.terminate();
}
