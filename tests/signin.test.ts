import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { Auth, nativeSessionSeconds } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { hash } from '../server/domain.js';
import { configureLogging } from '../server/observability.js';
import { DevelopmentOtpSender, Otp, otpFlag, otpPolicy } from '../server/otp.js';
import { DeliveryOtpSender } from '../server/otpMessage.js';
import {
  DeliveryError,
  type DeliveryAdapter,
  type DeliveryMessage,
} from '../server/notifyDelivery.js';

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
    // Settings defaults (M5); none approved in this suite, so email first and +856.
    defaultChannel: 'email',
    phoneCountryCode: '+856',
    // Social providers need the traveller broker (ADR-054); none is configured here.
    providers: [],
    // Demo account sign-in is on in this suite, so the account list is offered (retest R6).
    devLogin: true,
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

test('S11 (ADR-097): code checks are also limited per client address, across destinations', async () => {
  const otp = app.get(Otp);
  const saved = otp.verifyPerAddress.limit;
  // A documentation address of its own, so no other test shares the window.
  const ip = `198.51.100.${randomInt(1, 255)}`;
  const req = (headers: Record<string, string>) => ({ ip, headers }) as never;
  const reject = async (call: () => Promise<unknown>, code: string) =>
    assert.rejects(call, (error: unknown) => {
      assert.ok(error instanceof HttpException);
      assert.equal((error.getResponse() as { code: string }).code, code);
      return true;
    });
  const fresh = asEmail();
  const freshCode = await codeFor(fresh);
  try {
    otp.verifyPerAddress.limit = 3;
    // Three wrong guesses, each at a different destination: each is checked and refused.
    for (let i = 0; i < 3; i++) {
      const dest = asEmail();
      const code = await codeFor(dest);
      await reject(
        () => otp.verify(req({ origin }), {} as never, { ...dest, code: wrong(code) }),
        'OTP_INVALID',
      );
    }
    // The fourth check from the same address is refused before the code is looked at, even
    // with the right code for a fresh destination, on the web and the native route.
    await reject(
      () => otp.verify(req({ origin }), {} as never, { ...fresh, code: freshCode }),
      'OTP_RATE_LIMIT',
    );
    await reject(() => otp.verifyNative(req({}), { ...fresh, code: freshCode }), 'OTP_RATE_LIMIT');
  } finally {
    otp.verifyPerAddress.limit = saved;
  }
  // The refused checks did not use the code up: from another address it still signs in.
  await verify(fresh, freshCode).expect(201);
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
  assert.deepEqual(await otp.methods(), {
    otp: false,
    channels: ['email', 'sms'],
    defaultChannel: 'email',
    phoneCountryCode: '+856',
  });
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
      challengeId: randomUUID(),
      channel: 'email',
      destination: 'x@example.test',
      code: '123456',
      expiresAt: new Date(),
      subject: 'x',
      text: 'x',
    }),
    {},
  );
});

test('ADR-098 / NT7: production sends a templated code only through a live sender', async () => {
  const productionDb = Object.assign(Object.create(Object.getPrototypeOf(db)), db, {
    config: { ...db.config, production: true },
  }) as Database;
  const sent: DeliveryMessage[] = [];
  let failNext = false;
  const fake: DeliveryAdapter = {
    channel: 'sms',
    synthetic: false,
    async send(message) {
      if (failNext) throw new DeliveryError('rejected', false);
      sent.push(message);
      return { providerRef: 'sms:fake' };
    },
  };
  const otp = new Otp(productionDb, new Auth(productionDb), new DeliveryOtpSender({ sms: fake }));
  assert.deepEqual(await otp.methods(), {
    otp: true,
    channels: ['sms'],
    defaultChannel: 'sms',
    phoneCountryCode: '+856',
  });
  const req = { headers: { origin } } as never;
  const destination = phone();
  const answer = await otp.start(req, { channel: 'sms', destination, lang: 'lo' });
  assert.equal(answer.status, 'CODE_SENT');
  assert.ok(!('development' in answer), 'a live sender never returns the code');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].destination, destination);
  assert.match(sent[0].text, /^ລະຫັດ eTravel ຂອງທ່ານແມ່ນ \d{6}\. ໃຊ້ໄດ້ 10 ນາທີ\./);
  assert.ok(!/Your eTravel code/.test(sent[0].text), 'one language when the app sends one');
  // Email is not live here: refused before a code is issued; a provider failure is one 503.
  for (const [body, code] of [
    [asEmail(), 'OTP_UNAVAILABLE'],
    [{ channel: 'sms', destination: phone() }, 'OTP_SEND_FAILED'],
  ] as const) {
    failNext = code === 'OTP_SEND_FAILED';
    await assert.rejects(otp.start(req, body), (error: unknown) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), 503);
      assert.equal((error.getResponse() as { code: string }).code, code);
      return true;
    });
  }
  await assert.rejects(otp.start(req, { channel: 'sms', destination, lang: 'fr' }));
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

// ADR-055: the phone or email code as a second method for a social-only traveller (recovery
// path). Kept in this file so the `traveller.signin` flag it needs is never switched off by a
// parallel test process. The social account is planted directly (the broker flow itself is
// covered in tests/traveller-broker.test.ts); its session is a real sessions row.
const socialIssuer = 'https://traveller-broker.signin-test.example/application/o/eti-traveller/';
async function socialTraveller() {
  const userId = randomUUID(),
    tenantId = randomUUID(),
    token = randomBytes(32).toString('base64url'),
    csrf = randomBytes(32).toString('base64url');
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name,first_signin_at,last_signin_at) VALUES($1,$2,$3,'Synthetic Social',now(),now())",
    [userId, socialIssuer, `synthetic-${userId}`],
  );
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Personal travel workspace','individual')",
    [tenantId],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    userId,
    tenantId,
  ]);
  await db.pool.query(
    "INSERT INTO user_identities(user_id,issuer,subject,provider) VALUES($1,$2,$3,'google')",
    [userId, socialIssuer, `synthetic-${userId}`],
  );
  await db.pool.query(
    "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at) VALUES($1,$2,$3,now()+interval '1 hour',now())",
    [hash(token), userId, csrf],
  );
  const agent = request.agent(app.getHttpServer());
  agent.jar.setCookie(`etravel_session=${token}; Path=/`, '127.0.0.1', '/');
  return { agent, csrf, userId };
}
type Social = Awaited<ReturnType<typeof socialTraveller>>;
const addOtp = (t: Social, dest: Dest, code: string) =>
  t.agent
    .post('/api/v1/account/sign-in-methods/otp')
    .set('Origin', origin)
    .set('X-CSRF-Token', t.csrf)
    .send({ ...dest, code });
const linkEvents = async (userId: string) =>
  (
    await db.pool.query(
      'SELECT action,provider,reason FROM traveller_signin_events WHERE user_id=$1 ORDER BY created_at,id',
      [userId],
    )
  ).rows;

test('ADR-055 a social-only traveller adds a phone or email code and can sign in with it', async () => {
  const t = await socialTraveller();
  const before = (await t.agent.get('/api/v1/account/sign-in-methods').expect(200)).body;
  assert.equal(before.otp, true, 'the code can be added');
  assert.deepEqual(
    before.methods.map((m: { provider: string }) => m.provider),
    ['google'],
  );
  const dest = asEmail();
  // A wrong code is refused and nothing is linked.
  const code = await codeFor(dest);
  await addOtp(t, dest, wrong(code))
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OTP_INVALID'));
  // Missing CSRF is refused before the code is checked.
  await t.agent
    .post('/api/v1/account/sign-in-methods/otp')
    .set('Origin', origin)
    .send({ ...dest, code })
    .expect(403);
  assert.deepEqual((await addOtp(t, dest, code).expect(200)).body, { status: 'LINKED' });
  const list = (await t.agent.get('/api/v1/account/sign-in-methods').expect(200)).body;
  assert.equal(list.otp, false, 'one code destination per account');
  const otp = list.methods.find((m: { provider: string }) => m.provider === 'otp');
  assert.equal(otp.channel, 'email');
  assert.equal(otp.lastUsedAt, null);
  assert.ok(!JSON.stringify(list).includes(dest.destination), 'destination returned');
  // The code now signs in to the same account; no second account is created.
  const signedIn = await signIn(dest);
  assert.equal(signedIn.created, false);
  assert.equal(signedIn.me.userId, t.userId);
  // A second destination is refused while one is linked.
  const second = asEmail();
  await addOtp(t, second, await codeFor(second))
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'OTP_ALREADY_LINKED'));
  // Removing the code removes the destination: it then registers a new account instead.
  const id = otp.id as string;
  await t.agent
    .delete(`/api/v1/account/sign-in-methods/${id}`)
    .set('Origin', origin)
    .set('X-CSRF-Token', t.csrf)
    .expect(200);
  assert.equal(
    (await db.pool.query('SELECT 1 FROM otp_identities WHERE user_id=$1', [t.userId])).rowCount,
    0,
  );
  const fresh = await signIn(dest);
  assert.equal(fresh.created, true);
  assert.notEqual(fresh.me.userId, t.userId);
  assert.deepEqual(await linkEvents(t.userId), [
    { action: 'identity.linked', provider: 'otp', reason: null },
    { action: 'identity.link_refused', provider: 'otp', reason: 'otp_exists' },
    { action: 'identity.unlinked', provider: 'otp', reason: null },
  ]);
});

test('ADR-055 a destination that signs in another account is refused (collision); stale sessions too', async () => {
  const owner = await signIn(asEmail());
  const dest = asEmail();
  const other = await signIn(dest);
  assert.notEqual(other.me.userId, owner.me.userId);
  const t = await socialTraveller();
  await addOtp(t, dest, await codeFor(dest))
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'COLLISION'));
  assert.deepEqual(
    (
      await db.pool.query('SELECT user_id FROM otp_identities WHERE user_id=ANY($1)', [
        [t.userId, other.me.userId],
      ])
    ).rows,
    [{ user_id: other.me.userId }],
  );
  // Stale sign-in: refused before any code is checked.
  await db.pool.query(
    "UPDATE sessions SET authenticated_at=now()-interval '6 minutes' WHERE user_id=$1",
    [t.userId],
  );
  const late = asEmail();
  await addOtp(t, late, await codeFor(late))
    .expect(403)
    .expect(({ body }) => assert.equal(body.error.code, 'REAUTH_REQUIRED'));
  assert.deepEqual(await linkEvents(t.userId), [
    { action: 'identity.link_refused', provider: 'otp', reason: 'collision' },
    { action: 'identity.link_refused', provider: 'otp', reason: 'stale_session' },
  ]);
  // A one-time-code traveller (one method) sees it and cannot remove it.
  const list = (await owner.agent.get('/api/v1/account/sign-in-methods').expect(200)).body;
  assert.deepEqual(
    list.methods.map((m: { provider: string }) => m.provider),
    ['otp'],
  );
  await owner.agent
    .delete(`/api/v1/account/sign-in-methods/${list.methods[0].id}`)
    .set('Origin', origin)
    .set('X-CSRF-Token', owner.csrf)
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'LAST_METHOD'));
});

// ADR-080: native traveller app sessions. These live here (not in their own file) because this
// file switches the `traveller.signin` default off and on, and test files run in parallel.
// The native app sends no Origin; supertest sends none unless a test sets it.
const nativeStart = (dest: Dest) => http().post('/api/v1/auth/native/otp/start').send(dest);
const nativeVerify = (dest: Dest, code: string) =>
  http()
    .post('/api/v1/auth/native/otp/verify')
    .send({ ...dest, code });
async function nativeSignIn(dest: Dest) {
  const code = (await nativeStart(dest).expect(202)).body.development.code as string;
  const res = await nativeVerify(dest, code).expect(201);
  return res;
}
const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
const profileBody = {
  expectedVersion: 0,
  details: { displayName: 'Bea Specimen', contactEmail: '', contactPhone: '', nationality: '' },
};
const nativeEvents = async (userId: string) =>
  (
    await db.pool.query<{ action: string }>(
      'SELECT action FROM native_session_events WHERE user_id=$1 ORDER BY created_at,action',
      [userId],
    )
  ).rows.map((r) => r.action);

test('ADR-080 native sign-in returns a bearer token in the body, sets no cookie and stores only its hash', async () => {
  const captured: string[] = [];
  const back = configureLogging({ level: 'debug', write: (l) => captured.push(l) });
  let res, me;
  try {
    res = await nativeSignIn(asEmail());
    me = (await http().get('/api/v1/me').set(bearer(res.body.token)).expect(200)).body;
  } finally {
    back();
  }
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(res.body).sort(), ['created', 'expiresAt', 'status', 'token']);
  assert.equal(res.body.status, 'SIGNED_IN');
  assert.equal(res.body.created, true);
  assert.match(res.body.token, /^[A-Za-z0-9_-]{43}$/);
  const lifetime = (Date.parse(res.body.expiresAt) - Date.now()) / 1000;
  assert.ok(lifetime > nativeSessionSeconds - 120 && lifetime <= nativeSessionSeconds + 5);
  assert.equal(me.role, 'customer');
  const rows = (
    await db.pool.query(
      'SELECT token_hash,kind,authenticated_at IS NOT NULL AS authenticated FROM sessions WHERE user_id=$1',
      [me.userId],
    )
  ).rows;
  assert.deepEqual(rows, [
    { token_hash: hash(res.body.token), kind: 'native', authenticated: true },
  ]);
  assert.deepEqual(await nativeEvents(me.userId), ['native.session_opened']);
  // The token never reaches a log line (headers are never logged; Bearer values are scrubbed).
  assert.ok(captured.length > 0);
  assert.ok(!captured.join('\n').includes(res.body.token));
});

test('ADR-080 a bearer session yields the same context as the cookie session and writes without CSRF', async () => {
  const dest = asEmail();
  const web = await signIn(dest);
  const native = await nativeSignIn(dest);
  assert.equal(native.body.created, false);
  const token = native.body.token as string;
  const me = (await http().get('/api/v1/me').set(bearer(token)).expect(200)).body;
  for (const key of ['userId', 'tenantId', 'role', 'name', 'memberships', 'flags'] as const)
    assert.deepEqual(me[key], web.me[key], key);
  // No Origin, no CSRF token: a bearer write works.
  await http().put('/api/v1/profile').set(bearer(token)).send(profileBody).expect(200);
  // The same tenant rules apply: another traveller's tenant cannot be selected.
  const other = await signIn(asEmail());
  await http()
    .get('/api/v1/me')
    .set(bearer(token))
    .set('X-Tenant-ID', other.me.tenantId)
    .expect(403);
  // A bearer write creates a case in the traveller's own tenant; another traveller cannot see it.
  const created = await http()
    .post('/api/v1/cases')
    .set(bearer(token))
    .send({
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: '2026-12-20',
      endDate: '2026-12-22',
      travellers: [
        {
          name: 'Cai Specimen',
          nationality: 'LA',
          birthDate: '1980-01-01',
          documentNumber: 'TEST-OTP-2',
        },
      ],
      itinerary: [],
    })
    .expect(201);
  await http()
    .get('/api/v1/cases/' + created.body.id)
    .set(bearer(token))
    .expect(200);
  await web.agent.get('/api/v1/cases/' + created.body.id).expect(200);
  await other.agent.get('/api/v1/cases/' + created.body.id).expect(404);
  // Account linking needs a fresh browser sign-in (ADR-055); a bearer session never counts.
  await http()
    .post('/api/v1/account/sign-in-methods/otp')
    .set(bearer(token))
    .send({ ...asEmail(), code: '123456' })
    .expect(403);
});

test('ADR-080 web and native credentials never cross and cannot be combined', async () => {
  const dest = asEmail();
  const agent = request.agent(app.getHttpServer());
  const signedIn = await verify(dest, await codeFor(dest), agent).expect(201);
  const web = { agent, csrf: signedIn.body.csrf as string };
  const setCookie = ([] as string[]).concat(signedIn.headers['set-cookie'] ?? []);
  const cookie = /etravel_session=([^;]+)/.exec(setCookie.join(';'))?.[1] ?? '';
  assert.match(cookie, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    (await db.pool.query('SELECT kind FROM sessions WHERE token_hash=$1', [hash(cookie)])).rows[0]
      .kind,
    'web',
  );
  const native = (await nativeSignIn(dest)).body.token as string;
  // A web cookie value used as a bearer token: refused.
  const asBearer = await http().get('/api/v1/me').set(bearer(cookie)).expect(401);
  assert.equal(asBearer.body.error.code, 'SESSION_EXPIRED');
  // A native token used as the cookie: refused.
  await http().get('/api/v1/me').set('Cookie', `etravel_session=${native}`).expect(401);
  // Both at once: refused before any lookup.
  const both = await http()
    .get('/api/v1/me')
    .set(bearer(native))
    .set('Cookie', `etravel_session=${cookie}`)
    .expect(400);
  assert.equal(both.body.error.code, 'AUTH_AMBIGUOUS');
  // A browser (Origin or Fetch Metadata) must use its cookie, never a bearer token.
  const browser = await http().get('/api/v1/me').set(bearer(native)).set('Origin', origin);
  assert.equal(browser.status, 403);
  assert.equal(browser.body.error.code, 'BROWSER_DENIED');
  await http()
    .get('/api/v1/me')
    .set(bearer(native))
    .set('Sec-Fetch-Site', 'same-origin')
    .expect(403);
  // Another Authorization scheme is not a session credential: the cookie still works with it.
  await http()
    .get('/api/v1/me')
    .set('Authorization', 'Basic ' + Buffer.from('gate:synthetic').toString('base64'))
    .set('Cookie', `etravel_session=${cookie}`)
    .expect(200);
  // Malformed bearer values.
  for (const value of ['Bearer', 'Bearer ' + native + 'x', 'Basic ' + native, 'bearer ' + native])
    await http().get('/api/v1/me').set('Authorization', value).expect(401);
  // The native sign-in routes refuse a browser too, before anything is sent.
  const fromBrowser = await http()
    .post('/api/v1/auth/native/otp/start')
    .set('Origin', origin)
    .send(asEmail())
    .expect(403);
  assert.equal(fromBrowser.body.error.code, 'BROWSER_DENIED');
  await http()
    .post('/api/v1/auth/native/otp/verify')
    .set('Sec-Fetch-Mode', 'cors')
    .send({ ...asEmail(), code: '123456' })
    .expect(403);
  // The web routes still require the app origin.
  await http().post('/api/v1/auth/otp/start').send(asEmail()).expect(403);
  // The cookie session is unaffected and still needs CSRF for writes.
  await web.agent.put('/api/v1/profile').set('Origin', origin).send(profileBody).expect(403);
});

test('ADR-080 only travellers get native sessions; staff and development users never do', async () => {
  const dest = asEmail();
  const traveller = await nativeSignIn(dest);
  const token = traveller.body.token as string;
  const me = (await http().get('/api/v1/me').set(bearer(token)).expect(200)).body;
  const staff = (
    await db.pool.query<{ id: string; tenant_id: string }>(
      "SELECT u.id,m.tenant_id FROM users u JOIN memberships m ON m.user_id=u.id AND m.active WHERE u.issuer='local-development' AND m.role='staff' LIMIT 1",
    )
  ).rows[0];
  const devCustomer = (
    await db.pool.query<{ id: string }>(
      "SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id AND m.active WHERE u.issuer='local-development' AND m.role='customer' LIMIT 1",
    )
  ).rows[0];
  assert.ok(staff && devCustomer);
  // The database refuses a native session for a staff user or a development customer, even
  // when the runtime role inserts it directly.
  for (const userId of [staff.id, devCustomer.id])
    await assert.rejects(
      db.tx({ userId, tenantId: '' }, (c) =>
        c.query(
          "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at,kind) VALUES($1,$2,'x',now()+interval '1 hour',now(),'native')",
          [hash(randomBytes(32).toString('base64url')), userId],
        ),
      ),
      /NOT_TRAVELLER/,
    );
  // A web session cannot be turned into a native one or moved to another user.
  const staffToken = hash(randomBytes(32).toString('base64url'));
  await db.pool.query(
    "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at) VALUES($1,$2,'x',now()+interval '1 hour',now())",
    [staffToken, staff.id],
  );
  await assert.rejects(
    db.tx({ userId: staff.id, tenantId: '' }, (c) =>
      c.query("UPDATE sessions SET kind='native' WHERE token_hash=$1", [staffToken]),
    ),
    /SESSION_IMMUTABLE/,
  );
  await assert.rejects(
    db.tx({ userId: me.userId, tenantId: '' }, (c) =>
      c.query('UPDATE sessions SET user_id=$1 WHERE token_hash=$2', [staff.id, hash(token)]),
    ),
    /SESSION_IMMUTABLE/,
  );
  // ADR-087: outside its owner's context the runtime role cannot see or change a session.
  assert.equal(
    (
      await db.tx(undefined, (c) =>
        c.query("UPDATE sessions SET kind='native' WHERE token_hash=$1", [staffToken]),
      )
    ).rowCount,
    0,
  );
  // A traveller who later also holds a staff role: the open native session stops working and
  // no new one is issued (403 NOT_TRAVELLER), while the web sign-in is unaffected.
  await db.pool.query(
    "INSERT INTO memberships(user_id,tenant_id,role,active) VALUES($1,$2,'staff',true)",
    [me.userId, staff.tenant_id],
  );
  try {
    const refused = await http().get('/api/v1/me').set(bearer(token)).expect(403);
    assert.equal(refused.body.error.code, 'NOT_TRAVELLER');
    const code = (await nativeStart(dest).expect(202)).body.development.code as string;
    const again = await nativeVerify(dest, code).expect(403);
    assert.equal(again.body.error.code, 'NOT_TRAVELLER');
    assert.equal(again.headers['set-cookie'], undefined);
    assert.equal(
      (
        await db.pool.query(
          "SELECT count(*)::int AS n FROM sessions WHERE user_id=$1 AND kind='native'",
          [me.userId],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      me.userId,
      staff.tenant_id,
    ]);
  }
  await http().get('/api/v1/me').set(bearer(token)).expect(200);
});

test('ADR-080 sign-out revokes the native session; expired tokens are refused and cannot be extended', async () => {
  const res = await nativeSignIn(asEmail());
  const token = res.body.token as string;
  const me = (await http().get('/api/v1/me').set(bearer(token)).expect(200)).body;
  const out = await http().delete('/api/v1/auth/session').set(bearer(token)).expect(200);
  assert.deepEqual(out.body, { status: 'SIGNED_OUT' });
  assert.equal(out.headers['set-cookie'], undefined);
  const after = await http().get('/api/v1/me').set(bearer(token)).expect(401);
  assert.equal(after.body.error.code, 'SESSION_EXPIRED');
  assert.equal(
    (await db.pool.query('SELECT 1 FROM sessions WHERE token_hash=$1', [hash(token)])).rowCount,
    0,
  );
  assert.deepEqual(await nativeEvents(me.userId), [
    'native.session_opened',
    'native.session_revoked',
  ]);
  // Signing out again is harmless.
  await http().delete('/api/v1/auth/session').set(bearer(token)).expect(200);

  const second = (await nativeSignIn(asEmail())).body.token as string;
  // Nothing can push a native session past 30 days from its sign-in.
  await assert.rejects(
    db.pool.query(
      "UPDATE sessions SET expires_at=authenticated_at+interval '31 days' WHERE token_hash=$1",
      [hash(second)],
    ),
    /sessions_native_lifetime/,
  );
  await db.pool.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [hash(second)],
  );
  const expired = await http().get('/api/v1/me').set(bearer(second)).expect(401);
  assert.equal(expired.body.error.code, 'SESSION_EXPIRED');
  await http().put('/api/v1/profile').set(bearer(second)).send(profileBody).expect(401);
});

test('M5: a Lao number typed the local way reaches the same account as +856', async () => {
  const local = `020${String(randomInt(0, 1e8)).padStart(8, '0')}`;
  const first = await signIn({ channel: 'sms', destination: local.replace(/(\d{3})/, '$1 ') });
  assert.equal(first.created, true);
  const again = await signIn({ channel: 'sms', destination: '+856' + local.slice(1) });
  assert.equal(again.created, false);
  assert.equal(again.me.userId, first.me.userId);
});
