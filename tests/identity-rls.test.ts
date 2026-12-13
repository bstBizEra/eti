import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';

// Row-level security on users, organisations and sessions (ADR-087, migration 073). Every
// check runs through Database.tx, i.e. as the NOBYPASSRLS runtime role with the request
// context the API would set; the superuser pool only seeds dedicated rows.

let db: Database;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const tenant = randomUUID();
const alice = randomUUID(),
  bob = randomUUID(),
  carol = randomUUID(),
  carolTenant = randomUUID();
const aliceToken = randomBytes(32).toString('base64url'),
  bobToken = randomBytes(32).toString('base64url');

before(async () => {
  db = new Database(loadConfig());
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'rls-test',$1::text,'Alice RLS'),($2::uuid,'rls-test',$2::text,'Bob RLS')",
    [alice, bob],
  );
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'RLS test agency','agency'),($2,'Personal travel workspace','individual')",
    [tenant, carolTenant],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'rls-test',$1::text,'Carol RLS')",
    [carol],
  );
  await db.pool.query(
    "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$3,'preparer'),($2,$3,'preparer'),($4,$5,'customer')",
    [alice, bob, tenant, carol, carolTenant],
  );
  await db.pool.query(
    "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at) VALUES($1,$2,'csrf-a',now()+interval '1 hour',now()),($3,$4,'csrf-b',now()+interval '1 hour',now()),($5,$2,'old',now()-interval '1 hour',now()-interval '2 hours')",
    [hash(aliceToken), alice, hash(bobToken), bob, hash(randomUUID())],
  );
});

after(async () => {
  await db.pool.query('DELETE FROM sessions WHERE user_id=ANY($1::uuid[])', [[alice, bob]]);
  await db.pool.query('DELETE FROM memberships WHERE user_id=ANY($1::uuid[])', [
    [alice, bob, carol],
  ]);
  await db.pool.query('DELETE FROM organisations WHERE id=ANY($1::uuid[])', [
    [tenant, carolTenant],
  ]);
  await db.pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [[alice, bob, carol]]);
  await db.onModuleDestroy();
});

const asAlice = { userId: alice, tenantId: '' };
const inTenant = { userId: alice, tenantId: tenant };

test('ADR-087 the runtime role reads and changes only its own sessions', async () => {
  const seen = await db.tx(asAlice, (c) =>
    c.query<{ user_id: string }>('SELECT user_id FROM sessions WHERE user_id=ANY($1::uuid[])', [
      [alice, bob],
    ]),
  );
  assert.ok(seen.rows.length >= 1);
  assert.ok(seen.rows.every((r) => r.user_id === alice));
  // Bob's session is invisible to Alice: no read, no delete, no insert in his name.
  const deleted = await db.tx(asAlice, (c) =>
    c.query('DELETE FROM sessions WHERE token_hash=$1', [hash(bobToken)]),
  );
  assert.equal(deleted.rowCount, 0);
  await assert.rejects(
    db.tx(asAlice, (c) =>
      c.query(
        "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,authenticated_at) VALUES($1,$2,'x',now()+interval '1 hour',now())",
        [hash(randomUUID()), bob],
      ),
    ),
    /row-level security/,
  );
  // With no signed-in context nothing is visible at all.
  const anonymous = await db.tx(undefined, (c) =>
    c.query('SELECT count(*)::int AS n FROM sessions'),
  );
  assert.equal(anonymous.rows[0].n, 0);
});

test('ADR-087 pre-sign-in steps go through definer functions that return only what is needed', async () => {
  const found = await db.tx(
    undefined,
    async (c) =>
      (await c.query('SELECT * FROM auth_session_lookup($1,$2)', [hash(bobToken), 'web'])).rows,
  );
  assert.deepEqual(Object.keys(found[0]).sort(), ['active', 'csrf', 'kind', 'name', 'user_id']);
  assert.equal(found[0].user_id, bob);
  assert.equal(found[0].active, true);
  // A web token is never found as a native one.
  const native = await db.tx(
    undefined,
    async (c) =>
      (await c.query('SELECT * FROM auth_session_lookup($1,$2)', [hash(bobToken), 'native'])).rows,
  );
  assert.equal(native.length, 0);
  const fresh = await db.tx(
    undefined,
    async (c) => (await c.query('SELECT auth_session_fresh($1,600) AS f', [hash(bobToken)])).rows,
  );
  assert.equal(fresh[0].f, true);
  // Purge removes every user's expired rows; live ones stay.
  await db.tx(undefined, (c) => c.query('SELECT auth_sessions_purge()'));
  const left = await db.pool.query(
    'SELECT count(*)::int AS n FROM sessions WHERE user_id=ANY($1::uuid[])',
    [[alice, bob]],
  );
  assert.equal(left.rows[0].n, 2);
  await db.tx(undefined, (c) => c.query('SELECT auth_session_end($1,$2)', [hash(bobToken), 'web']));
  const gone = await db.pool.query('SELECT 1 FROM sessions WHERE token_hash=$1', [hash(bobToken)]);
  assert.equal(gone.rowCount, 0);
});

test('ADR-087 users and organisations are readable only in a signed-in context, never the issuer subject', async () => {
  const anonymousUsers = await db.tx(undefined, (c) =>
    c.query('SELECT id FROM users WHERE id=ANY($1::uuid[])', [[alice, bob]]),
  );
  assert.equal(anonymousUsers.rowCount, 0);
  const anonymousOrgs = await db.tx(undefined, (c) =>
    c.query('SELECT id FROM organisations WHERE id=$1', [tenant]),
  );
  assert.equal(anonymousOrgs.rowCount, 0);
  // Signed in, a colleague's name resolves in the shared tenant (member lists, approvals).
  const names = await db.tx(inTenant, (c) =>
    c.query<{ name: string }>('SELECT name FROM users WHERE id=$1', [bob]),
  );
  assert.equal(names.rows[0].name, 'Bob RLS');
  const org = await db.tx(asAlice, (c) =>
    c.query<{ name: string }>('SELECT name FROM organisations WHERE id=$1', [tenant]),
  );
  assert.equal(org.rows[0].name, 'RLS test agency');
  await assert.rejects(
    db.tx(asAlice, (c) => c.query('SELECT subject FROM users WHERE id=$1', [bob])),
    /permission denied/,
  );
  await assert.rejects(
    db.tx(asAlice, (c) => c.query("UPDATE users SET name='Changed' WHERE id=$1", [alice])),
    /permission denied/,
  );
});

test('S4 (ADR-097): no cross-tenant name, issuer or sign-in times for the runtime role', async () => {
  // Carol shares no tenant and no record with Alice: her row is invisible, also by name.
  const cross = await db.tx(inTenant, (c) =>
    c.query('SELECT id FROM users WHERE id=ANY($1::uuid[])', [[carol]]),
  );
  assert.equal(cross.rowCount, 0);
  const all = await db.tx(inTenant, (c) =>
    c.query<{ id: string }>('SELECT id FROM users WHERE id=ANY($1::uuid[])', [[alice, bob, carol]]),
  );
  assert.deepEqual(all.rows.map((r) => r.id).sort(), [alice, bob].sort());
  // Outside the shared tenant Bob is not visible either; Alice still sees herself.
  const outside = await db.tx(asAlice, (c) =>
    c.query<{ id: string }>('SELECT id FROM users WHERE id=ANY($1::uuid[])', [[alice, bob]]),
  );
  assert.deepEqual(
    outside.rows.map((r) => r.id),
    [alice],
  );
  // Carol sees nobody of Alice's tenant.
  const fromCarol = await db.tx({ userId: carol, tenantId: carolTenant }, (c) =>
    c.query('SELECT id FROM users WHERE id=ANY($1::uuid[])', [[alice, bob]]),
  );
  assert.equal(fromCarol.rowCount, 0);
  // Issuer and sign-in times are not readable at all, even for one's own row.
  for (const column of ['issuer', 'first_signin_at', 'last_signin_at'])
    await assert.rejects(
      db.tx(inTenant, (c) => c.query(`SELECT ${column} FROM users WHERE id=$1`, [alice])),
      /permission denied/,
      column,
    );
  // A personal traveller workspace is visible to its member only; business ones stay listed.
  const personal = await db.tx(inTenant, (c) =>
    c.query('SELECT id FROM organisations WHERE id=$1', [carolTenant]),
  );
  assert.equal(personal.rowCount, 0);
  const own = await db.tx({ userId: carol, tenantId: carolTenant }, (c) =>
    c.query('SELECT id FROM organisations WHERE id=$1', [carolTenant]),
  );
  assert.equal(own.rowCount, 1);
});

test('ADR-087 the runtime role inserts only admin invites; broker sign-in goes through a definer', async () => {
  await assert.rejects(
    db.tx(asAlice, (c) =>
      c.query("INSERT INTO users(id,issuer,subject,name) VALUES($1,'rls-test','x','Forged')", [
        randomUUID(),
      ]),
    ),
    /row-level security/,
  );
  await assert.rejects(
    db.tx(undefined, (c) =>
      c.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'etravel-invite',$1::text,'Anon')",
        [randomUUID()],
      ),
    ),
    /row-level security/,
  );
  const issuer = 'https://rls-broker.example',
    subject = randomUUID();
  const first = await db.tx(undefined, async (c) => {
    return (
      await c.query('SELECT auth_oidc_user($1,$2,$3,$4) AS id', [
        randomUUID(),
        issuer,
        subject,
        'Broker',
      ])
    ).rows[0].id as string;
  });
  const again = await db.tx(undefined, async (c) => {
    return (
      await c.query('SELECT auth_oidc_user($1,$2,$3,$4) AS id', [
        randomUUID(),
        issuer,
        subject,
        'Broker',
      ])
    ).rows[0].id as string;
  });
  assert.equal(again, first);
  // A broker can never claim an internal identity.
  for (const internal of ['etravel-otp', 'etravel-invite', 'local-development'])
    await assert.rejects(
      db.tx(undefined, (c) =>
        c.query('SELECT auth_oidc_user($1,$2,$3,$4)', [randomUUID(), internal, alice, 'x']),
      ),
      /OIDC_ISSUER/,
    );
  await db.pool.query('DELETE FROM users WHERE id=$1', [first]);
});

test('ADR-087 the runtime role still cannot bypass RLS', async () => {
  const role = await db.tx(undefined, (c) =>
    c.query('SELECT rolbypassrls,rolsuper FROM pg_roles WHERE rolname=current_user'),
  );
  assert.deepEqual(role.rows[0], { rolbypassrls: false, rolsuper: false });
  const rls = await db.pool.query(
    "SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('users','organisations','sessions') AND relnamespace='public'::regnamespace ORDER BY relname",
  );
  assert.deepEqual(
    rls.rows.map((r) => [r.relname, r.relrowsecurity]),
    [
      ['organisations', true],
      ['sessions', true],
      ['users', true],
    ],
  );
});
