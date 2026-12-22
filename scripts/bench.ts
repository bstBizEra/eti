import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import { benchmarkPageMatches, benchmarkRequest } from './bench-mix.js';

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
const actors = Array.from({ length: 100 }, () => ({
  userId: randomUUID(),
  tenantId: randomUUID(),
}));
const db = new pg.Pool({ connectionString: target.href });
let server: Worker | undefined;
try {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    for (const { userId, tenantId } of actors) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic load user')",
        [userId, userId],
      );
      await client.query(
        "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic load workspace','individual')",
        [tenantId],
      );
      await client.query(
        "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')",
        [userId, tenantId],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  server = new Worker(new URL('./bench-server.ts', import.meta.url), { workerData: origin });
  const runningServer = server;
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Benchmark API did not start in 10 seconds.')),
      10000,
    );
    runningServer.once('message', (value: { port: number }) => {
      clearTimeout(timer);
      resolve(value.port);
    });
    runningServer.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    runningServer.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Benchmark API worker stopped during startup: ${code}`));
    });
  });
  console.log(JSON.stringify({ event: 'bench.server.ready', port }));
  const base = `http://127.0.0.1:${port}/api/v1`;
  const sessions: { cookie: string; csrf: string }[] = [];
  for (const { userId } of actors) {
    const login = await fetch(`${base}/auth/dev`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ userId }),
      signal: AbortSignal.timeout(15000),
    });
    if (login.status !== 201) throw new Error(`Synthetic login failed: ${login.status}`);
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    if (!cookie) throw new Error('Synthetic login did not issue a session cookie.');
    const { csrf } = (await login.json()) as { csrf: string };
    sessions.push({ cookie, csrf });
  }
  // A month ahead, so the setup never fails on a trip in the past.
  const tripDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const payload = () => ({
    kind: 'individual',
    destination: 'Synthetic benchmark destination',
    startDate: tripDate,
    endDate: tripDate,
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
  const request = (
    kind: 'read' | 'write' | 'quote' | 'import',
    actorIndex: number,
    caseId?: string,
  ) =>
    fetch(
      `${base}/${kind === 'read' ? 'cases/page' : kind === 'quote' ? `cases/${caseId}/quotes` : kind === 'import' ? 'imports/preview' : 'cases'}`,
      {
        method: kind === 'read' ? 'GET' : 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Cookie: sessions[actorIndex].cookie,
          ...(kind !== 'read'
            ? {
                'Content-Type': 'application/json',
                Origin: origin,
                'X-CSRF-Token': sessions[actorIndex].csrf,
              }
            : {}),
        },
        ...(kind !== 'read'
          ? {
              body: JSON.stringify(
                kind === 'write'
                  ? payload()
                  : kind === 'quote'
                    ? { productId: 'gold-demo', insurerId: 'demo-a' }
                    : {
                        caseId,
                        sourceKind: 'csv',
                        csv: 'name,nationality,birthDate,documentNumber\nSynthetic Import,LA,1990-01-01,TEST-IMPORT',
                      },
              ),
            }
          : {}),
      },
    );
  const draftIds: string[] = [],
    quoteIds: string[] = [];
  for (let i = 0; i < sessions.length; i++) {
    const draft = await request('write', i);
    if (draft.status !== 201) throw new Error(`Synthetic draft setup failed: ${draft.status}`);
    draftIds.push(((await draft.json()) as { id: string }).id);
    const seeded = await request('write', i);
    if (seeded.status !== 201) throw new Error(`Synthetic quote setup failed: ${seeded.status}`);
    const { id, version } = (await seeded.json()) as { id: string; version: number };
    const submitted = await fetch(`${base}/cases/${id}/submit`, {
      method: 'POST',
      headers: {
        Cookie: sessions[i].cookie,
        'Content-Type': 'application/json',
        Origin: origin,
        'X-CSRF-Token': sessions[i].csrf,
      },
      body: JSON.stringify({
        expectedVersion: version,
        idempotencyKey: randomUUID(),
        attested: true,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (submitted.status !== 201)
      throw new Error(`Synthetic quote setup failed: ${submitted.status}`);
    await submitted.arrayBuffer();
    quoteIds.push(id);
  }
  const concurrentStarted = performance.now();
  let concurrentInFlight = 0,
    concurrentPeak = 0;
  const concurrentReads = await Promise.all(
    sessions.map(async (_, actorIndex) => {
      concurrentInFlight++;
      concurrentPeak = Math.max(concurrentPeak, concurrentInFlight);
      const began = performance.now();
      try {
        const response = await request('read', actorIndex);
        const page: unknown = await response.json();
        return {
          valid:
            response.status === 200 &&
            benchmarkPageMatches(page, draftIds[actorIndex], quoteIds[actorIndex]),
          ms: performance.now() - began,
        };
      } catch {
        return { valid: false, ms: performance.now() - began };
      } finally {
        concurrentInFlight--;
      }
    }),
  );
  if (
    concurrentPeak !== 100 ||
    concurrentInFlight !== 0 ||
    concurrentReads.some(({ valid }) => !valid)
  )
    throw new Error('100-session concurrent read or tenant-isolation probe failed.');
  const concurrentProbe = {
    sessions: concurrentReads.length,
    clientPeakInFlight: concurrentPeak,
    elapsedMs: Math.round(performance.now() - concurrentStarted),
    maxReadMs: Math.round(Math.max(...concurrentReads.map(({ ms }) => ms))),
  };
  const databaseStatsSql =
    'SELECT numbackends,xact_commit,xact_rollback,deadlocks,temp_bytes,pg_database_size(current_database()) AS bytes FROM pg_stat_database WHERE datname=current_database()';
  const dbStart = (await db.query(databaseStatsSql)).rows[0],
    cpuStart = process.cpuUsage();
  const times = {
      read: [] as number[],
      write: [] as number[],
      quote: [] as number[],
      import: [] as number[],
    },
    failures = { read: 0, write: 0, quote: 0, import: 0 },
    inflight = new Set<Promise<void>>(),
    usersTouched = new Set<number>(),
    successfulUsersByMinute = Array.from(
      { length: Math.floor(seconds / 60) },
      () => new Set<number>(),
    );
  let lateSlots = 0,
    capacitySlots = 0,
    maxScheduleLagMs = 0,
    peakInFlight = 0;
  const planned = rate * seconds,
    start = performance.now();
  const telemetry: {
      elapsedSeconds: number;
      cpuPercentOfCore: number;
      rssMb: number;
      dbObservedAtSeconds: number;
      dbQueryMs: number;
      dbConnections: number;
      dbBytes: number;
      dbCommits: number;
      dbRollbacks: number;
      dbDeadlocks: number;
      dbTempBytes: number;
    }[] = [],
    sampleTasks = new Set<Promise<void>>();
  let previousCpu = cpuStart,
    previousSampleAt = start,
    skippedSamples = 0,
    sampleError: unknown;
  // shortcut: process and database samples omit host saturation; use pilot observability for acceptance.
  const sample = () => {
    if (sampleTasks.size) {
      skippedSamples++;
      return;
    }
    const sampledAt = performance.now(),
      cpu = process.cpuUsage(previousCpu),
      rssMb = Math.round(process.memoryUsage().rss / 1048576),
      cpuPercentOfCore = ((cpu.user + cpu.system) / 1000 / (sampledAt - previousSampleAt)) * 100;
    previousCpu = process.cpuUsage();
    previousSampleAt = sampledAt;
    const task = db
      .query(databaseStatsSql)
      .then(({ rows }) => {
        const row = rows[0];
        if (!row) throw new Error('Benchmark database statistics are unavailable.');
        const dbObservedAt = performance.now();
        telemetry.push({
          elapsedSeconds: Math.round((sampledAt - start) / 1000),
          cpuPercentOfCore: Math.round(cpuPercentOfCore),
          rssMb,
          dbObservedAtSeconds: Math.round((dbObservedAt - start) / 1000),
          dbQueryMs: Math.round(dbObservedAt - sampledAt),
          dbConnections: Number(row.numbackends),
          dbBytes: Number(row.bytes),
          dbCommits: Number(row.xact_commit) - Number(dbStart.xact_commit),
          dbRollbacks: Number(row.xact_rollback) - Number(dbStart.xact_rollback),
          dbDeadlocks: Number(row.deadlocks) - Number(dbStart.deadlocks),
          dbTempBytes: Number(row.temp_bytes) - Number(dbStart.temp_bytes),
        });
      })
      .catch((error) => {
        sampleError = error;
      })
      .finally(() => {
        sampleTasks.delete(task);
      });
    sampleTasks.add(task);
  };
  const sampleTimer = setInterval(sample, 5000);
  try {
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
        const { kind, actorIndex } = benchmarkRequest(i, sessions.length),
          caseId = kind === 'quote' ? quoteIds[actorIndex] : draftIds[actorIndex];
        usersTouched.add(actorIndex);
        const task = (async () => {
          const began = performance.now();
          try {
            const response = await request(kind, actorIndex, caseId);
            await response.arrayBuffer();
            if (response.status !== (kind === 'read' ? 200 : 201)) failures[kind]++;
            else {
              times[kind].push(performance.now() - began);
              successfulUsersByMinute[Math.floor(window / 1200)]?.add(actorIndex);
            }
          } catch {
            failures[kind]++;
          }
        })();
        inflight.add(task);
        peakInFlight = Math.max(peakInFlight, inflight.size);
        void task.finally(() => inflight.delete(task));
      }
    }
    await Promise.all(inflight);
  } finally {
    clearInterval(sampleTimer);
    await Promise.all(sampleTasks);
  }
  if (performance.now() - previousSampleAt > 100 || !telemetry.length) {
    sample();
    await Promise.all(sampleTasks);
  }
  if (sampleError) throw sampleError;
  if (seconds >= 5 && !telemetry.length)
    throw new Error('Benchmark did not capture interval telemetry.');
  const elapsedSeconds = (performance.now() - start) / 1000;
  const p95 = (values: number[]) =>
    values.length
      ? Math.round(values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1])
      : null;
  const completed =
    Object.values(times).reduce((sum, values) => sum + values.length, 0) +
    Object.values(failures).reduce((sum, count) => sum + count, 0);
  const skipped = lateSlots + capacitySlots;
  if (completed + skipped !== planned)
    throw new Error('Benchmark request accounting is incomplete.');
  const cpu = process.cpuUsage(cpuStart),
    dbEnd = (await db.query(databaseStatsSql)).rows[0];
  console.log(
    JSON.stringify({
      environment:
        'isolated local synthetic HTTP, 100 customer sessions and tenant contexts, separate API worker; no gateway or partner calls',
      workload:
        '50 ms arrivals: 60% customer list reads, 25% draft creates, 10% synthetic quotes, 5% manifest previews; no async import job',
      seededUsers: sessions.length,
      concurrentProbe,
      usersTouched: usersTouched.size,
      successfulActorsByScheduledFullMinute: successfulUsersByMinute.map((users) => users.size),
      peakInFlight,
      requestedRps: rate,
      planned,
      elapsedSeconds: Math.round(elapsedSeconds * 100) / 100,
      achievedRps: Math.round((completed / elapsedSeconds) * 100) / 100,
      completed,
      skipped,
      lateSlots,
      capacitySlots,
      maxScheduleLagMs: Math.round(maxScheduleLagMs),
      successes: Object.fromEntries(
        Object.entries(times).map(([kind, values]) => [kind, values.length]),
      ),
      failures,
      p95Ms: Object.fromEntries(Object.entries(times).map(([kind, values]) => [kind, p95(values)])),
      processCpuSeconds: Math.round((cpu.user + cpu.system) / 10000) / 100,
      processRssMb: Math.round(process.memoryUsage().rss / 1048576),
      telemetry: {
        intervalSeconds: 5,
        skippedSamples,
        queueAgeMs: null,
        samples: telemetry,
      },
      database: {
        bytes: Number(dbEnd.bytes),
        ...Object.fromEntries(
          ['xact_commit', 'xact_rollback', 'deadlocks', 'temp_bytes'].map((key) => [
            key,
            Number(dbEnd[key]) - Number(dbStart[key]),
          ]),
        ),
      },
    }),
  );
  if (skipped || Object.values(failures).some(Boolean)) process.exitCode = 1;
} finally {
  if (server) await server.terminate();
  await db.end();
}
