import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { ageOn, type SavedPerson } from '../shared/contracts.js';

// Family and friends profiles (ADR-026). Each run makes its own synthetic tenants and users,
// so it never changes flags or rows that other test files rely on. Document numbers are
// obviously synthetic (ICAO specimen style), never real.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const ids = {
  t1: randomUUID(),
  t2: randomUUID(),
  dark: randomUUID(),
  operator: randomUUID(),
  a: randomUUID(),
  b: randomUUID(),
  c: randomUUID(),
  d: randomUUID(),
  e: randomUUID(),
};
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let A: Actor, B: Actor, C: Actor, D: Actor, E: Actor;

const yearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const adult = (name: string, documentNumber: string) => ({
  relationship: 'friend',
  name,
  nationality: 'la',
  birthDate: yearsAgo(30),
  documentNumber,
});

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const call = (
  a: Actor,
  method: 'get' | 'post' | 'put' | 'delete',
  path: string,
  body?: unknown,
) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  const tenants: [string, string][] = [
    [ids.t1, 'People test family'],
    [ids.t2, 'People test claimant'],
    [ids.dark, 'People test dark'],
    [ids.operator, 'People test operator'],
  ];
  for (const [id, name] of tenants)
    await db.pool.query("INSERT INTO organisations(id,name,kind) VALUES($1,$2,'individual')", [
      id,
      name,
    ]);
  const users: [string, string, string][] = [
    [ids.a, ids.t1, 'customer'],
    [ids.b, ids.t1, 'customer'],
    [ids.c, ids.t2, 'customer'],
    [ids.d, ids.dark, 'customer'],
    [ids.e, ids.operator, 'submitter'],
  ];
  for (const [user, tenant, role] of users) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'local-development',$1::text,'People test user')",
      [user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  for (const tenant of [ids.t1, ids.t2, ids.operator])
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'traveller.app',$2,true)",
      [randomUUID(), tenant],
    );
  [A, B, C, D, E] = await Promise.all([ids.a, ids.b, ids.c, ids.d, ids.e].map(signIn));
});
after(async () => {
  await db?.pool.query('DELETE FROM feature_flag_rules WHERE tenant_id=ANY($1::uuid[])', [
    [ids.t1, ids.t2, ids.operator],
  ]);
  await app?.close();
});

test('age is whole years on the given day', () => {
  assert.equal(ageOn('2008-12-04', '2026-12-03'), 17);
  assert.equal(ageOn('2008-12-03', '2026-12-03'), 18);
  assert.equal(ageOn('2000-02-29', '2026-02-28'), 25);
  assert.equal(ageOn('2030-01-01', '2026-12-03'), null);
  assert.equal(ageOn('not-a-date', '2026-12-03'), null);
});

test('saved people: dark without the flag, traveller role only', async () => {
  assert.equal((await call(D, 'get', '/people').expect(404)).body.error.code, 'NOT_FOUND');
  await call(D, 'post', '/people', adult('Dark Person', 'X00000001')).expect(404);
  assert.equal((await call(E, 'get', '/people').expect(403)).body.error.code, 'ROLE_DENIED');
  // Writes still need the CSRF token.
  await A.agent
    .post('/api/v1/people')
    .set('Origin', origin)
    .send(adult('No Csrf', 'X00000002'))
    .expect(403);
});

test('saved people: CRUD, sealed storage, masked responses and version checks', async () => {
  const doc = 'L898902C3';
  const created = (await call(A, 'post', '/people', adult('Anna Specimen', doc)).expect(201))
    .body as SavedPerson;
  assert.equal(created.nationality, 'LA');
  assert.equal(created.version, 1);
  assert.equal(created.age, 30);
  assert.equal(created.documentHint, '2C3');
  assert.deepEqual(created.claim, { status: 'none' });
  assert.ok(!JSON.stringify(created).includes(doc), 'no raw document number in the response');

  // Sealed at rest: neither the name nor the document number is stored in clear.
  const stored = (await db.pool.query('SELECT payload FROM saved_people WHERE id=$1', [created.id]))
    .rows[0].payload as string;
  // The payload is base64 AES-GCM output, which can contain any 4-letter run such as "Anna" by
  // chance; check the sealed bytes instead, where a chance match is about 1 in 4 billion.
  // Key version prefix (S10, ADR-097), then base64.
  assert.match(stored, /^v1:[A-Za-z0-9+/]+=*$/);
  const sealed = Buffer.from(stored.slice(3), 'base64');
  assert.ok(!sealed.includes(Buffer.from(doc)) && !sealed.includes(Buffer.from('Anna')));
  assert.ok(!stored.includes(doc));

  // Validation: future birth dates, unknown fields and relationships are refused.
  for (const bad of [
    { ...adult('Future Born', 'X00000003'), birthDate: '2999-01-01' },
    { ...adult('Extra Field', 'X00000004'), age: 30 },
    { ...adult('Bad Relation', 'X00000005'), relationship: 'cousin' },
    { ...adult('No Document', 'X00000006'), documentNumber: '' },
  ])
    await call(A, 'post', '/people', bad).expect(400);

  // One "self" per purchaser.
  await call(A, 'post', '/people', {
    ...adult('Self Specimen', 'X00000007'),
    relationship: 'self',
  }).expect(201);
  const twice = await call(A, 'post', '/people', {
    ...adult('Self Again', 'X00000008'),
    relationship: 'self',
  }).expect(409);
  assert.equal(twice.body.error.code, 'SELF_EXISTS');

  const list = (await call(A, 'get', '/people').expect(200)).body;
  assert.equal(list.limit, 50);
  assert.equal(list.items[0].relationship, 'self');
  assert.ok(list.items.some((p: SavedPerson) => p.id === created.id));
  assert.ok(!JSON.stringify(list).includes(doc));

  // Edit without a document number keeps the stored one; a stale version is a conflict.
  const edited = (
    await call(A, 'put', `/people/${created.id}`, {
      relationship: 'spouse_partner',
      name: 'Anna Specimen-Edit',
      nationality: 'TH',
      birthDate: yearsAgo(31),
      expectedVersion: 1,
    }).expect(200)
  ).body as SavedPerson;
  assert.equal(edited.version, 2);
  assert.equal(edited.relationship, 'spouse_partner');
  assert.equal(edited.documentHint, doc.slice(-3));
  const stale = await call(A, 'put', `/people/${created.id}`, {
    ...adult('Lost Update', 'X00000009'),
    expectedVersion: 1,
  }).expect(409);
  assert.equal(stale.body.error.code, 'PERSON_CHANGED');

  // Copy for a draft is the one response that carries the full document number.
  const copy = (await call(A, 'post', '/people/travellers', { ids: [created.id] }).expect(201))
    .body;
  assert.deepEqual(copy.travellers, [
    { name: 'Anna Specimen-Edit', nationality: 'TH', birthDate: yearsAgo(31), documentNumber: doc },
  ]);

  // Delete needs the current version.
  await call(A, 'delete', `/people/${created.id}?expectedVersion=1`).expect(409);
  await call(A, 'delete', `/people/${created.id}`).expect(400);
  await call(A, 'delete', `/people/${created.id}?expectedVersion=2`).expect(200);
  await call(A, 'put', `/people/${created.id}`, {
    ...adult('Gone', 'X00000010'),
    expectedVersion: 2,
  }).expect(404);
  await call(A, 'post', '/people/travellers', { ids: [created.id] }).expect(404);
});

test('H5: saved people keep gender and pass it to a draft roster; bad values are refused', async () => {
  const doc = 'G00000021';
  await call(A, 'post', '/people', { ...adult('Bad Gender', 'G00000022'), gender: 'Q' }).expect(
    400,
  );
  const created = (
    await call(A, 'post', '/people', { ...adult('Gina Specimen', doc), gender: 'F' }).expect(201)
  ).body as SavedPerson;
  assert.equal(created.gender, 'F');
  const copy = (await call(A, 'post', '/people/travellers', { ids: [created.id] }).expect(201))
    .body;
  assert.equal(copy.travellers[0].gender, 'F');
  const edited = (
    await call(A, 'put', `/people/${created.id}`, {
      ...adult('Gina Specimen', doc),
      gender: 'X',
      expectedVersion: 1,
    }).expect(200)
  ).body as SavedPerson;
  assert.equal(edited.gender, 'X');
  // A person saved without gender copies without one, so the roster asks for it.
  const plain = (await call(A, 'post', '/people', adult('Pat Specimen', 'G00000023')).expect(201))
    .body as SavedPerson;
  const plainCopy = (await call(A, 'post', '/people/travellers', { ids: [plain.id] }).expect(201))
    .body;
  assert.equal(plainCopy.travellers[0].gender, undefined);
});

test('saved people: another user in the tenant and another tenant can neither read nor change', async () => {
  const doc = 'X12345678';
  const person = (await call(A, 'post', '/people', adult('Private Person', doc)).expect(201))
    .body as SavedPerson;
  for (const other of [B, C]) {
    const list = (await call(other, 'get', '/people').expect(200)).body;
    assert.ok(!list.items.some((p: SavedPerson) => p.id === person.id));
    assert.ok(!JSON.stringify(list).includes(doc));
    await call(other, 'put', `/people/${person.id}`, {
      ...adult('Hijack', 'X00000011'),
      expectedVersion: 1,
    }).expect(404);
    await call(other, 'delete', `/people/${person.id}?expectedVersion=1`).expect(404);
    await call(other, 'post', '/people/travellers', { ids: [person.id] }).expect(404);
    await call(other, 'post', `/people/${person.id}/claim-link`).expect(404);
    await call(other, 'delete', `/people/${person.id}/claim-link`).expect(404);
  }
  // C cannot select A's tenant at all.
  const forged = await call({ ...C, tenant: ids.t1 }, 'get', '/people').expect(403);
  assert.equal(forged.body.error.code, 'NO_MEMBERSHIP');

  // Runtime-role evidence: RLS hides the row from B and refuses writes on A's behalf.
  await db.tx({ userId: ids.b, tenantId: ids.t1 }, async (client) => {
    assert.equal(
      (await client.query('SELECT count(*) FROM saved_people WHERE id=$1', [person.id])).rows[0]
        .count,
      '0',
    );
  });
  await assert.rejects(
    db.tx({ userId: ids.b, tenantId: ids.t1 }, (client) =>
      client.query(
        "INSERT INTO saved_people(id,tenant_id,owner_id,relationship,payload) VALUES($1,$2,$3,'friend','x')",
        [randomUUID(), ids.t1, ids.a],
      ),
    ),
    /row-level security/,
  );
  await db.tx({ userId: ids.c, tenantId: ids.t2 }, async (client) => {
    assert.equal((await client.query('SELECT count(*) FROM saved_people')).rows[0].count, '0');
    assert.equal(
      (await client.query('SELECT count(*) FROM saved_person_claim_links')).rows[0].count,
      '0',
    );
  });
  // The owner cannot write a claim directly; only the redeem function records one.
  await assert.rejects(
    db.tx({ userId: ids.a, tenantId: ids.t1 }, (client) =>
      client.query('UPDATE saved_people SET claimed_by=$1,claimed_at=now() WHERE id=$2', [
        ids.a,
        person.id,
      ]),
    ),
    /permission denied/,
  );
  // A deactivated member loses access to their own saved people.
  await db.pool.query('UPDATE memberships SET active=false WHERE user_id=$1', [ids.a]);
  try {
    await db.tx({ userId: ids.a, tenantId: ids.t1 }, async (client) => {
      assert.equal((await client.query('SELECT count(*) FROM saved_people')).rows[0].count, '0');
    });
  } finally {
    await db.pool.query('UPDATE memberships SET active=true WHERE user_id=$1', [ids.a]);
  }
});

test('claim links: adults only, hash stored, single use, expiring, recorded intent only', async () => {
  const child = (
    await call(A, 'post', '/people', {
      ...adult('Child Specimen', 'X00000020'),
      relationship: 'child',
      birthDate: yearsAgo(18, 1),
    }).expect(201)
  ).body as SavedPerson;
  assert.equal(child.age, 17);
  assert.equal(
    (await call(A, 'post', `/people/${child.id}/claim-link`).expect(422)).body.error.code,
    'CLAIM_CHILD',
  );
  const self = (
    await call(B, 'post', '/people', {
      ...adult('B Self', 'X00000024'),
      relationship: 'self',
    }).expect(201)
  ).body as SavedPerson;
  assert.equal(
    (await call(B, 'post', `/people/${self.id}/claim-link`).expect(422)).body.error.code,
    'CLAIM_SELF',
  );

  const friend = (await call(A, 'post', '/people', adult('Claim Friend', 'X00000021')).expect(201))
    .body as SavedPerson;
  const first = (await call(A, 'post', `/people/${friend.id}/claim-link`).expect(201)).body;
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  const hours = (Date.parse(first.expiresAt) - Date.now()) / 3_600_000;
  assert.ok(hours > 71 && hours <= 72, String(hours));
  // Only the hash is stored.
  const rows = (
    await db.pool.query('SELECT token_hash FROM saved_person_claim_links WHERE person_id=$1', [
      friend.id,
    ])
  ).rows;
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, first.token);
  assert.match(rows[0].token_hash, /^[0-9a-f]{64}$/);
  const listed = (await call(A, 'get', '/people').expect(200)).body.items.find(
    (p: SavedPerson) => p.id === friend.id,
  );
  assert.equal(listed.claim.status, 'link_active');
  assert.ok(!JSON.stringify(listed).includes(first.token));

  // A new link replaces the old one.
  const second = (await call(A, 'post', `/people/${friend.id}/claim-link`).expect(201)).body;
  assert.equal(
    (await call(C, 'post', '/people/claims', { token: first.token }).expect(404)).body.error.code,
    'CLAIM_LINK_INVALID',
  );
  // The purchaser cannot claim their own link; a malformed token is a validation error.
  assert.equal(
    (await call(A, 'post', '/people/claims', { token: second.token }).expect(409)).body.error.code,
    'CLAIM_OWN_LINK',
  );
  await call(C, 'post', '/people/claims', { token: 'short' }).expect(400);
  // The flag gates redemption too.
  await call(D, 'post', '/people/claims', { token: second.token }).expect(404);

  const claimed = (await call(C, 'post', '/people/claims', { token: second.token }).expect(201))
    .body;
  assert.deepEqual(claimed, { status: 'CLAIM_RECORDED', accessGranted: false });
  assert.equal(
    (await call(B, 'post', '/people/claims', { token: second.token }).expect(409)).body.error.code,
    'CLAIM_LINK_USED',
  );
  const after = (await call(A, 'get', '/people').expect(200)).body.items.find(
    (p: SavedPerson) => p.id === friend.id,
  );
  assert.equal(after.claim.status, 'claimed');
  assert.ok(!('claimedBy' in after.claim), 'the claimant identity is not shown');
  assert.equal(
    (await call(A, 'post', `/people/${friend.id}/claim-link`).expect(409)).body.error.code,
    'ALREADY_CLAIMED',
  );
  // Recorded intent only: the claimant still sees none of the purchaser's cases.
  const cases = (await call(C, 'get', '/cases').expect(200)).body;
  assert.ok(!JSON.stringify(cases).includes('Claim Friend'));

  // Expiry.
  const late = (await call(A, 'post', '/people', adult('Late Friend', 'X00000022')).expect(201))
    .body as SavedPerson;
  const expiring = (await call(A, 'post', `/people/${late.id}/claim-link`).expect(201)).body;
  // Claim links are immutable to everyone, so the test moves the clock by lifting the guard.
  await db.pool.query(
    'ALTER TABLE saved_person_claim_links DISABLE TRIGGER saved_person_claim_links_guard',
  );
  try {
    await db.pool.query(
      "UPDATE saved_person_claim_links SET created_at=created_at-interval '4 days', expires_at=expires_at-interval '4 days' WHERE person_id=$1",
      [late.id],
    );
  } finally {
    await db.pool.query(
      'ALTER TABLE saved_person_claim_links ENABLE TRIGGER saved_person_claim_links_guard',
    );
  }
  assert.equal(
    (await call(C, 'post', '/people/claims', { token: expiring.token }).expect(410)).body.error
      .code,
    'CLAIM_LINK_EXPIRED',
  );

  // Editing the person cancels an unused link; so does an explicit revoke.
  const edit = (await call(A, 'post', `/people/${late.id}/claim-link`).expect(201)).body;
  await call(A, 'put', `/people/${late.id}`, {
    ...adult('Late Friend Edited', 'X00000023'),
    expectedVersion: 1,
  }).expect(200);
  await call(C, 'post', '/people/claims', { token: edit.token }).expect(404);
  const revoked = (await call(A, 'post', `/people/${late.id}/claim-link`).expect(201)).body;
  await call(A, 'delete', `/people/${late.id}/claim-link`).expect(200);
  await call(C, 'post', '/people/claims', { token: revoked.token }).expect(404);

  // Deleting a person removes its links.
  await call(A, 'delete', `/people/${late.id}?expectedVersion=2`).expect(200);
  assert.equal(
    (
      await db.pool.query('SELECT count(*) FROM saved_person_claim_links WHERE person_id=$1', [
        late.id,
      ])
    ).rows[0].count,
    '0',
  );
});
