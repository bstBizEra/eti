import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { Auth } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { DevelopmentOtpSender, Otp, otpFlag, otpPolicy } from '../server/otp.js';

// ADR-025: one-time-code sign-in and self-registration. Synthetic destinations only
// (example.test addresses and the unassigned +999 calling code).
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const setFlag = (on: boolean) =>
  db.pool.query('UPDATE feature_flags SET default_enabled=$2 WHERE key=$1', [otpFlag, on]);
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  await setFlag(true);
});
after(async () => {
  if (db) await setFlag(false);
  await app?.close();
});

const email = () => `traveller-${randomUUID().slice(0, 12)}@example.test`;
const phone = () => `+999${String(randomInt(0, 1e9)).padStart(9, '0')}`;
type Dest = { channel: 'email' | 'sms'; destination: string };
const asEmail = (destination = email()): Dest => ({ channel: 'email', destination });
const http = () => request(app.getHttpServer());
const start = (dest: Dest, agent = http()) =>
  agent.post('/api/v1/auth/otp/start').set('Origin', origin).send(dest);
const verify = (dest: Dest, code: string, agent = http()) =>
  agent
    .post('/api/v1/auth/otp/verify')
    .set('Origin', origin)
    .send({ ...dest, code });
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
async function codeFor(dest: Dest) {
  const res = await start(dest).expect(202);
  assert.equal(res.body.development.synthetic, true);
  return res.body.development.code as string;
}
async function signIn(dest: Dest) {
  const agent = request.agent(app.getHttpServer());
  const code = await codeFor(dest);
  const res = await verify(dest, code, agent).expect(201);
  const me = (await agent.get('/api/v1/me').expect(200)).body;
  return { agent, me, created: res.body.created as boolean, csrf: res.body.csrf as string };
}

test('methods are public; the flag default gates the code endpoints', async () => {
  assert.deepEqual((await http().get('/api/v1/auth/methods').expect(200)).body, {
    otp: true,
    channels: ['email', 'sms'],
    // Social providers need the traveller broker (ADR-054); none is configured here.
    providers: [],
  });
  await setFlag(false);
  try {
    assert.equal((await http().get('/api/v1/auth/methods').expect(200)).body.otp, false);
    const off = await start(asEmail()).expect(404);
    assert.equal(off.body.error.code, 'NOT_FOUND');
    await verify(asEmail(), '123456').expect(404);
  } finally {
    await setFlag(true);
  }
});

test('happy path: a new destination registers a traveller with a personal workspace', async () => {
  const dest = asEmail();
  const first = await signIn(dest);
  assert.equal(first.created, true);
  assert.equal(first.me.role, 'customer');
  assert.equal(first.me.name, 'Traveller');
  assert.equal(first.me.memberships.length, 1);
  const org = (
    await db.pool.query('SELECT kind,name FROM organisations WHERE id=$1', [first.me.tenantId])
  ).rows[0];
  assert.deepEqual(org, { kind: 'individual', name: 'Personal travel workspace' });
  const user = (
    await db.pool.query('SELECT issuer,subject FROM users WHERE id=$1', [first.me.userId])
  ).rows[0];
  assert.equal(user.issuer, 'etravel-otp');
  assert.equal(user.subject, first.me.userId, 'the subject never carries the destination');
  // Migration 043: the one-time-code account also has its 'otp' identity row.
  assert.deepEqual(
    (
      await db.pool.query('SELECT issuer,subject,provider FROM user_identities WHERE user_id=$1', [
        first.me.userId,
      ])
    ).rows,
    [{ issuer: 'etravel-otp', subject: first.me.userId, provider: 'otp' }],
  );
  // The session works for normal writes: the customer saves a profile in its own tenant.
  await first.agent
    .put('/api/v1/profile')
    .set('Origin', origin)
    .set('X-CSRF-Token', first.csrf)
    .send({
      expectedVersion: 0,
      details: {
        displayName: 'Anna Specimen',
        contactEmail: '',
        contactPhone: '',
        nationality: '',
      },
    })
    .expect(200);
  // Recovery and later sign-ins use the same flow and reach the same account.
  const again = await signIn({ channel: 'email', destination: dest.destination.toUpperCase() });
  assert.equal(again.created, false);
  assert.equal(again.me.userId, first.me.userId);
  assert.equal(again.me.tenantId, first.me.tenantId);
  // SMS works the same way; spaces in a typed number are ignored.
  const number = phone();
  const sms = await signIn({ channel: 'sms', destination: number.replace(/(\d{3})/g, '$1 ') });
  assert.equal(sms.created, true);
  assert.equal((await signIn({ channel: 'sms', destination: number })).me.userId, sms.me.userId);
});

test('wrong code is refused generically and counts an attempt; the right code still works', async () => {
  const dest = asEmail();
  const code = await codeFor(dest);
  const res = await verify(dest, wrong(code)).expect(400);
  assert.deepEqual(res.body.error, {
    code: 'OTP_INVALID',
    message: 'The code is wrong or has expired. Request a new code.',
  });
  await verify(dest, code).expect(201);
});

test('five wrong guesses lock the code, even against the right one', async () => {
  const dest = asEmail();
  const code = await codeFor(dest);
  for (let i = 0; i < otpPolicy.maxAttempts; i++) await verify(dest, wrong(code)).expect(400);
  const locked = await verify(dest, code).expect(400);
  assert.equal(locked.body.error.code, 'OTP_INVALID');
});

test('an expired code is refused', async () => {
  const dest = asEmail();
  const code = await codeFor(dest);
  await db.pool.query(
    "UPDATE otp_challenges SET created_at=created_at-interval '11 minutes',expires_at=expires_at-interval '11 minutes' WHERE destination_hash=$1",
    [app.get(Otp).destinationHash('email', dest.destination)],
  );
  const res = await verify(dest, code);
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'OTP_INVALID');
});

test('a code works once; a newer code supersedes the older one', async () => {
  const dest = asEmail();
  const code = await codeFor(dest);
  await verify(dest, code).expect(201);
  assert.equal((await verify(dest, code).expect(400)).body.error.code, 'OTP_INVALID');
  const other = asEmail();
  const older = await codeFor(other);
  const newer = await codeFor(other);
  if (older !== newer) await verify(other, older).expect(400);
  await verify(other, newer).expect(201);
});

test('code requests are rate limited per destination, not globally', async () => {
  const dest = asEmail();
  for (let i = 0; i < otpPolicy.maxPerWindow; i++) await start(dest).expect(202);
  const limited = await start(dest).expect(429);
  assert.equal(limited.body.error.code, 'OTP_RATE_LIMIT');
  assert.equal(limited.body.development, undefined);
  // The same destination in other letter case is the same destination.
  await start({ ...dest, destination: dest.destination.toUpperCase() }).expect(429);
  await start(asEmail()).expect(202);
});

test('no account enumeration: start and failed verify look the same for known and unknown', async () => {
  const known = asEmail();
  await signIn(known);
  const unknown = asEmail();
  const strip = (body: Record<string, unknown>) => {
    const { development: _development, ...rest } = body;
    return rest;
  };
  const a = await start(known).expect(202),
    b = await start(unknown).expect(202);
  assert.deepEqual(strip(a.body), strip(b.body));
  assert.deepEqual(Object.keys(a.body).sort(), Object.keys(b.body).sort());
  const wa = await verify(known, wrong(a.body.development.code)).expect(400),
    wb = await verify(unknown, wrong(b.body.development.code)).expect(400);
  assert.deepEqual(wa.body, wb.body);
  // A destination that never asked for a code fails the same way.
  const never = await verify(asEmail(), '000000').expect(400);
  assert.deepEqual(never.body, wa.body);
});

test('origin, validation and request shape are enforced before anything is sent', async () => {
  await http().post('/api/v1/auth/otp/start').send(asEmail()).expect(403);
  await http()
    .post('/api/v1/auth/otp/start')
    .set('Origin', 'https://attacker.example')
    .send(asEmail())
    .expect(403);
  for (const body of [
    { channel: 'email', destination: 'not-an-email' },
    { channel: 'sms', destination: '0205555' },
    { channel: 'fax', destination: '+99912345678' },
    { ...asEmail(), extra: true },
  ])
    assert.equal(
      (await start(body as Dest).expect(400)).body.error.code,
      'VALIDATION_ERROR',
      JSON.stringify(body),
    );
  for (const code of ['12345', '1234567', 'abcdef']) await verify(asEmail(), code).expect(400);
});

test('production refuses the whole flow and the development sender', async () => {
  const productionDb = { config: { ...db.config, production: true } } as Database;
  assert.throws(
    () => new DevelopmentOtpSender({ production: true, devLogin: false }),
    /not allowed in production/,
  );
  const otp = new Otp(productionDb, new Auth(productionDb), undefined);
  assert.deepEqual(await otp.methods(), { otp: false, channels: ['email', 'sms'] });
  const req = { headers: { origin } } as never;
  for (const call of [() => otp.start(req, asEmail()), () => otp.verify(req, {} as never, {})])
    await assert.rejects(call, (error: unknown) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), 503);
      assert.equal((error.getResponse() as { code: string }).code, 'OTP_UNAVAILABLE');
      return true;
    });
  // Without DEV_LOGIN the development sender never reveals the code.
  const quiet = new DevelopmentOtpSender({ production: false, devLogin: false });
  assert.deepEqual(
    await quiet.send({
      channel: 'email',
      destination: 'x@example.test',
      code: '123456',
      expiresAt: new Date(),
    }),
    {},
  );
});

test('nothing is stored in clear and RLS confines every pre-auth request to its destination', async () => {
  const dest = asEmail();
  const code = await codeFor(dest);
  const traveller = await (async () => {
    const agent = request.agent(app.getHttpServer());
    await verify(dest, code, agent).expect(201);
    return (await agent.get('/api/v1/me').expect(200)).body;
  })();
  const dump = JSON.stringify([
    (await db.pool.query('SELECT * FROM otp_challenges')).rows,
    (await db.pool.query('SELECT * FROM otp_identities')).rows,
    (await db.pool.query("SELECT * FROM users WHERE issuer='etravel-otp'")).rows,
  ]);
  assert.ok(!dump.includes(dest.destination), 'destination stored in clear');
  assert.ok(!dump.toLowerCase().includes('example.test'));
  // Runtime role: without a destination nothing is visible.
  await db.tx(undefined, async (client) => {
    assert.equal((await client.query('SELECT 1 FROM otp_challenges')).rowCount, 0);
    assert.equal((await client.query('SELECT 1 FROM otp_identities')).rowCount, 0);
  });
  const otp = app.get(Otp);
  const ownHash = otp.destinationHash('email', dest.destination);
  const otherHash = otp.destinationHash('email', email());
  await db.tx(undefined, async (client) => {
    await client.query("SELECT set_config('app.otp_destination',$1,true)", [otherHash]);
    assert.equal((await client.query('SELECT 1 FROM otp_identities')).rowCount, 0);
    assert.equal(
      (await client.query('SELECT 1 FROM otp_challenges WHERE destination_hash=$1', [ownHash]))
        .rowCount,
      0,
    );
    // Another destination's challenges cannot be changed or deleted either.
    assert.equal(
      (
        await client.query('UPDATE otp_challenges SET attempts=0 WHERE destination_hash=$1', [
          ownHash,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (await client.query('DELETE FROM otp_challenges WHERE destination_hash=$1', [ownHash]))
        .rowCount,
      0,
    );
  });
  // A challenge row cannot be planted for another destination.
  await assert.rejects(
    db.tx(undefined, async (client) => {
      await client.query("SELECT set_config('app.otp_destination',$1,true)", [otherHash]);
      await client.query(
        "INSERT INTO otp_challenges(id,destination_hash,code_hash,expires_at) VALUES($1,$2,$3,now()+interval '5 minutes')",
        [randomUUID(), ownHash, 'a'.repeat(64)],
      );
    }),
    /row-level security/,
  );
  // Registration needs a code verified for that destination in this minute.
  await assert.rejects(
    db.tx(undefined, async (client) => {
      await client.query("SELECT set_config('app.otp_destination',$1,true)", [otherHash]);
      await client.query('SELECT otp_register_traveller($1,$2,$3,$4)', [
        randomUUID(),
        randomUUID(),
        'email',
        'x'.repeat(60),
      ]);
    }),
    /No verified one-time code/,
  );
  // The runtime role cannot write identities, organisations or memberships directly.
  for (const sql of [
    `INSERT INTO otp_identities(user_id,channel,destination_hash,destination_sealed) VALUES('${traveller.userId}','email','${'b'.repeat(64)}','${'x'.repeat(60)}')`,
    `INSERT INTO organisations(id,name,kind) VALUES('${randomUUID()}','x','individual')`,
    `INSERT INTO memberships(user_id,tenant_id,role) VALUES('${traveller.userId}','00000000-0000-4000-8000-000000000106','customer')`,
  ])
    await assert.rejects(
      db.tx(undefined, (client) => client.query(sql)),
      /permission denied/,
      sql,
    );
  // A signed-in traveller sees only their own identity row.
  await db.tx({ userId: traveller.userId, tenantId: traveller.tenantId }, async (client) => {
    const rows = (await client.query('SELECT user_id FROM otp_identities')).rows;
    assert.deepEqual(rows, [{ user_id: traveller.userId }]);
  });
});

test('cross-user and cross-tenant: two self-registered travellers stay apart', async () => {
  const a = await signIn(asEmail()),
    b = await signIn(asEmail());
  assert.notEqual(a.me.tenantId, b.me.tenantId);
  const draft = {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: '2026-12-20',
    endDate: '2026-12-22',
    travellers: [
      {
        name: 'Anna Specimen',
        nationality: 'LA',
        birthDate: '1974-08-12',
        documentNumber: 'TEST-OTP-1',
      },
    ],
    itinerary: [],
  };
  const created = await a.agent
    .post('/api/v1/cases')
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(draft)
    .expect(201);
  await b.agent.get('/api/v1/cases/' + created.body.id).expect(404);
  assert.equal((await b.agent.get('/api/v1/cases').expect(200)).body.length, 0);
  // B cannot select A's tenant.
  await b.agent.get('/api/v1/me').set('X-Tenant-ID', a.me.tenantId).expect(403);
  // B's session cannot act as A even with A's CSRF token.
  await b.agent
    .put('/api/v1/profile')
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send({ expectedVersion: 0, details: {} })
    .expect(403);
  // Demo picker never lists self-registered accounts.
  const actors = (await http().get('/api/v1/auth/actors').expect(200)).body as { id: string }[];
  assert.ok(!actors.some((actor) => actor.id === a.me.userId || actor.id === b.me.userId));
});
