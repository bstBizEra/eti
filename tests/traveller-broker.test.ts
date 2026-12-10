import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig, travellerOidc, type Config } from '../server/config.js';
import { Database } from '../server/database.js';
import { hash } from '../server/domain.js';
import {
  TravellerSignin,
  displayName,
  providerFlag,
  providerClaim,
  providerHintParam,
  travellerProviders,
} from '../server/traveller.js';

// ADR-054: traveller sign-in through the traveller broker, against a mocked OIDC issuer (the
// same technique as the staff OIDC test in api.test.ts). No real provider or broker is called;
// subjects and names are synthetic.
const origin = 'http://127.0.0.1:5180';
const issuer = 'https://traveller-broker.example/application/o/eti-traveller/',
  // A broker whose discovery has no end_session_endpoint: eTI refuses to start a sign-in.
  noLogoutIssuer = 'https://traveller-broker-nologout.example/application/o/eti-traveller/',
  clientId = 'eti-traveller',
  staffIssuer = 'https://staff-broker.example/application/o/eti/';
let plain: INestApplication, broker: INestApplication, db: Database, config: Config;

type Flow = {
  nonce: string;
  challenge: string;
  sub: string;
  name?: string;
  iss?: string;
  aud?: string;
  /** Provider the login asked for (idp_hint); the broker's `idp` claim defaults to it. */
  hint?: string;
  /** Override the `idp` claim; null leaves it out. */
  idp?: string | null;
};
const flows = new Map<string, Flow>();
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const priorFetch = globalThis.fetch;
let tokenCalls = 0;

const setFlags = (on: boolean, providers: readonly string[] = travellerProviders) =>
  db.pool.query('UPDATE feature_flags SET default_enabled=$2 WHERE key=ANY($1)', [
    providers.map((p) => `traveller.signin.${p}`),
    on,
  ]);

before(async () => {
  const loaded = loadConfig();
  if (
    loaded.production ||
    !['localhost', '127.0.0.1'].includes(new URL(loaded.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  config = { ...loaded, origin, devLogin: true, travellerOidc: undefined };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === `${noLogoutIssuer}.well-known/openid-configuration`)
      return Response.json({
        issuer: noLogoutIssuer,
        authorization_endpoint: `${noLogoutIssuer}authorize/`,
        token_endpoint: `${noLogoutIssuer}token/`,
        jwks_uri: `${noLogoutIssuer}jwks/`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    if (url === `${issuer}.well-known/openid-configuration`)
      return Response.json({
        issuer,
        end_session_endpoint: `${issuer}end-session/`,
        authorization_endpoint: `${issuer}authorize/`,
        token_endpoint: `${issuer}token/`,
        jwks_uri: `${issuer}jwks/`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    if (url === `${issuer}jwks/`)
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test-key' }] });
    if (url === `${issuer}token/`) {
      tokenCalls++;
      const form = new URLSearchParams(init?.body as string);
      const flow = flows.get(form.get('code') ?? '');
      assert.ok(flow, 'unknown synthetic code');
      assert.equal(form.get('grant_type'), 'authorization_code');
      assert.equal(form.get('redirect_uri'), config.travellerOidc?.redirectUri ?? redirectUri());
      assert.equal(
        createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url'),
        flow.challenge,
      );
      const now = Math.floor(Date.now() / 1000);
      const payload = `${encode({ alg: 'RS256', kid: 'test-key' })}.${encode({
        iss: flow.iss ?? issuer,
        sub: flow.sub,
        aud: flow.aud ?? clientId,
        iat: now,
        exp: now + 300,
        nonce: flow.nonce,
        name: flow.name ?? 'Synthetic Social Traveller',
        ...((flow.idp === undefined ? flow.hint : flow.idp) == null
          ? {}
          : { idp: flow.idp === undefined ? flow.hint : flow.idp }),
        // Never read or stored by eTI (ADR-052): identity is (issuer, subject) only.
        email: 'synthetic-social@example.test',
      })}`;
      return Response.json({
        access_token: 'synthetic-access-token',
        token_type: 'Bearer',
        id_token: `${payload}.${sign('RSA-SHA256', Buffer.from(payload), privateKey).toString('base64url')}`,
      });
    }
    throw new Error(`Unexpected synthetic OIDC request: ${url}`);
  };
  plain = await createApp(config);
  db = plain.get(Database);
  broker = await createApp({
    ...config,
    travellerOidc: travellerOidc(
      {
        TRAVELLER_OIDC_ISSUER: issuer,
        TRAVELLER_OIDC_CLIENT_ID: clientId,
        TRAVELLER_OIDC_CLIENT_SECRET: 'synthetic-secret',
      },
      false,
      origin,
      config.port,
    ),
  });
  await setFlags(true);
});
after(async () => {
  try {
    if (db) await setFlags(false);
    await broker?.close();
    await plain?.close();
  } finally {
    globalThis.fetch = priorFetch;
  }
});

const redirectUri = () => `http://127.0.0.1:${config.port}/api/v1/auth/traveller/callback`;
const users = async (sub: string) =>
  (await db.pool.query('SELECT id FROM users WHERE issuer=$1 AND subject=$2', [issuer, sub])).rows;
const cookieValue = (res: request.Response, name: string) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/** Login redirect for a provider, then the broker "returns" with a synthetic code. */
async function begin(agent = request.agent(broker.getHttpServer()), provider = 'google') {
  const login = await agent.get(`/api/v1/auth/traveller/login?provider=${provider}`).expect(302);
  const location = new URL(login.headers.location);
  const code = `code-${randomUUID()}`;
  return { agent, location, code, state: location.searchParams.get('state')! };
}
async function complete(
  sub: string,
  options: Partial<Flow> & { provider?: string; agent?: ReturnType<typeof request.agent> } = {},
) {
  const { agent, location, code, state } = await begin(options.agent, options.provider);
  flows.set(code, {
    sub,
    nonce: location.searchParams.get('nonce')!,
    challenge: location.searchParams.get('code_challenge')!,
    hint: location.searchParams.get(providerHintParam) ?? undefined,
    ...options,
  });
  const callback = await agent.get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`);
  return { agent, callback, state, code };
}
/** Every completed callback goes through the broker's end-session endpoint (ADR-053 rule). */
function endsBrokerSession(callback: request.Response, next?: 'consent' | 'refused') {
  assert.equal(callback.status, 302);
  const url = new URL(callback.headers.location);
  assert.equal(url.origin + url.pathname, `${issuer}end-session/`);
  assert.equal(url.searchParams.get('post_logout_redirect_uri'), `${origin}/`);
  assert.equal(url.searchParams.get('client_id'), clientId);
  // The ID token just verified, so the broker knows whose session to end.
  assert.equal(url.searchParams.get('id_token_hint')?.split('.').length, 3);
  assert.equal(cookieValue(callback, 'etravel_traveller_next'), next);
  return url;
}
const accept = (agent: ReturnType<typeof request.agent>, decision = 'accept') =>
  agent.post('/api/v1/auth/traveller/consent').set('Origin', origin).send({ decision });

test('ADR-054 methods: providers are listed only with the broker configured and the flag on', async () => {
  assert.deepEqual(
    (await request(plain.getHttpServer()).get('/api/v1/auth/methods').expect(200)).body.providers,
    [],
    'no broker, no buttons, even with every flag on',
  );
  const listed = async () =>
    (await request(broker.getHttpServer()).get('/api/v1/auth/methods').expect(200)).body.providers;
  assert.deepEqual(await listed(), [...travellerProviders]);
  await setFlags(false, ['microsoft', 'facebook', 'wechat']);
  try {
    assert.deepEqual(await listed(), ['google', 'line']);
  } finally {
    await setFlags(true);
  }
});

test('ADR-054 login: state, nonce, S256 PKCE and the provider hint; 400/404 refusals', async () => {
  await request(plain.getHttpServer())
    .get('/api/v1/auth/traveller/login?provider=google')
    .expect(404);
  await request(plain.getHttpServer()).get('/api/v1/auth/traveller/callback?state=x').expect(404);
  await request(plain.getHttpServer()).get('/api/v1/auth/traveller/consent').expect(404);
  const http = () => request(broker.getHttpServer());
  for (const bad of ['github', 'GOOGLE', '', 'google&provider=line'])
    await http()
      .get(`/api/v1/auth/traveller/login?provider=${encodeURIComponent(bad)}`)
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'UNKNOWN_PROVIDER'));
  await http().get('/api/v1/auth/traveller/login').expect(400);
  await setFlags(false, ['line']);
  try {
    await http()
      .get('/api/v1/auth/traveller/login?provider=line')
      .expect(404)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_FOUND'));
  } finally {
    await setFlags(true, ['line']);
  }
  for (const provider of travellerProviders) {
    const res = await http().get(`/api/v1/auth/traveller/login?provider=${provider}`).expect(302);
    const url = new URL(res.headers.location);
    assert.equal(url.origin + url.pathname, `${issuer}authorize/`);
    assert.equal(url.searchParams.get('client_id'), clientId);
    assert.equal(url.searchParams.get('redirect_uri'), redirectUri());
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('scope'), 'openid profile email');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.match(url.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.ok(url.searchParams.get('nonce'));
    assert.equal(url.searchParams.get(providerHintParam), provider);
    assert.equal(providerHintParam, 'idp_hint');
    // A live broker session must not be silently re-authenticated or forced (ADR-053).
    assert.equal(url.searchParams.has('prompt'), false);
    assert.equal(url.searchParams.has('max_age'), false);
    const state = url.searchParams.get('state')!;
    assert.equal(cookieValue(res, 'etravel_traveller_oidc'), state);
    assert.match(
      String(res.headers['set-cookie']),
      /Path=\/api\/v1\/auth\/traveller;.*HttpOnly; SameSite=Lax/,
    );
    const row = (
      await db.pool.query(
        'SELECT provider,verifier<>$2 AS hashed FROM traveller_oidc_transactions WHERE state_hash=$1',
        [hash(state), state],
      )
    ).rows[0];
    assert.deepEqual(row, { provider, hashed: true });
    // The staff transactions table never holds a traveller state.
    assert.equal(
      (await db.pool.query('SELECT 1 FROM oidc_transactions WHERE state_hash=$1', [hash(state)]))
        .rowCount,
      0,
    );
  }
});

test('ADR-054 first sign-in waits for consent; accept creates user, workspace, membership and identity', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const { agent, callback, state } = await complete(sub, {
    provider: 'line',
    name: '  Synthetic\u0000 Line   Traveller ',
  });
  endsBrokerSession(callback, 'consent');
  // Nothing about the person exists yet beyond the sealed pending record.
  assert.deepEqual(await users(sub), []);
  await agent.get('/api/v1/auth/session').expect(401);
  const dump = JSON.stringify((await db.pool.query('SELECT * FROM traveller_signin_pending')).rows);
  assert.ok(!dump.includes(sub), 'subject stored in clear');
  assert.ok(!dump.includes('Synthetic'), 'name stored in clear');
  assert.ok(!dump.includes('example.test'), 'e-mail stored');
  const pending = (
    await db.pool.query(
      "SELECT provider,subject_hash,expires_at<=created_at+interval '10 minutes' AS short FROM traveller_signin_pending WHERE subject_hash=$1",
      [hash(sub)],
    )
  ).rows;
  assert.deepEqual(pending, [{ provider: 'line', subject_hash: hash(sub), short: true }]);
  // The consent screen sees provider and display name only.
  const details = (await agent.get('/api/v1/auth/traveller/consent').expect(200)).body;
  assert.deepEqual(Object.keys(details).sort(), ['expiresAt', 'name', 'provider']);
  assert.equal(details.provider, 'line');
  assert.equal(details.name, 'Synthetic Line Traveller');
  // A replayed callback cannot mint a second pending record.
  await agent
    .get(`/api/v1/auth/traveller/callback?code=x&state=${state}`)
    .set('Cookie', `etravel_traveller_oidc=${state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  // Consent needs the exact origin.
  await agent.post('/api/v1/auth/traveller/consent').send({ decision: 'accept' }).expect(403);
  await accept(agent, 'maybe').expect(400);
  const accepted = await accept(agent).expect(201);
  assert.equal(accepted.body.status, 'SIGNED_IN');
  assert.equal(accepted.body.created, true);
  const me = (await agent.get('/api/v1/me').expect(200)).body;
  assert.equal(me.role, 'customer');
  assert.equal(me.name, 'Synthetic Line Traveller');
  assert.equal(me.memberships.length, 1);
  assert.deepEqual(
    (await db.pool.query('SELECT kind,name FROM organisations WHERE id=$1', [me.tenantId])).rows,
    [{ kind: 'individual', name: 'Personal travel workspace' }],
  );
  assert.deepEqual(await users(sub), [{ id: me.userId }]);
  assert.deepEqual(
    (
      await db.pool.query('SELECT issuer,subject,provider FROM user_identities WHERE user_id=$1', [
        me.userId,
      ])
    ).rows,
    [{ issuer, subject: sub, provider: 'line' }],
  );
  assert.deepEqual(
    (
      await db.pool.query('SELECT action,provider FROM traveller_signin_events WHERE user_id=$1', [
        me.userId,
      ])
    ).rows,
    [{ action: 'identity.account_created', provider: 'line' }],
  );
  // Single use: the record is gone and a second accept (cookie replayed) is refused.
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_signin_pending WHERE subject_hash=$1', [
        hash(sub),
      ])
    ).rowCount,
    0,
  );
  const token = cookieValue(callback, 'etravel_traveller_consent')!;
  await request(broker.getHttpServer())
    .post('/api/v1/auth/traveller/consent')
    .set('Origin', origin)
    .set('Cookie', `etravel_traveller_consent=${token}`)
    .send({ decision: 'accept' })
    .expect(410)
    .expect(({ body }) => assert.equal(body.error.code, 'CONSENT_EXPIRED'));
  assert.equal((await users(sub)).length, 1);
  // The new traveller writes in their own workspace.
  await agent
    .put('/api/v1/profile')
    .set('Origin', origin)
    .set('X-CSRF-Token', accepted.body.csrf)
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

  // Repeat sign-in: straight to a session for the same user; last_used_at and audit updated.
  await db.pool.query(
    "UPDATE user_identities SET last_used_at=now()-interval '1 day' WHERE subject=$1",
    [sub],
  );
  const again = await complete(sub, { provider: 'line', name: 'Renamed At Provider' });
  endsBrokerSession(again.callback);
  assert.equal(cookieValue(again.callback, 'etravel_traveller_consent'), undefined);
  const meAgain = (await again.agent.get('/api/v1/me').expect(200)).body;
  assert.equal(meAgain.userId, me.userId);
  assert.equal(meAgain.tenantId, me.tenantId);
  const identity = (
    await db.pool.query(
      "SELECT last_used_at>now()-interval '1 minute' AS fresh FROM user_identities WHERE subject=$1",
      [sub],
    )
  ).rows[0];
  assert.equal(identity.fresh, true);
  assert.deepEqual(
    (
      await db.pool.query(
        'SELECT action FROM traveller_signin_events WHERE user_id=$1 ORDER BY created_at,action',
        [me.userId],
      )
    ).rows.map((r) => r.action),
    ['identity.account_created', 'identity.signed_in'],
  );
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_signin_pending WHERE subject_hash=$1', [
        hash(sub),
      ])
    ).rowCount,
    0,
  );
});

test('ADR-054 decline stores nothing', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const { agent, callback } = await complete(sub);
  endsBrokerSession(callback, 'consent');
  assert.deepEqual((await accept(agent, 'decline').expect(201)).body, { status: 'DECLINED' });
  assert.deepEqual(await users(sub), []);
  for (const table of ['traveller_signin_pending'])
    assert.equal(
      (await db.pool.query(`SELECT 1 FROM ${table} WHERE subject_hash=$1`, [hash(sub)])).rowCount,
      0,
    );
  assert.equal(
    (await db.pool.query('SELECT 1 FROM user_identities WHERE subject=$1', [sub])).rowCount,
    0,
  );
  await agent.get('/api/v1/auth/session').expect(401);
  await agent.get('/api/v1/auth/traveller/consent').expect(410);
  await accept(agent).expect(410);
  assert.deepEqual(await users(sub), []);
});

test('ADR-054 an expired pending record cannot be read or accepted', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const { agent } = await complete(sub);
  await db.pool.query(
    "UPDATE traveller_signin_pending SET created_at=now()-interval '20 minutes',expires_at=now()-interval '11 minutes' WHERE subject_hash=$1",
    [hash(sub)],
  );
  await agent.get('/api/v1/auth/traveller/consent').expect(410);
  await accept(agent).expect(410);
  assert.deepEqual(await users(sub), []);
  // The database refuses a pending record that lives longer than ten minutes.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO traveller_signin_pending(token_hash,issuer,subject_hash,provider,sealed,expires_at) VALUES($1,$2,$3,'google',$4,now()+interval '11 minutes')",
      ['a'.repeat(64), issuer, 'b'.repeat(64), 'x'.repeat(60)],
    ),
    /check constraint/,
  );
});

test('ADR-054 callback refuses replayed, expired, forged and mis-issued responses', async () => {
  const sub = `synthetic-${randomUUID()}`;
  // State missing, or not the browser's state cookie.
  const first = await begin();
  await first.agent
    .get(`/api/v1/auth/traveller/callback?code=x`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_STATE'));
  await request(broker.getHttpServer())
    .get(`/api/v1/auth/traveller/callback?code=x&state=${first.state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_STATE'));
  // An expired transaction.
  await db.pool.query(
    "UPDATE traveller_oidc_transactions SET created_at=now()-interval '20 minutes',expires_at=now()-interval '11 minutes' WHERE state_hash=$1",
    [hash(first.state)],
  );
  await first.agent
    .get(`/api/v1/auth/traveller/callback?code=x&state=${first.state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  // A staff transaction state is unknown here.
  const staffState = randomUUID();
  await db.pool.query(
    "INSERT INTO oidc_transactions VALUES($1,'synthetic-verifier','synthetic-nonce',now()+interval '5 minutes')",
    [hash(staffState)],
  );
  await request(broker.getHttpServer())
    .get(`/api/v1/auth/traveller/callback?code=x&state=${staffState}`)
    .set('Cookie', `etravel_traveller_oidc=${staffState}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  const calls = tokenCalls;
  for (const wrong of [
    { iss: 'https://other-broker.example/' },
    { iss: staffIssuer },
    { aud: 'eti' },
    { nonce: 'incorrect-synthetic-nonce' },
  ]) {
    const { agent, location, code, state } = await begin();
    flows.set(code, {
      sub,
      nonce: location.searchParams.get('nonce')!,
      challenge: location.searchParams.get('code_challenge')!,
      ...wrong,
    });
    await agent
      .get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`)
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
    await agent.get('/api/v1/auth/session').expect(401);
    // The state is spent even though verification failed.
    await agent
      .get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`)
      .set('Cookie', `etravel_traveller_oidc=${state}`)
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  }
  assert.equal(tokenCalls, calls + 4);
  // A PKCE verifier that does not match the challenge never reaches a session.
  const { agent, location, code, state } = await begin();
  flows.set(code, { sub, nonce: location.searchParams.get('nonce')!, challenge: 'wrong' });
  const mismatch = await agent.get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`);
  assert.notEqual(mismatch.status, 302);
  assert.deepEqual(await users(sub), []);
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_signin_pending WHERE subject_hash=$1', [
        hash(sub),
      ])
    ).rowCount,
    0,
  );
});

test('ADR-054 a provider switched off while at the broker is refused at the callback', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const { agent, location, code, state } = await begin(undefined, 'wechat');
  flows.set(code, {
    sub,
    nonce: location.searchParams.get('nonce')!,
    challenge: location.searchParams.get('code_challenge')!,
  });
  await setFlags(false, ['wechat']);
  try {
    await agent.get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`).expect(404);
  } finally {
    await setFlags(true, ['wechat']);
  }
  assert.deepEqual(await users(sub), []);
});

test('ADR-054 the idp claim must name the requested provider: mismatch and missing are refused', async () => {
  const refusedRows = async () =>
    (
      await db.pool.query(
        "SELECT provider,reason,user_id FROM traveller_signin_events WHERE action='identity.refused' ORDER BY created_at",
      )
    ).rows;
  const before = (await refusedRows()).length;
  // A live broker session answering idp_hint=facebook with the Google user (ADR-053 proof).
  const sub = `synthetic-${randomUUID()}`;
  for (const [idp, reason] of [
    ['google', 'idp_mismatch'],
    ['GOOGLE', 'idp_mismatch'],
    [null, 'idp_missing'],
    ['', 'idp_missing'],
  ] as const) {
    const { agent, callback } = await complete(sub, { provider: 'facebook', idp });
    endsBrokerSession(callback, 'refused');
    assert.equal(cookieValue(callback, 'etravel_traveller_consent'), undefined, reason);
    await agent.get('/api/v1/auth/session').expect(401);
    await agent.get('/api/v1/auth/traveller/consent').expect(410);
  }
  assert.deepEqual(await users(sub), []);
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_signin_pending WHERE subject_hash=$1', [
        hash(sub),
      ])
    ).rowCount,
    0,
  );
  assert.deepEqual((await refusedRows()).slice(before), [
    { provider: 'facebook', reason: 'idp_mismatch', user_id: null },
    { provider: 'facebook', reason: 'idp_mismatch', user_id: null },
    { provider: 'facebook', reason: 'idp_missing', user_id: null },
    { provider: 'facebook', reason: 'idp_missing', user_id: null },
  ]);
  // A known traveller is refused the same way: no session for a mismatched source.
  const known = `synthetic-${randomUUID()}`;
  const first = await complete(known, { provider: 'microsoft' });
  await accept(first.agent).expect(201);
  const mismatch = await complete(known, { provider: 'google', idp: 'microsoft' });
  endsBrokerSession(mismatch.callback, 'refused');
  await mismatch.agent.get('/api/v1/auth/session').expect(401);
  // The identity's provider is the verified idp claim.
  assert.deepEqual(
    (await db.pool.query('SELECT provider FROM user_identities WHERE subject=$1', [known])).rows,
    [{ provider: 'microsoft' }],
  );
  assert.equal(providerClaim, 'idp');
  // Refused rows name no user and are written only through the definer function.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO traveller_signin_events(action,provider,reason,user_id) VALUES('identity.refused','google','idp_missing',$1)",
      ['00000000-0000-4000-8000-000000000001'],
    ),
    /check constraint/,
  );
});

test('ADR-054 no end-session endpoint at the broker: sign-in fails closed', async () => {
  const closed = await createApp({
    ...config,
    travellerOidc: travellerOidc(
      {
        TRAVELLER_OIDC_ISSUER: noLogoutIssuer,
        TRAVELLER_OIDC_CLIENT_ID: clientId,
        TRAVELLER_OIDC_CLIENT_SECRET: 'synthetic-secret',
      },
      false,
      origin,
      config.port,
    ),
  });
  try {
    await request(closed.getHttpServer())
      .get('/api/v1/auth/traveller/login?provider=google')
      .expect(503)
      .expect(({ body }) => assert.equal(body.error.code, 'IDENTITY_UNAVAILABLE'));
  } finally {
    await closed.close();
  }
});

test('ADR-054 concurrent accepts for one identity make one account', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const a = await complete(sub, { provider: 'microsoft' }),
    b = await complete(sub, { provider: 'microsoft' });
  const results = await Promise.all([accept(a.agent), accept(b.agent)]);
  assert.deepEqual(
    results.map((r) => r.status),
    [201, 201],
  );
  assert.deepEqual(results.map((r) => r.body.created).sort(), [false, true]);
  const ids = await Promise.all(
    [a, b].map(async (x) => (await x.agent.get('/api/v1/me')).body.userId),
  );
  assert.equal(ids[0], ids[1]);
  assert.equal((await users(sub)).length, 1);
  assert.equal(
    (await db.pool.query('SELECT 1 FROM user_identities WHERE subject=$1', [sub])).rowCount,
    1,
  );
  assert.equal(
    (await db.pool.query('SELECT 1 FROM memberships WHERE user_id=$1', [ids[0]])).rowCount,
    1,
  );
  // One pending record accepted twice at once: one account, the other request refused.
  const subTwo = `synthetic-${randomUUID()}`;
  const c = await complete(subTwo);
  const token = cookieValue(c.callback, 'etravel_traveller_consent')!;
  const same = () =>
    request(broker.getHttpServer())
      .post('/api/v1/auth/traveller/consent')
      .set('Origin', origin)
      .set('Cookie', `etravel_traveller_consent=${token}`)
      .send({ decision: 'accept' });
  const twice = await Promise.all([same(), same()]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [201, 410]);
  assert.equal((await users(subTwo)).length, 1);
});

test('ADR-054 a staff-issuer identity never self-provisions', async () => {
  // The traveller broker cannot be configured as the staff broker.
  assert.throws(
    () =>
      travellerOidc(
        {
          OIDC_ISSUER: staffIssuer,
          TRAVELLER_OIDC_ISSUER: staffIssuer.replace(/\/$/, ''),
          TRAVELLER_OIDC_CLIENT_ID: clientId,
          TRAVELLER_OIDC_CLIENT_SECRET: 'synthetic-secret',
        },
        false,
        origin,
        4180,
      ),
    /must differ from the staff OIDC_ISSUER/,
  );
  // A staff broker user (created by /auth/callback: no identity row, no membership).
  const staffSubject = `staff-${randomUUID()}`,
    staffUser = randomUUID();
  await db.pool.query(
    'INSERT INTO users(id,issuer,subject,name,first_signin_at,last_signin_at) VALUES($1,$2,$3,$4,now(),now())',
    [staffUser, staffIssuer, staffSubject, 'Synthetic Staff Person'],
  );
  // Known-identity sign-in never resolves a staff user.
  await db.tx(undefined, async (client) => {
    assert.equal(
      (
        await client.query('SELECT traveller_signin($1,$2,$3) AS u', [
          staffIssuer,
          staffSubject,
          'google',
        ])
      ).rows[0].u,
      null,
    );
  });
  // Even a pending record naming the staff issuer (as if the API were misconfigured) cannot
  // register: the definer function refuses an issuer that has users without an identity row.
  const tokenHash = 'c'.repeat(63) + '1';
  await db.pool.query(
    "INSERT INTO traveller_signin_pending(token_hash,issuer,subject_hash,provider,sealed,expires_at) VALUES($1,$2,$3,'google',$4,now()+interval '5 minutes')",
    [tokenHash, staffIssuer, hash(`new-${staffSubject}`), 'x'.repeat(60)],
  );
  await assert.rejects(
    db.tx(undefined, async (client) => {
      await client.query("SELECT set_config('app.traveller_pending',$1,true)", [tokenHash]);
      await client.query('SELECT traveller_register($1,$2,$3,$4)', [
        randomUUID(),
        randomUUID(),
        `new-${staffSubject}`,
        'Nobody',
      ]);
    }),
    /not a traveller broker/,
  );
  for (const reserved of ['local-development', 'etravel-otp'])
    await db.tx(undefined, async (client) => {
      assert.equal(
        (await client.query('SELECT traveller_signin($1,$2,$3) AS u', [reserved, 'x', 'google']))
          .rows[0].u,
        null,
      );
    });
  assert.equal(
    (await db.pool.query('SELECT 1 FROM memberships WHERE user_id=$1', [staffUser])).rowCount,
    0,
  );
  await db.pool.query('DELETE FROM traveller_signin_pending WHERE token_hash=$1', [tokenHash]);
});

test('ADR-054 RLS: identities, pending records and audit rows stay with their owner', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const done = await complete(sub, { provider: 'facebook' });
  await accept(done.agent).expect(201);
  const me = (await done.agent.get('/api/v1/me').expect(200)).body;
  const other = await complete(`synthetic-${randomUUID()}`);
  const otherToken = cookieValue(other.callback, 'etravel_traveller_consent')!;
  const signin = broker.get(TravellerSignin);
  const otherHash = signin.pendingHash(otherToken);
  // Without a user or pending token the runtime role sees nothing.
  await db.tx(undefined, async (client) => {
    for (const table of ['user_identities', 'traveller_signin_pending', 'traveller_signin_events'])
      assert.equal((await client.query(`SELECT 1 FROM ${table}`)).rowCount, 0, table);
  });
  // A signed-in traveller sees only their own identity and audit rows.
  await db.tx({ userId: me.userId, tenantId: me.tenantId }, async (client) => {
    assert.deepEqual((await client.query('SELECT user_id,provider FROM user_identities')).rows, [
      { user_id: me.userId, provider: 'facebook' },
    ]);
    assert.deepEqual(
      (await client.query('SELECT DISTINCT user_id FROM traveller_signin_events')).rows,
      [{ user_id: me.userId }],
    );
  });
  // A pending token reads and deletes only its own record; it cannot plant another's.
  await db.tx(undefined, async (client) => {
    await client.query("SELECT set_config('app.traveller_pending',$1,true)", ['d'.repeat(64)]);
    assert.equal((await client.query('SELECT 1 FROM traveller_signin_pending')).rowCount, 0);
    assert.equal(
      (await client.query('DELETE FROM traveller_signin_pending WHERE token_hash=$1', [otherHash]))
        .rowCount,
      0,
    );
  });
  await assert.rejects(
    db.tx(undefined, async (client) => {
      await client.query("SELECT set_config('app.traveller_pending',$1,true)", ['d'.repeat(64)]);
      await client.query(
        "INSERT INTO traveller_signin_pending(token_hash,issuer,subject_hash,provider,sealed,expires_at) VALUES($1,$2,$3,'google',$4,now()+interval '5 minutes')",
        [otherHash.replace(/.$/, '0'), issuer, 'e'.repeat(64), 'x'.repeat(60)],
      );
    }),
    /row-level security/,
  );
  // Registration needs the matching subject of the named pending record.
  await assert.rejects(
    db.tx(undefined, async (client) => {
      await client.query("SELECT set_config('app.traveller_pending',$1,true)", [otherHash]);
      await client.query('SELECT traveller_register($1,$2,$3,$4)', [
        randomUUID(),
        randomUUID(),
        'someone-else',
        'x',
      ]);
    }),
    /Subject does not match/,
  );
  await assert.rejects(
    db.tx(undefined, (client) =>
      client.query('SELECT traveller_register($1,$2,$3,$4)', [
        randomUUID(),
        randomUUID(),
        's',
        'x',
      ]),
    ),
    /not set/,
  );
  // The runtime role cannot write identities, audit rows, organisations or memberships, nor
  // call the issuer check directly.
  for (const sql of [
    `INSERT INTO user_identities(user_id,issuer,subject,provider) VALUES('${me.userId}','${issuer}','planted','google')`,
    `UPDATE user_identities SET user_id=user_id`,
    `INSERT INTO traveller_signin_events(user_id,action,provider) VALUES('${me.userId}','identity.signed_in','google')`,
    `INSERT INTO organisations(id,name,kind) VALUES('${randomUUID()}','x','individual')`,
    `INSERT INTO memberships(user_id,tenant_id,role) VALUES('${me.userId}','00000000-0000-4000-8000-000000000106','customer')`,
    `SELECT traveller_issuer_allowed('${issuer}')`,
  ])
    await assert.rejects(
      db.tx({ userId: me.userId, tenantId: me.tenantId }, (client) => client.query(sql)),
      /permission denied/,
      sql,
    );
  // Audit rows are append-only, even for the owner.
  await assert.rejects(
    db.pool.query("UPDATE traveller_signin_events SET provider='google' WHERE user_id=$1", [
      me.userId,
    ]),
    /Immutable record/,
  );
  await assert.rejects(
    db.pool.query('DELETE FROM traveller_signin_events WHERE user_id=$1', [me.userId]),
    /Immutable record/,
  );
  // One identity, one user: the unique key holds even for the owner.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO user_identities(user_id,issuer,subject,provider) VALUES($1,$2,$3,'google')",
      ['00000000-0000-4000-8000-000000000001', issuer, sub],
    ),
    /duplicate key/,
  );
});

test('ADR-054 configuration: all three values or none; production needs HTTPS and the app callback', () => {
  const env = {
    TRAVELLER_OIDC_ISSUER: issuer,
    TRAVELLER_OIDC_CLIENT_ID: clientId,
    TRAVELLER_OIDC_CLIENT_SECRET: 'synthetic-secret',
  };
  assert.equal(travellerOidc({}, true, 'https://eti.invalid', 4180), undefined);
  assert.throws(
    () => travellerOidc({ TRAVELLER_OIDC_ISSUER: issuer }, false, origin, 4180),
    /set together/,
  );
  assert.throws(
    () => travellerOidc({ ...env, TRAVELLER_OIDC_ISSUER: 'not a url' }, false, origin, 4180),
    /must be a URL/,
  );
  assert.throws(
    () =>
      travellerOidc(
        { ...env, TRAVELLER_OIDC_ISSUER: 'http://broker.invalid/' },
        true,
        'https://eti.invalid',
        4180,
      ),
    /HTTPS issuer/,
  );
  assert.equal(
    travellerOidc(env, true, 'https://eti.invalid', 4180)?.redirectUri,
    'https://eti.invalid/api/v1/auth/traveller/callback',
  );
  assert.equal(
    travellerOidc(env, false, origin, 4180)?.redirectUri,
    'http://127.0.0.1:4180/api/v1/auth/traveller/callback',
  );
  // The broker logout returns to the app origin (strict match in the broker blueprint).
  assert.equal(
    travellerOidc(env, false, origin, 4180)?.postLogoutRedirectUri,
    'http://127.0.0.1:5180/',
  );
  assert.equal(
    travellerOidc(env, true, 'https://eti.invalid', 4180)?.postLogoutRedirectUri,
    'https://eti.invalid/',
  );
  // loadConfig applies the same rules from the process environment.
  const names = Object.keys(env);
  const prior = names.map((name) => process.env[name]);
  try {
    process.env.TRAVELLER_OIDC_ISSUER = issuer;
    assert.throws(() => loadConfig(), /set together/);
    Object.assign(process.env, env);
    assert.equal(loadConfig().travellerOidc?.issuer, issuer);
  } finally {
    names.forEach((name, index) => {
      if (prior[index] === undefined) delete process.env[name];
      else process.env[name] = prior[index];
    });
  }
  assert.equal(displayName(undefined), 'Traveller');
  assert.equal(displayName('‮Anna\u0007  Specimen'), 'Anna Specimen');
  assert.equal(displayName('x'.repeat(300)).length, 160);
  assert.equal(providerFlag('wechat'), 'traveller.signin.wechat');
});

// ADR-055: linked sign-in methods in Account, against the same mocked issuer. Kept in this file
// so the provider flags this file switches are never toggled by a parallel test process.
const linkResult = (res: request.Response) => cookieValue(res, 'etravel_link_result');
/** A new traveller signed in through the broker (fresh session) with one identity. */
async function newTraveller(provider = 'google') {
  const sub = `synthetic-${randomUUID()}`;
  const done = await complete(sub, { provider });
  const accepted = await accept(done.agent).expect(201);
  const me = (await done.agent.get('/api/v1/me').expect(200)).body;
  return { agent: done.agent, csrf: accepted.body.csrf as string, me, sub };
}
type Traveller = Awaited<ReturnType<typeof newTraveller>>;
const methods = (t: Pick<Traveller, 'agent'>) => t.agent.get('/api/v1/account/sign-in-methods');
const linkStart = (t: Pick<Traveller, 'agent' | 'csrf'>, provider: string) =>
  t.agent
    .post('/api/v1/account/sign-in-methods/link')
    .set('Origin', origin)
    .set('X-CSRF-Token', t.csrf)
    .send({ provider });
const unlink = (t: Pick<Traveller, 'agent' | 'csrf'>, id: string) =>
  t.agent
    .delete(`/api/v1/account/sign-in-methods/${id}`)
    .set('Origin', origin)
    .set('X-CSRF-Token', t.csrf);
/** Start a link and let the broker "return" with `sub`; returns the callback response. */
async function link(t: Traveller, provider: string, sub: string, flow: Partial<Flow> = {}) {
  const started = await linkStart(t, provider).expect(200);
  const url = new URL(started.body.authorizeUrl);
  const code = `code-${randomUUID()}`;
  flows.set(code, {
    sub,
    nonce: url.searchParams.get('nonce')!,
    challenge: url.searchParams.get('code_challenge')!,
    hint: url.searchParams.get(providerHintParam) ?? undefined,
    ...flow,
  });
  const state = url.searchParams.get('state')!;
  const callback = await t.agent.get(`/api/v1/auth/traveller/callback?code=${code}&state=${state}`);
  return { callback, state, url, started };
}
const ownerOf = async (sub: string) =>
  (await db.pool.query('SELECT user_id FROM user_identities WHERE subject=$1', [sub])).rows.map(
    (r) => r.user_id,
  );
const events = async (userId: string) =>
  (
    await db.pool.query(
      "SELECT action,provider,reason FROM traveller_signin_events WHERE user_id=$1 AND action NOT IN ('identity.account_created','identity.signed_in') ORDER BY created_at,id",
      [userId],
    )
  ).rows;
const makeStale = (userId: string, value = "now()-interval '6 minutes'") =>
  db.pool.query(`UPDATE sessions SET authenticated_at=${value} WHERE user_id=$1`, [userId]);

test('ADR-055 list: own methods only, no subject, with providers and freshness', async () => {
  const t = await newTraveller('line');
  const body = (await methods(t).expect(200)).body;
  assert.deepEqual(Object.keys(body).sort(), ['fresh', 'methods', 'otp', 'providers']);
  assert.equal(body.fresh, true);
  assert.deepEqual(body.providers, [...travellerProviders]);
  assert.equal(body.methods.length, 1);
  assert.deepEqual(Object.keys(body.methods[0]).sort(), [
    'id',
    'lastUsedAt',
    'linkedAt',
    'provider',
  ]);
  assert.equal(body.methods[0].provider, 'line');
  assert.ok(!JSON.stringify(body).includes(t.sub), 'subject returned');
  assert.ok(!JSON.stringify(body).includes(issuer), 'issuer returned');
  // Unauthenticated: 401.
  await request(broker.getHttpServer()).get('/api/v1/account/sign-in-methods').expect(401);
});

test('ADR-055 link happy path: fresh session, idp_hint, single-use link transaction, broker logout', async () => {
  const t = await newTraveller('google');
  const linked = `synthetic-${randomUUID()}`;
  const { callback, state, url, started } = await link(t, 'microsoft', linked);
  // The authorization request matches sign-in: hint, S256, state, nonce; no prompt or max_age.
  assert.equal(url.origin + url.pathname, `${issuer}authorize/`);
  assert.equal(url.searchParams.get(providerHintParam), 'microsoft');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), redirectUri());
  assert.ok(url.searchParams.get('nonce'));
  assert.equal(url.searchParams.has('prompt'), false);
  assert.equal(url.searchParams.has('max_age'), false);
  assert.match(
    String(started.headers['set-cookie']),
    /etravel_traveller_link=[^;]+; Max-Age=600; Path=\/api\/v1\/auth\/traveller;.*HttpOnly; SameSite=Lax/,
  );
  // The link transaction never sat in the sign-in table.
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_oidc_transactions WHERE state_hash=$1', [
        hash(state),
      ])
    ).rowCount,
    0,
  );
  endsBrokerSession(callback);
  assert.equal(linkResult(callback), 'linked');
  // Linking does not open a new session.
  assert.equal(cookieValue(callback, 'etravel_session'), undefined);
  assert.deepEqual(await ownerOf(linked), [t.me.userId]);
  const list = (await methods(t).expect(200)).body.methods;
  assert.deepEqual(
    list.map((m: { provider: string }) => m.provider),
    ['google', 'microsoft'],
  );
  // Single use: the transaction is gone.
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_link_transactions WHERE state_hash=$1', [
        hash(state),
      ])
    ).rowCount,
    0,
  );
  await t.agent
    .get(`/api/v1/auth/traveller/callback?code=x&state=${state}`)
    .set('Cookie', `etravel_traveller_link=${state}`)
    .expect(400);
  // The linked identity now signs in to the same account, for its own provider only.
  const again = await complete(linked, { provider: 'microsoft' });
  endsBrokerSession(again.callback);
  assert.equal((await again.agent.get('/api/v1/me').expect(200)).body.userId, t.me.userId);
  assert.deepEqual(await events(t.me.userId), [
    { action: 'identity.linked', provider: 'microsoft', reason: null },
  ]);
  const dump = JSON.stringify((await db.pool.query('SELECT * FROM traveller_signin_events')).rows);
  assert.ok(!dump.includes(linked), 'subject in audit');
});

test('ADR-055 same identity again is a no-op; another user holding it is a collision', async () => {
  const a = await newTraveller('google');
  const same = await link(a, 'google', a.sub);
  endsBrokerSession(same.callback);
  assert.equal(linkResult(same.callback), 'unchanged');
  assert.equal((await methods(a).expect(200)).body.methods.length, 1);
  const b = await newTraveller('facebook');
  const taken = await link(b, 'google', a.sub);
  endsBrokerSession(taken.callback);
  assert.equal(linkResult(taken.callback), 'collision');
  assert.deepEqual(await ownerOf(a.sub), [a.me.userId]);
  assert.equal((await methods(b).expect(200)).body.methods.length, 1);
  assert.deepEqual(await events(b.me.userId), [
    { action: 'identity.link_refused', provider: 'google', reason: 'collision' },
  ]);
  assert.deepEqual(await events(a.me.userId), []);
});

test('ADR-055 the idp claim must name the provider being linked', async () => {
  const t = await newTraveller('google');
  const sub = `synthetic-${randomUUID()}`;
  for (const idp of ['google', null]) {
    const { callback } = await link(t, 'facebook', sub, { idp });
    endsBrokerSession(callback);
    assert.equal(linkResult(callback), 'refused');
  }
  assert.deepEqual(await ownerOf(sub), []);
  assert.deepEqual(await events(t.me.userId), [
    { action: 'identity.link_refused', provider: 'facebook', reason: 'idp_mismatch' },
    { action: 'identity.link_refused', provider: 'facebook', reason: 'idp_missing' },
  ]);
  // A forged token (wrong audience) is refused before anything is linked.
  const forged = await linkStart(t, 'line').expect(200);
  const url = new URL(forged.body.authorizeUrl);
  const code = `code-${randomUUID()}`;
  flows.set(code, {
    sub,
    nonce: url.searchParams.get('nonce')!,
    challenge: url.searchParams.get('code_challenge')!,
    aud: 'eti',
  });
  await t.agent
    .get(`/api/v1/auth/traveller/callback?code=${code}&state=${url.searchParams.get('state')}`)
    .expect(401);
  assert.deepEqual(await ownerOf(sub), []);
});

test('ADR-055 stale sign-in, missing CSRF, wrong origin and switched-off provider are refused', async () => {
  const t = await newTraveller('google');
  // CSRF and origin come first.
  await t.agent
    .post('/api/v1/account/sign-in-methods/link')
    .set('Origin', origin)
    .send({ provider: 'line' })
    .expect(403)
    .expect(({ body }) => assert.equal(body.error.code, 'CSRF_DENIED'));
  await t.agent
    .post('/api/v1/account/sign-in-methods/link')
    .set('Origin', 'https://evil.example')
    .set('X-CSRF-Token', t.csrf)
    .send({ provider: 'line' })
    .expect(403)
    .expect(({ body }) => assert.equal(body.error.code, 'ORIGIN_DENIED'));
  await t.agent
    .delete(`/api/v1/account/sign-in-methods/${randomUUID()}`)
    .set('Origin', origin)
    .expect(403)
    .expect(({ body }) => assert.equal(body.error.code, 'CSRF_DENIED'));
  await linkStart(t, 'github').expect(400);
  await setFlags(false, ['line']);
  try {
    await linkStart(t, 'line').expect(404);
  } finally {
    await setFlags(true, ['line']);
  }
  // Over five minutes since the sign-in (or a session from before migration 044): refused.
  for (const value of ["now()-interval '6 minutes'", 'NULL']) {
    await makeStale(t.me.userId, value);
    assert.equal((await methods(t).expect(200)).body.fresh, false);
    await linkStart(t, 'line')
      .expect(403)
      .expect(({ body }) => assert.equal(body.error.code, 'REAUTH_REQUIRED'));
    const id = (await methods(t)).body.methods[0].id;
    await unlink(t, id)
      .expect(403)
      .expect(({ body }) => assert.equal(body.error.code, 'REAUTH_REQUIRED'));
  }
  assert.equal(
    (
      await db.pool.query('SELECT 1 FROM traveller_link_transactions WHERE user_id=$1', [
        t.me.userId,
      ])
    ).rowCount,
    0,
  );
  assert.deepEqual(await events(t.me.userId), [
    { action: 'identity.link_refused', provider: 'line', reason: 'stale_session' },
    { action: 'identity.unlink_refused', provider: null, reason: 'stale_session' },
    { action: 'identity.link_refused', provider: 'line', reason: 'stale_session' },
    { action: 'identity.unlink_refused', provider: null, reason: 'stale_session' },
  ]);
  // A new real sign-in is fresh again; nothing else refreshes it.
  const again = await complete(t.sub);
  endsBrokerSession(again.callback);
  const csrf = (await again.agent.get('/api/v1/auth/session').expect(200)).body.csrf;
  assert.equal((await methods({ agent: again.agent }).expect(200)).body.fresh, true);
  // L3: /me tells the screen this account can manage sign-in methods.
  assert.equal((await again.agent.get('/api/v1/me').expect(200)).body.signInMethods, true);
  await linkStart({ agent: again.agent, csrf }, 'line').expect(200);
});

test('ADR-055 staff, partner and development users cannot manage sign-in methods', async () => {
  for (const userId of [
    '00000000-0000-4000-8000-000000000002',
    // A development customer has no identity row: not a traveller account either.
    '00000000-0000-4000-8000-000000000006',
  ]) {
    const agent = request.agent(broker.getHttpServer());
    const { csrf } = (
      await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201)
    ).body;
    // L3: /me says no, so the screen never calls the list endpoint for these accounts.
    assert.equal((await agent.get('/api/v1/me').expect(200)).body.signInMethods, false);
    await agent
      .get('/api/v1/account/sign-in-methods')
      .expect(403)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_TRAVELLER'));
    await linkStart({ agent, csrf }, 'google')
      .expect(403)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_TRAVELLER'));
    await unlink({ agent, csrf }, randomUUID()).expect(403);
    assert.deepEqual((await events(userId)).slice(-2), [
      { action: 'identity.link_refused', provider: 'google', reason: 'not_traveller' },
      { action: 'identity.unlink_refused', provider: null, reason: 'not_traveller' },
    ]);
  }
  // The definer functions refuse them too, whatever the API does.
  await db.tx({ userId: '00000000-0000-4000-8000-000000000002', tenantId: '' }, async (client) => {
    assert.equal(
      (await client.query('SELECT traveller_link($1,$2,$3) AS r', [issuer, 'x', 'google'])).rows[0]
        .r,
      'not_traveller',
    );
    assert.equal(
      (await client.query('SELECT traveller_unlink($1) AS r', [randomUUID()])).rows[0].r,
      'not_traveller',
    );
  });
  await db.tx(undefined, async (client) => {
    assert.equal(
      (await client.query('SELECT traveller_link($1,$2,$3) AS r', [issuer, 'x', 'google'])).rows[0]
        .r,
      'not_traveller',
    );
  });
});

test('ADR-055 a link transaction is bound to its session, single use and expires', async () => {
  const t = await newTraveller('google');
  const sub = `synthetic-${randomUUID()}`;
  // Expired.
  const first = await linkStart(t, 'line').expect(200);
  const state = new URL(first.body.authorizeUrl).searchParams.get('state')!;
  await db.pool.query(
    "UPDATE traveller_link_transactions SET created_at=now()-interval '20 minutes',expires_at=now()-interval '11 minutes' WHERE state_hash=$1",
    [hash(state)],
  );
  await t.agent
    .get(`/api/v1/auth/traveller/callback?code=x&state=${state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  // The database refuses a link transaction that lives longer than ten minutes.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO traveller_link_transactions(state_hash,user_id,session_hash,verifier,nonce,provider,expires_at) VALUES($1,$2,$3,'v','n','google',now()+interval '11 minutes')",
      ['f'.repeat(64), t.me.userId, 'f'.repeat(64)],
    ),
    /check constraint/,
  );
  // Another session of the same user, and another user's session, cannot redeem it.
  const started = await linkStart(t, 'line').expect(200);
  const url = new URL(started.body.authorizeUrl);
  const code = `code-${randomUUID()}`;
  flows.set(code, {
    sub,
    nonce: url.searchParams.get('nonce')!,
    challenge: url.searchParams.get('code_challenge')!,
    hint: 'line',
  });
  const s = url.searchParams.get('state')!;
  const other = await newTraveller('google');
  await other.agent
    .get(`/api/v1/auth/traveller/callback?code=${code}&state=${s}`)
    .set('Cookie', `etravel_traveller_link=${s}`)
    .expect(400);
  const sameUser = await complete(t.sub);
  await sameUser.agent
    .get(`/api/v1/auth/traveller/callback?code=${code}&state=${s}`)
    .set('Cookie', `etravel_traveller_link=${s}`)
    .expect(400);
  // Signed out: no session, no link.
  await request(broker.getHttpServer())
    .get(`/api/v1/auth/traveller/callback?code=${code}&state=${s}`)
    .set('Cookie', `etravel_traveller_link=${s}`)
    .expect(401);
  assert.deepEqual(await ownerOf(sub), []);
  // RLS: another user cannot see or plant a link transaction.
  await db.tx({ userId: other.me.userId, tenantId: other.me.tenantId }, async (client) => {
    assert.equal(
      (
        await client.query('SELECT 1 FROM traveller_link_transactions WHERE user_id=$1', [
          t.me.userId,
        ])
      ).rowCount,
      0,
    );
  });
  await assert.rejects(
    db.tx({ userId: other.me.userId, tenantId: other.me.tenantId }, (client) =>
      client.query(
        "INSERT INTO traveller_link_transactions(state_hash,user_id,session_hash,verifier,nonce,provider,expires_at) VALUES($1,$2,$3,'v','n','google',now()+interval '5 minutes')",
        ['e'.repeat(64), t.me.userId, 'e'.repeat(64)],
      ),
    ),
    /row-level security/,
  );
});

test('ADR-055 two users racing for one identity end with exactly one owner', async () => {
  const sub = `synthetic-${randomUUID()}`;
  const [a, b] = await Promise.all([newTraveller('google'), newTraveller('line')]);
  const results = await Promise.all([link(a, 'wechat', sub), link(b, 'wechat', sub)]);
  assert.deepEqual(results.map((r) => linkResult(r.callback)).sort(), ['collision', 'linked']);
  const owners = await ownerOf(sub);
  assert.equal(owners.length, 1);
  assert.ok([a.me.userId, b.me.userId].includes(owners[0]));
});

test('ADR-055 unlink: own rows only, never the last method, concurrent unlinks keep one', async () => {
  const t = await newTraveller('google');
  const extra = `synthetic-${randomUUID()}`;
  assert.equal(linkResult((await link(t, 'microsoft', extra)).callback), 'linked');
  const list = (await methods(t).expect(200)).body.methods as { id: string; provider: string }[];
  const google = list.find((m) => m.provider === 'google')!,
    microsoft = list.find((m) => m.provider === 'microsoft')!;
  // Another user's row is not found (and not changed).
  const other = await newTraveller('line');
  const otherId = (await methods(other).expect(200)).body.methods[0].id;
  await unlink(t, otherId).expect(404);
  await unlink(t, 'not-a-uuid').expect(404);
  assert.equal((await methods(other).expect(200)).body.methods.length, 1);
  // Remove the linked method: it no longer signs in to this account.
  assert.deepEqual((await unlink(t, microsoft.id).expect(200)).body, { status: 'UNLINKED' });
  assert.deepEqual(await ownerOf(extra), []);
  const after = await complete(extra, { provider: 'microsoft' });
  endsBrokerSession(after.callback, 'consent');
  // The last method stays.
  await unlink(t, google.id)
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'LAST_METHOD'));
  assert.deepEqual(await ownerOf(t.sub), [t.me.userId]);
  assert.deepEqual(await events(t.me.userId), [
    { action: 'identity.linked', provider: 'microsoft', reason: null },
    { action: 'identity.unlink_refused', provider: null, reason: 'not_found' },
    { action: 'identity.unlinked', provider: 'microsoft', reason: null },
    { action: 'identity.unlink_refused', provider: null, reason: 'last_method' },
  ]);
  // Two methods removed at once: exactly one goes.
  const u = await newTraveller('google');
  assert.equal(
    linkResult((await link(u, 'facebook', `synthetic-${randomUUID()}`)).callback),
    'linked',
  );
  const ids = (await methods(u).expect(200)).body.methods.map((m: { id: string }) => m.id);
  const both = await Promise.all(ids.map((id: string) => unlink(u, id)));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await methods(u).expect(200)).body.methods.length, 1);
  // The runtime role still cannot delete identity rows directly.
  await assert.rejects(
    db.tx({ userId: u.me.userId, tenantId: u.me.tenantId }, (client) =>
      client.query('DELETE FROM user_identities WHERE user_id=$1', [u.me.userId]),
    ),
    /permission denied/,
  );
});
