import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { encrypt, hash } from '../server/domain.js';

const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (
  process.env.NODE_ENV !== 'test' ||
  !target ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
)
  throw new Error('Officer queue benchmark requires a disposable local synthetic database.');

const config = loadConfig();
const tenantId = '00000000-0000-4000-8000-000000000102';
const ownerId = '00000000-0000-4000-8000-000000000002';
const reviewerId = '00000000-0000-4000-8000-000000000003';
const reviewerTenantId = '00000000-0000-4000-8000-000000000103';
const reviewerIds = [reviewerId, ...Array.from({ length: 19 }, () => randomUUID())];
const travellers = Array.from({ length: 10000 }, (_, index) => ({
  name: `Synthetic Queue Traveller ${String(index + 1).padStart(5, '0')}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-QUEUE-${String(index + 1).padStart(5, '0')}`,
  membershipId: randomUUID(),
}));
const vehicles = Array.from({ length: 10 }, (_, index) => ({
  number: `TEST-VEHICLE-${index + 1}`,
  expiresOn: '2027-12-31',
  capacity: 1000,
  travellerIds: travellers.slice(index * 1000, (index + 1) * 1000).map((row) => row.membershipId),
}));
const application = {
  kind: 'group',
  destination: 'Synthetic queue destination',
  startDate: '2026-12-01',
  endDate: '2026-12-01',
  entryPoint: 'Synthetic entry',
  exitPoint: 'Synthetic exit',
  travellers,
  vehicles,
  companyLicence: { number: 'TEST-AGENCY', expiresOn: '2027-12-31' },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-12-31' },
  itinerary: [
    {
      date: '2026-12-01',
      route: 'Synthetic route',
      meals: 'Synthetic meal',
      stay: 'Synthetic stay',
      shopping: 'None',
    },
  ],
};
const pool = new pg.Pool({ connectionString: target.href });
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    for (const id of reviewerIds.slice(1)) {
      await db.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic tourism officer')",
        [id, id],
      );
      await db.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'tourism')", [
        id,
        reviewerTenantId,
      ]);
    }
    for (let index = 0; index < 20; index++) {
      const caseId = randomUUID(),
        snapshotId = randomUUID(),
        reference = `TEST-QUEUE-${String(index + 1).padStart(3, '0')}`;
      const payload = encrypt(application, `${tenantId}:${caseId}`, config.key);
      const snapshot = encrypt(
        {
          application,
          reference,
          version: 1,
          profile: { tenantId, kind: 'company', ownerId: tenantId, version: 1 },
        },
        `${tenantId}:${snapshotId}`,
        config.key,
      );
      await db.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,version,payload) VALUES($1,$2,$3,$4,'group','SUBMITTED',1,$5)",
        [caseId, tenantId, ownerId, reference, payload],
      );
      await db.query(
        "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose,roster_version,review_destination,review_traveller_count) VALUES($1,$2,$3,1,$4,$5,$6,'teletour',1,$7,$8)",
        [
          snapshotId,
          caseId,
          tenantId,
          snapshot,
          hash(snapshot),
          hash('synthetic queue roster'),
          application.destination,
          travellers.length,
        ],
      );
      for (const id of reviewerIds)
        await db.query(
          "INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,'tourism',true,$4)",
          [snapshotId, tenantId, id, reviewerTenantId],
        );
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }

  const app = await createApp({ ...config, origin: 'http://127.0.0.1:5180', devLogin: true });
  try {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/auth/dev')
      .set('Origin', 'http://127.0.0.1:5180')
      .send({ userId: reviewerId })
      .expect(201);
    const elapsedMs: number[] = [];
    let peakRss = 0,
      peakHeap = 0,
      responseBytes = 0;
    const baseline = process.memoryUsage();
    for (let index = 0; index < 3; index++) {
      const started = performance.now();
      const sample = setInterval(() => {
        const memory = process.memoryUsage();
        peakRss = Math.max(peakRss, memory.rss);
        peakHeap = Math.max(peakHeap, memory.heapUsed);
      }, 10);
      try {
        const response = await agent.get('/api/v1/reviews/page').expect(200);
        const items = response.body.items;
        if (
          items.length !== 20 ||
          response.body.total !== 20 ||
          items.some(
            (item: { payload?: unknown; travellerCount: number }) =>
              item.payload !== undefined || item.travellerCount !== 10000,
          ) ||
          JSON.stringify(items[0]).includes('documentNumber')
        )
          throw new Error('Officer queue fixture or projection did not match 20 × 10,000.');
        responseBytes = Number(response.headers['content-length']);
        elapsedMs.push(performance.now() - started);
      } finally {
        clearInterval(sample);
      }
    }
    const sorted = [...elapsedMs].sort((a, b) => a - b);
    const selected = (await agent.get('/api/v1/reviews/page').expect(200)).body.items[0].id;
    const detailTimes: number[] = [],
      rosterTimes: number[] = [];
    let detailBytes = 0,
      rosterBytes = 0;
    for (let index = 0; index < 3; index++) {
      let started = performance.now();
      const detail = await agent.get(`/api/v1/reviews/${selected}`).expect(200);
      detailTimes.push(performance.now() - started);
      detailBytes = Number(detail.headers['content-length']);
      if (detail.body.payload.travellers !== undefined) throw new Error('Detail leaked a roster.');
      started = performance.now();
      const roster = await agent.get(`/api/v1/reviews/${selected}/travellers?q=10000`).expect(200);
      rosterTimes.push(performance.now() - started);
      rosterBytes = Number(roster.headers['content-length']);
      if (
        roster.body.total !== 1 ||
        roster.body.items[0]?.name !== 'Synthetic Queue Traveller 10000'
      )
        throw new Error('Roster search did not match the immutable snapshot.');
    }
    const end = process.memoryUsage();
    peakRss = Math.max(peakRss, end.rss);
    peakHeap = Math.max(peakHeap, end.heapUsed);
    const mb = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10;
    console.log(
      JSON.stringify({
        environment: 'disposable PostgreSQL 17, in-process HTTP client and API, synthetic data',
        workload: 'one tourism officer queue page, 20 assigned Telex snapshots × 10,000 travellers',
        samples: elapsedMs.length,
        responseBytes,
        responseMs: elapsedMs.map((value) => Math.round(value)),
        medianMs: Math.round(sorted[1]),
        maxMs: Math.round(sorted[2]),
        selectedDetail: { responseBytes: detailBytes, responseMs: detailTimes.map(Math.round) },
        searchedRoster: { responseBytes: rosterBytes, responseMs: rosterTimes.map(Math.round) },
        combinedProcessMemoryMb: {
          baselineRss: mb(baseline.rss),
          peakRss: mb(peakRss),
          baselineHeap: mb(baseline.heapUsed),
          peakHeap: mb(peakHeap),
        },
        databaseBytes: Number(
          (await pool.query('SELECT pg_database_size(current_database()) AS bytes')).rows[0].bytes,
        ),
      }),
    );
    if (process.argv[3] === 'candidate') {
      const server = fork(new URL('./officer-candidate-server.mjs', import.meta.url), [], {
        env: process.env,
        execArgv: [],
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
      let peakRss = 0,
        peakHeap = 0;
      const ready = new Promise<{ port: number; memory: { rss: number; heapUsed: number } }>(
        (resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Compiled API did not start.')), 15000);
          server.on('message', (message: any) => {
            if (message.event === 'memory') {
              peakRss = Math.max(peakRss, message.memory.rss);
              peakHeap = Math.max(peakHeap, message.memory.heapUsed);
            } else if (message.event === 'ready') {
              clearTimeout(timer);
              peakRss = Math.max(peakRss, message.memory.rss);
              peakHeap = Math.max(peakHeap, message.memory.heapUsed);
              resolve(message);
            }
          });
          server.once('error', reject);
          server.once('exit', (code) => reject(new Error(`Compiled API exited: ${code}`)));
        },
      );
      try {
        const { port, memory: baseline } = await ready;
        const base = `http://127.0.0.1:${port}/api/v1`;
        const cookies = await Promise.all(
          reviewerIds.map(async (userId) => {
            const response = await fetch(`${base}/auth/dev`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5180' },
              body: JSON.stringify({ userId }),
              signal: AbortSignal.timeout(15000),
            });
            const cookie = response.headers.get('set-cookie')?.split(';')[0];
            if (response.status !== 201 || !cookie)
              throw new Error(`Candidate login failed: ${response.status}`);
            return cookie;
          }),
        );
        const selectedId = selected;
        const endpoints = {
          queue: '/reviews/page',
          detail: `/reviews/${selectedId}`,
          roster: `/reviews/${selectedId}/travellers?q=10000`,
        };
        const results: Record<string, number[]> = {};
        for (const [kind, path] of Object.entries(endpoints)) {
          const times: number[] = [];
          for (let wave = 0; wave < 3; wave++) {
            const samples = await Promise.all(
              cookies.map(async (cookie) => {
                const started = performance.now();
                const response = await fetch(`${base}${path}`, {
                  headers: { Cookie: cookie },
                  signal: AbortSignal.timeout(15000),
                });
                const body = await response.json();
                if (
                  response.status !== 200 ||
                  (kind === 'queue' && (body.total !== 20 || body.items.length !== 20)) ||
                  (kind === 'detail' && body.payload.travellers !== undefined) ||
                  (kind === 'roster' && body.total !== 1)
                )
                  throw new Error(
                    `Candidate ${kind} response failed validation: ${response.status}`,
                  );
                return performance.now() - started;
              }),
            );
            times.push(...samples);
          }
          results[kind] = times;
        }
        const summarize = (values: number[]) => {
          const sorted = [...values].sort((a, b) => a - b);
          return {
            requests: values.length,
            p50Ms: Math.round(sorted[Math.ceil(sorted.length * 0.5) - 1]),
            p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
            maxMs: Math.round(sorted.at(-1)!),
          };
        };
        console.log(
          JSON.stringify({
            environment: 'compiled Node 24 API process, disposable PostgreSQL 17, loopback HTTP',
            workload:
              '20 distinct synthetic tourism officers; 20 × 10,000 traveller cases; three 20-request concurrent waves per endpoint',
            queue: summarize(results.queue),
            detail: summarize(results.detail),
            roster: summarize(results.roster),
            serverMemoryMb: {
              baselineRss: mb(baseline.rss),
              sampledPeakRss: mb(peakRss),
              baselineHeap: mb(baseline.heapUsed),
              sampledPeakHeap: mb(peakHeap),
            },
          }),
        );
      } finally {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            server.kill();
            reject(new Error('Compiled API did not stop within five seconds.'));
          }, 5000);
          server.once('exit', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else reject(new Error(`Compiled API stopped with status ${code}.`));
          });
          server.disconnect();
        });
      }
    }
  } finally {
    await app.close();
  }
} finally {
  await pool.end();
}
