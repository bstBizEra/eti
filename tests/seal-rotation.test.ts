import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  decrypt,
  encrypt,
  parseSealKeyring,
  sealedVersion,
  useSealKeyring,
} from '../server/domain.js';
import { migrate } from '../server/migrations.js';
import {
  assertRotationRole,
  notSealed,
  sealReport,
  sealRotate,
  sealedColumns,
} from '../server/sealRotation.js';

// ADR-105 (audit B1): sealing-key versions and the re-seal tool.
const dataKey = Buffer.alloc(32, 21).toString('base64');
const v2 = Buffer.alloc(32, 22).toString('base64');
const v3 = Buffer.alloc(32, 23).toString('base64');

test('B1: the sealing keyring refuses unsafe settings', () => {
  assert.equal(parseSealKeyring({}).current, 'v1');
  const ring = parseSealKeyring({
    DATA_SEAL_KEYS: `v2:${v2}, v3:${v3}`,
    DATA_SEAL_KEY_VERSION: 'v3',
  });
  assert.equal(ring.current, 'v3');
  assert.deepEqual([...ring.keys.keys()], ['v2', 'v3']);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEY_VERSION: 'v2' }), /no key/);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEYS: `v1:${v2}` }), /N of 2 or more/);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEYS: `v0:${v2}` }), /N of 2 or more/);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEYS: v2 }), /N of 2 or more/);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEYS: 'v2:c2hvcnQ=' }), /32 bytes/);
  assert.throws(() => parseSealKeyring({ DATA_SEAL_KEYS: `v2:${v2},v2:${v3}` }), /twice/);
});

test('B1: values sealed under every version open while their key is configured', () => {
  try {
    useSealKeyring(parseSealKeyring({}));
    const old = encrypt({ n: 1 }, 'a:b', dataKey);
    assert.equal(sealedVersion(old), 'v1');
    useSealKeyring(parseSealKeyring({ DATA_SEAL_KEYS: `v2:${v2}`, DATA_SEAL_KEY_VERSION: 'v2' }));
    const now = encrypt({ n: 2 }, 'a:b', dataKey);
    assert.match(now, /^v2:[A-Za-z0-9+/]+=*$/);
    assert.deepEqual(decrypt(old, 'a:b', dataKey), { n: 1 });
    assert.deepEqual(decrypt(now, 'a:b', dataKey), { n: 2 });
    assert.throws(() => decrypt(now, 'a:c', dataKey));
    // v2 is its own key: neither the data key nor its v1 sub-key opens it.
    assert.throws(() => decrypt('v1:' + now.slice(3), 'a:b', dataKey));
    // A v2 value with v2 no longer configured does not open: keys retire only at zero.
    useSealKeyring(parseSealKeyring({}));
    assert.throws(() => decrypt(now, 'a:b', dataKey), /v2 has no configured key/);
  } finally {
    useSealKeyring(undefined);
  }
});

test('B1: every sealed-looking column is in the rotation registry', async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const rows = (
      await pool.query(
        `SELECT c.table_name||'.'||c.column_name AS name FROM information_schema.columns c
           JOIN information_schema.tables t USING(table_schema,table_name)
          WHERE c.table_schema='public' AND t.table_type='BASE TABLE'
            AND c.column_name ~ '(cipher|sealed|payload|encrypted)'`,
      )
    ).rows.map((r) => r.name as string);
    const known = new Set(sealedColumns.map((c) => `${c.table}.${c.column}`));
    assert.deepEqual(rows.filter((name) => !known.has(name) && !notSealed.has(name)).sort(), []);
    for (const name of known) assert.ok(rows.includes(name), `${name} is not in the schema`);
  } finally {
    await pool.end();
  }
});

test('B1: re-seal moves every value to the current key, keeps plaintext and immutability', async () => {
  const source = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(source.hostname) ||
    !source.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Re-seal trial requires a disposable local database.');
  // Its own database: the rotation rewrites whole tables, which other test files share.
  const name = `etravel_check_${process.pid}_${randomBytes(5).toString('hex')}`;
  const adminUrl = new URL(source);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Pool({ connectionString: adminUrl.href, max: 1 });
  const target = new URL(source);
  target.pathname = '/' + name;
  await admin.query(`CREATE DATABASE "${name}"`);
  const pool = new pg.Pool({ connectionString: target.href, max: 2 });
  try {
    await migrate(pool);
    const db = await pool.connect();
    try {
      await assertRotationRole(db);
      useSealKeyring(parseSealKeyring({}));
      const user = randomUUID(),
        tenant = randomUUID();
      await db.query("INSERT INTO users(id,issuer,subject,name) VALUES($1,'test','b1','B1')", [
        user,
      ]);
      await db.query("INSERT INTO organisations(id,name,kind) VALUES($1,'Operator','operator')", [
        tenant,
      ]);
      const plain = new Map<string, unknown>();
      const cases: string[] = [];
      for (let i = 0; i < 3; i++) {
        const id = randomUUID();
        cases.push(id);
        plain.set(`cases:${id}`, { trip: i });
        await db.query(
          "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,'group','DRAFT',$5)",
          [id, tenant, user, `ET-B1-${i}`, encrypt({ trip: i }, `${tenant}:${id}`, dataKey)],
        );
      }
      // One value from before key versions (ADR-097): AES-256-GCM with the data key itself.
      const legacy = randomUUID();
      const iv = randomBytes(12);
      const raw = createCipheriv('aes-256-gcm', Buffer.from(dataKey, 'base64'), iv);
      raw.setAAD(Buffer.from(`${tenant}:${legacy}`));
      const body = Buffer.concat([raw.update(JSON.stringify({ trip: 'old' })), raw.final()]);
      await db.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'ET-B1-OLD','group','DRAFT',$4)",
        [legacy, tenant, user, Buffer.concat([iv, raw.getAuthTag(), body]).toString('base64')],
      );
      plain.set(`cases:${legacy}`, { trip: 'old' });
      const snapshot = randomUUID();
      await db.query(
        "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,case_reference) VALUES($1,$2,$3,1,$4,'h','i','ET-B1-0')",
        [snapshot, cases[0], tenant, encrypt({ snap: 1 }, `${tenant}:${snapshot}`, dataKey)],
      );
      await db.query(
        "INSERT INTO profile_versions(tenant_id,kind,owner_id,version,payload,actor_id) VALUES($1,'personal',$2,1,$3,$2),($1,'personal',$2,2,$4,$2)",
        [
          tenant,
          user,
          encrypt({ p: 1 }, `${tenant}:personal:${user}:1`, dataKey),
          encrypt({ p: 2 }, `${tenant}:personal:${user}:2`, dataKey),
        ],
      );
      const person = randomUUID();
      await db.query(
        "INSERT INTO saved_people(id,tenant_id,owner_id,relationship,payload) VALUES($1,$2,$3,'self',$4)",
        [person, tenant, user, encrypt({ name: 'B1' }, `${tenant}:person:${person}:1`, dataKey)],
      );
      const personBefore = (
        await db.query('SELECT updated_at FROM saved_people WHERE id=$1', [person])
      ).rows[0].updated_at;
      await db.query(
        "INSERT INTO otp_identities(user_id,channel,destination_hash,destination_sealed) VALUES($1,'email',$2,$3)",
        [
          user,
          'a'.repeat(64),
          encrypt(
            { channel: 'email', destination: 'b1@example.test' },
            `otp-destination:${user}`,
            dataKey,
          ),
        ],
      );
      const draft = randomUUID();
      await db.query(
        "INSERT INTO setting_versions(id,tenant_id,section,version,body,created_by) VALUES($1,$2,'signin_providers',1,'{}',$3)",
        [draft, tenant, user],
      );
      // The secret guard admits only the draft's admin author; the fixture writes as owner.
      await db.query('ALTER TABLE setting_secrets DISABLE TRIGGER setting_secrets_guard');
      await db.query(
        'INSERT INTO setting_secrets(version_id,name,cipher,set_by) VALUES($1,$2,$3,$4)',
        [
          draft,
          'google.client_secret',
          encrypt('s3cret', `setting-secret:${tenant}:google.client_secret`, dataKey),
          user,
        ],
      );
      await db.query('ALTER TABLE setting_secrets ENABLE TRIGGER setting_secrets_guard');

      const before = await sealReport(db);
      assert.deepEqual(
        before.map((r) => `${r.table} ${r.version} ${r.rows}`),
        [
          'cases none 1',
          'cases v1 3',
          'snapshots v1 1',
          'profile_versions v1 2',
          'saved_people v1 1',
          'otp_identities v1 1',
          'setting_secrets v1 1',
        ],
      );

      // The guard admits nothing else: not without the column name, not with another column.
      await db.query('BEGIN');
      await assert.rejects(
        db.query("UPDATE snapshots SET payload='v2:AAAA' WHERE id=$1", [snapshot]),
        /Immutable/,
      );
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      await db.query("SELECT set_config('etravel.reseal_column','payload',true)");
      await assert.rejects(
        db.query("UPDATE snapshots SET payload='v2:AAAA',snapshot_hash='x' WHERE id=$1", [
          snapshot,
        ]),
        /Immutable/,
      );
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      await db.query("SELECT set_config('etravel.reseal_column','payload',true)");
      await assert.rejects(
        db.query("UPDATE snapshots SET payload='plain text' WHERE id=$1", [snapshot]),
        /Immutable/,
      );
      await db.query('ROLLBACK');
      // The runtime role, even naming the column, cannot rewrite a sealed record.
      await db.query('BEGIN');
      await db.query('SET LOCAL ROLE etravel_runtime');
      await db.query("SELECT set_config('etravel.reseal_column','payload',true)");
      await assert.rejects(
        db.query("UPDATE snapshots SET payload='v2:AAAA' WHERE id=$1", [snapshot]),
      );
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      await db.query('SET LOCAL ROLE etravel_runtime');
      await assert.rejects(assertRotationRole(db), /table owner/);
      await db.query('ROLLBACK');

      useSealKeyring(parseSealKeyring({ DATA_SEAL_KEYS: `v2:${v2}`, DATA_SEAL_KEY_VERSION: 'v2' }));
      const applied = await sealRotate(db, dataKey, 'apply', 2);
      const total = (field: 'done' | 'current' | 'unreadable' | 'changed', rs = applied) =>
        rs.reduce((n, r) => n + r[field], 0);
      assert.equal(total('done'), 10);
      assert.equal(total('unreadable'), 0);
      assert.equal(total('changed'), 0);
      assert.deepEqual(
        (await sealReport(db)).map((r) => `${r.table} ${r.version} ${r.rows}`),
        [
          'cases v2 4',
          'snapshots v2 1',
          'profile_versions v2 2',
          'saved_people v2 1',
          'otp_identities v2 1',
          'setting_secrets v2 1',
        ],
      );
      for (const [k, v] of plain) {
        const id = k.split(':')[1];
        const stored = (await db.query('SELECT payload FROM cases WHERE id=$1', [id])).rows[0]
          .payload;
        assert.deepEqual(decrypt(stored, `${tenant}:${id}`, dataKey), v);
      }
      const secret = (
        await db.query('SELECT cipher FROM setting_secrets WHERE version_id=$1', [draft])
      ).rows[0].cipher;
      assert.equal(
        decrypt(secret, `setting-secret:${tenant}:google.client_secret`, dataKey),
        's3cret',
      );
      assert.deepEqual(
        (await db.query('SELECT updated_at FROM saved_people WHERE id=$1', [person])).rows[0]
          .updated_at,
        personBefore,
      );
      const verified = await sealRotate(db, dataKey, 'verify');
      assert.equal(total('done', verified), 10);
      assert.equal(total('unreadable', verified), 0);
      // A second run has nothing left to do.
      const again = await sealRotate(db, dataKey, 'apply');
      assert.equal(total('done', again), 0);
      assert.equal(total('current', again), 10);
      // Without the v2 key nothing opens: the report is what says a key can retire.
      useSealKeyring(parseSealKeyring({}));
      assert.equal(total('unreadable', await sealRotate(db, dataKey, 'verify')), 10);
    } finally {
      db.release();
    }
  } finally {
    useSealKeyring(undefined);
    await pool.end();
    // Not WITH (FORCE): pool.end() resolves before the server has closed the connection, and
    // killing it then raises an error here. A plain DROP waits up to five seconds for it.
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
  }
});
