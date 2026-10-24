import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

test('015 adds nullable quote components without rewriting an existing quote', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Migration trial requires a disposable local database.');
  const pool = new pg.Pool({ connectionString: url.href });
  const client = await pool.connect();
  const schema = `migration_quote_${randomBytes(6).toString('hex')}`;
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    await client.query(await readFile('server/migrations/001_initial.sql', 'utf8'));
    const ids = Array.from(
      { length: 5 },
      (_, index) => `10000000-0000-4000-8000-${String(index + 801).padStart(12, '0')}`,
    );
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'test','owner','Owner')",
      [ids[0]],
    );
    await client.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Traveller','individual')",
      [ids[1]],
    );
    await client.query(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'QUOTE-MIGRATION-CASE','individual','SUBMITTED','sealed')",
      [ids[2], ids[1], ids[0]],
    );
    await client.query(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash) VALUES($1,$2,$3,1,'sealed','hash','insured')",
      [ids[3], ids[2], ids[1]],
    );
    await client.query(
      "INSERT INTO quotes(id,case_id,tenant_id,snapshot_id,insured_hash,product_id,product_name,terms_version,amount_minor,currency,expires_at) VALUES($1,$2,$3,$4,'insured','gold-demo','Gold','proposed',6950000,'LAK',now()+interval '30 minutes')",
      [ids[4], ids[2], ids[1], ids[3]],
    );
    await client.query(await readFile('server/migrations/015_quote_breakdown.sql', 'utf8'));
    const row = (
      await client.query(
        'SELECT amount_minor,net_minor,vat_minor,registration_minor,insured_count FROM quotes WHERE id=$1',
        [ids[4]],
      )
    ).rows[0];
    assert.equal(Number(row.amount_minor), 6950000);
    assert.equal(row.net_minor, null);
    assert.equal(row.vat_minor, null);
    assert.equal(row.registration_minor, null);
    assert.equal(row.insured_count, null);
    await client.query('SAVEPOINT partial_components');
    await assert.rejects(
      client.query('UPDATE quotes SET vat_minor=1 WHERE id=$1', [ids[4]]),
      /quote_breakdown_complete/,
    );
    await client.query('ROLLBACK TO SAVEPOINT partial_components');
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

test('012 backfills searchable references without making snapshots mutable', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Migration trial requires a disposable local database.');
  const pool = new pg.Pool({ connectionString: url.href });
  const client = await pool.connect();
  const schema = `migration_reference_${randomBytes(6).toString('hex')}`;
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    await client.query(await readFile('server/migrations/001_initial.sql', 'utf8'));
    const owner = '10000000-0000-4000-8000-000000000501';
    const tenant = '10000000-0000-4000-8000-000000000502';
    const caseId = '10000000-0000-4000-8000-000000000503';
    const snapshot = '10000000-0000-4000-8000-000000000504';
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'test','owner','Owner')",
      [owner],
    );
    await client.query("INSERT INTO organisations(id,name,kind) VALUES($1,'Operator','operator')", [
      tenant,
    ]);
    await client.query(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'ET-2026-EXAMPLE','group','SUBMITTED','sealed')",
      [caseId, tenant, owner],
    );
    await client.query(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash) VALUES($1,$2,$3,1,'sealed','hash','insured')",
      [snapshot, caseId, tenant],
    );
    await client.query(await readFile('server/migrations/012_review_reference.sql', 'utf8'));
    const row = (await client.query('SELECT case_reference FROM snapshots WHERE id=$1', [snapshot]))
      .rows[0];
    assert.equal(row.case_reference, 'ET-2026-EXAMPLE');
    const nextSnapshot = '10000000-0000-4000-8000-000000000505';
    await client.query(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash) VALUES($1,$2,$3,2,'sealed','hash','insured')",
      [nextSnapshot, caseId, tenant],
    );
    assert.equal(
      (await client.query('SELECT case_reference FROM snapshots WHERE id=$1', [nextSnapshot]))
        .rows[0].case_reference,
      'ET-2026-EXAMPLE',
    );
    await client.query('SAVEPOINT immutable_check');
    await assert.rejects(
      client.query("UPDATE snapshots SET case_reference='CHANGED' WHERE id=$1", [snapshot]),
      /Immutable/,
    );
    await client.query('ROLLBACK TO SAVEPOINT immutable_check');
    await client.query('ROLLBACK');
  } finally {
    client.release();
    await pool.end();
  }
});

test('007 to 008 upgrade marks old group snapshots even when review grants are inactive', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Migration trial requires a disposable local database.');
  const pool = new pg.Pool({ connectionString: url.href });
  const client = await pool.connect();
  const schema = `migration_trial_${randomBytes(6).toString('hex')}`;
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    for (const version of [
      '001_initial',
      '002_object_boundaries',
      '003_reviewer_workspace',
      '004_profiles',
      '005_import_lineage',
      '006_demo_payment_method',
    ])
      await client.query(await readFile(`server/migrations/${version}.sql`, 'utf8'));
    const owner = '10000000-0000-4000-8000-000000000001';
    const reviewer = '10000000-0000-4000-8000-000000000002';
    const tenant = '10000000-0000-4000-8000-000000000101';
    const oldCase = '10000000-0000-4000-8000-000000000201';
    const oldSnapshot = '10000000-0000-4000-8000-000000000301';
    const newCase = '10000000-0000-4000-8000-000000000202';
    const newSnapshot = '10000000-0000-4000-8000-000000000302';
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'test',$1::text,'Owner'),($2::uuid,'test',$2::text,'Reviewer')",
      [owner, reviewer],
    );
    await client.query("INSERT INTO organisations(id,name,kind) VALUES($1,'Operator','operator')", [
      tenant,
    ]);
    await client.query(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'OLD','group','SUBMITTED','sealed'),($4,$2,$3,'NEW','group','SUBMITTED','sealed')",
      [oldCase, tenant, owner, newCase],
    );
    await client.query(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,created_at) VALUES($1,$2,$3,1,'sealed','hash','insured',now()-interval '1 day')",
      [oldSnapshot, oldCase, tenant],
    );
    await client.query('UPDATE cases SET current_snapshot=$1 WHERE id=$2', [oldSnapshot, oldCase]);
    await client.query(
      "INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active) VALUES($1,$2,$3,'tourism',false)",
      [oldSnapshot, tenant, reviewer],
    );
    await client.query(await readFile('server/migrations/007_group_flows.sql', 'utf8'));
    await client.query('INSERT INTO schema_migrations(version) VALUES(7)');
    await client.query(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash) VALUES($1,$2,$3,1,'sealed','hash','insured')",
      [newSnapshot, newCase, tenant],
    );
    await client.query('UPDATE cases SET current_snapshot=$1 WHERE id=$2', [newSnapshot, newCase]);
    await client.query(await readFile('server/migrations/008_legacy_group_review.sql', 'utf8'));
    const rows = (await client.query('SELECT id,legacy_review_required FROM snapshots ORDER BY id'))
      .rows;
    assert.deepEqual(
      rows.map((row) => [row.id, row.legacy_review_required]),
      [
        [oldSnapshot, true],
        [newSnapshot, false],
      ],
    );
    const handle = '10000000-0000-4000-8000-000000000401';
    await client.query(
      "INSERT INTO verification_handles(id,case_id,tenant_id,traveller_index,insured_hash,token_hash,token_cipher) VALUES($1,$2,$3,0,'insured','legacy-token','sealed')",
      [handle, oldCase, tenant],
    );
    await client.query(await readFile('server/migrations/009_trip_memberships.sql', 'utf8'));
    const migrated = (
      await client.query(
        'SELECT h.membership_id,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.id=$1',
        [handle],
      )
    ).rows[0];
    assert.match(migrated.membership_id, /^[0-9a-f-]{36}$/);
    assert.equal(migrated.source, 'legacy_qr');
    assert.equal(migrated.legacy_anchor_id, oldSnapshot);
    await client.query(await readFile('server/migrations/010_roster_versions.sql', 'utf8'));
    assert.equal(
      (await client.query('SELECT roster_version FROM cases WHERE id=$1', [oldCase])).rows[0]
        .roster_version,
      1,
    );
    assert.equal(
      (await client.query('SELECT roster_version FROM snapshots WHERE id=$1', [oldSnapshot]))
        .rows[0].roster_version,
      null,
    );
    await assert.rejects(
      client.query("UPDATE snapshots SET payload='changed' WHERE id=$1", [oldSnapshot]),
      /Immutable/,
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

test('013 preserves populated import batches and guards selected lineage after upgrade', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Migration trial requires a disposable local database.');
  const pool = new pg.Pool({ connectionString: url.href });
  const client = await pool.connect();
  const schema = `migration_import_${randomBytes(6).toString('hex')}`;
  const owner = '10000000-0000-4000-8000-000000000601';
  const tenant = '10000000-0000-4000-8000-000000000602';
  const caseId = '10000000-0000-4000-8000-000000000603';
  const appliedId = '10000000-0000-4000-8000-000000000604';
  const pendingId = '10000000-0000-4000-8000-000000000605';
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    for (const file of (await readdir('server/migrations'))
      .sort()
      .filter((file) => file.endsWith('.sql') && Number(file.slice(0, 3)) < 13)) {
      await client.query(await readFile(`server/migrations/${file}`, 'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [
        Number(file.slice(0, 3)),
      ]);
    }
    await client.query(`GRANT USAGE ON SCHEMA "${schema}" TO etravel_runtime`);
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'test','owner','Owner')",
      [owner],
    );
    await client.query("INSERT INTO organisations(id,name,kind) VALUES($1,'Operator','operator')", [
      tenant,
    ]);
    await client.query(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'IMPORT-UPGRADE','group','DRAFT','sealed')",
      [caseId, tenant, owner],
    );
    await client.query(
      "INSERT INTO import_batches(id,tenant_id,case_id,actor_id,declared_source_kind,source_digest,rows_digest,accepted_count,error_count,applied_version) VALUES($1,$2,$3,$4,'csv','source','rows',2,0,2),($5,$2,$3,$4,'xlsx','source-2','rows-2',3,1,NULL)",
      [appliedId, tenant, caseId, owner, pendingId],
    );
    const before = (
      await client.query(
        'SELECT id,source_digest,rows_digest,accepted_count,error_count,applied_version,created_at FROM import_batches ORDER BY id',
      )
    ).rows;
    await client.query(await readFile('server/migrations/013_import_selection.sql', 'utf8'));
    const after = (
      await client.query(
        'SELECT id,source_digest,rows_digest,accepted_count,error_count,applied_version,created_at,selected_source_rows,selection_digest FROM import_batches ORDER BY id',
      )
    ).rows;
    assert.deepEqual(
      after.map(({ selected_source_rows, selection_digest, ...prior }) => prior),
      before,
    );
    assert.ok(
      after.every((row) => row.selected_source_rows === null && row.selection_digest === null),
    );
    await client.query('SET LOCAL ROLE etravel_runtime');
    await client.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
      [owner, tenant],
    );
    await client.query(
      'UPDATE import_batches SET applied_version=3,selected_source_rows=$1,selection_digest=$2 WHERE id=$3',
      [[2, 5], 'a'.repeat(64), pendingId],
    );
    await client.query('SAVEPOINT immutable_check');
    await assert.rejects(
      client.query('UPDATE import_batches SET selected_source_rows=$1 WHERE id=$2', [
        [2],
        pendingId,
      ]),
      /immutable/i,
    );
    await client.query('ROLLBACK TO SAVEPOINT immutable_check');
    await client.query('SAVEPOINT legacy_immutable_check');
    await assert.rejects(
      client.query('UPDATE import_batches SET applied_version=4 WHERE id=$1', [appliedId]),
      /immutable/i,
    );
    await client.query('ROLLBACK TO SAVEPOINT legacy_immutable_check');
    assert.deepEqual(
      (
        await client.query(
          'SELECT applied_version,selected_source_rows,selection_digest FROM import_batches WHERE id=$1',
          [pendingId],
        )
      ).rows[0],
      { applied_version: 3, selected_source_rows: [2, 5], selection_digest: 'a'.repeat(64) },
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

test('014 preserves tenants and scopes organization administration to the out-of-band grant', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/etravel_check_')
  )
    throw new Error('Migration trial requires a disposable local database.');
  const pool = new pg.Pool({ connectionString: url.href });
  const client = await pool.connect();
  const schema = `migration_admin_${randomBytes(6).toString('hex')}`;
  const admin = '10000000-0000-4000-8000-000000000701';
  const member = '10000000-0000-4000-8000-000000000702';
  const operator = '10000000-0000-4000-8000-000000000703';
  const ministry = '10000000-0000-4000-8000-000000000704';
  const department = '10000000-0000-4000-8000-000000000705';
  const caseId = '10000000-0000-4000-8000-000000000706';
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    for (const file of (await readdir('server/migrations'))
      .sort()
      .filter((file) => file.endsWith('.sql') && Number(file.slice(0, 3)) < 14)) {
      await client.query(await readFile(`server/migrations/${file}`, 'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [
        Number(file.slice(0, 3)),
      ]);
    }
    await client.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'test','admin','Admin'),($2,'test','member','Member')",
      [admin, member],
    );
    await client.query("INSERT INTO organisations(id,name,kind) VALUES($1,'Operator','operator')", [
      operator,
    ]);
    await client.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
      member,
      operator,
    ]);
    await client.query(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,'ADMIN-MIGRATION-CASE','individual','DRAFT','sealed')",
      [caseId, operator, member],
    );
    const before = (await client.query('SELECT id,name,kind FROM organisations ORDER BY id')).rows;
    await client.query(await readFile('server/migrations/014_organisation_admin.sql', 'utf8'));
    assert.deepEqual(
      (await client.query('SELECT id,name,kind,parent_id FROM organisations ORDER BY id')).rows,
      before.map((row) => ({ ...row, parent_id: null })),
    );
    await client.query(
      "INSERT INTO platform_admin_grants(user_id,granted_by,evidence_ref) VALUES($1,'out-of-band migration fixture','synthetic evidence')",
      [admin],
    );
    await client.query(`GRANT USAGE ON SCHEMA "${schema}" TO etravel_runtime`);
    await client.query('SET LOCAL ROLE etravel_runtime');
    await client.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id','',true)",
      [admin],
    );
    await client.query(
      "INSERT INTO organisations(id,name,kind,parent_id) VALUES($1,'Ministry','ministry',NULL),($2,'Department','department',$1)",
      [ministry, department],
    );
    await client.query(
      "INSERT INTO platform_admin_events(id,actor_id,action,organisation_id,object_id,after_state) VALUES('10000000-0000-4000-8000-000000000707',$1,'organisation.created',$2,$2,'{}'::jsonb)",
      [admin, ministry],
    );
    await client.query('SAVEPOINT hierarchy_cycle');
    await assert.rejects(
      client.query('UPDATE organisations SET parent_id=$1 WHERE id=$2', [department, ministry]),
      /cycle/i,
    );
    await client.query('ROLLBACK TO SAVEPOINT hierarchy_cycle');
    await client.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'tourism')", [
      member,
      department,
    ]);
    assert.equal((await client.query('SELECT id FROM cases')).rowCount, 0);
    assert.equal((await client.query('SELECT id FROM platform_admin_events')).rowCount, 1);
    await client.query('SAVEPOINT admin_self_membership');
    await assert.rejects(
      client.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'insurer')", [
        admin,
        operator,
      ]),
    );
    await client.query('ROLLBACK TO SAVEPOINT admin_self_membership');
    await client.query("SELECT set_config('app.user_id',$1,true)", [member]);
    assert.deepEqual(
      (await client.query('SELECT id FROM organisations ORDER BY id')).rows.map((row) => row.id),
      [operator, department],
    );
    assert.equal((await client.query('SELECT id FROM platform_admin_events')).rowCount, 0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
