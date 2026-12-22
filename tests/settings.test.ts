import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { consoleAudit } from '../server/admin.js';
import type { Role } from '../shared/contracts.js';
import {
  contactsSchema,
  defaultEmergencyNumbersSetting,
  defaultGovDashboardPolicy,
  govDashboardPolicySchema,
  defaultInsurerPartners,
  defaultProductsSetting,
  defaultServiceTimes,
  defaultReferenceLists,
  referenceListsSchema,
  type PublicReferenceLists,
  type ReferenceListsSetting,
  serviceTimesSchema,
  defaultTeletourReviewPolicy,
  teletourReviewPolicySchema,
  type PublicServiceTimes,
  type ServiceTimesSetting,
  emergencyNumbersSchema,
  productsSettingSchema,
  type EmergencyNumbersSetting,
  type ProductsSetting,
  type PublicCatalog,
  type PublicEmergencyNumbers,
  emptyContacts,
  insurerPartnersSchema,
  newInsurerPartner,
  publicInsurer,
  type InsurerPartners,
  type InsurerPortal,
  type PublicInsurers,
  type SettingAsset,
  needsSecondApprover,
  settingSections,
  type PublicContacts,
  type SettingsSystem,
  type SettingVersion,
  type SettingVersionList,
} from '../shared/settings.js';
import type { AuditPage } from '../shared/audit.js';
import { assertQuotable, brandOfTenant, insurerDirectory } from '../server/insurerDirectory.js';
import { productCatalog, quotableProduct, serviceTimes } from '../server/catalog.js';
import { nightlyHour } from '../server/govNightly.js';
import { supportSla } from '../shared/support.js';
import { priceFor, products as workbook } from '../shared/products.js';
import {
  envFromSettings,
  envKeys,
  envValue,
  mergeEnv,
  readApproved,
} from '../scripts/settings-sync-social.js';

// Admin Settings (ADR-060, migration 049): versioned business settings behind
// `admin.settings`, written by operations admins. Contacts are author-published with a full
// audit record; every other section needs a second admin or finance member (four-eyes).

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = user(2900);
const admin = 2901,
  staff = 2902,
  secondAdmin = 2903,
  finance = 2904;
const flagIds: string[] = [];
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
});
after(async () => {
  if (flagIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [flagIds]);
  await app?.close();
});
async function flagOn(tenantId: string, flag = 'admin.settings') {
  const id = randomUUID();
  flagIds.push(id);
  await db.pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
    [id, flag, tenantId],
  );
}
async function actor(n: number) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(n) })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return {
    agent,
    csrf: body.csrf as string,
    tenant: body.tenantId as string,
    role: body.role as Role,
    flags: body.flags as Record<string, boolean>,
  };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const send = (a: Actor, method: 'post' | 'put', path: string, body: unknown = {}) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
// The console's audit list, read as the admin at the runtime role. `admin.console` stays
// alone here: admin.test.ts switches it for this same tenant while this file runs.
const auditTrail = (): Promise<AuditPage> =>
  db.tx({ userId: user(admin), tenantId: operations }, (c) => consoleAudit(c, { limit: '100' }));
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

const contacts = {
  ...emptyContacts,
  supportHotline: '+856 21 000 111',
  hotlineHours: { en: '24 hours, 7 days', lo: 'ຕະຫຼອດ 24 ຊົ່ວໂມງ' },
  supportEmail: 'help@etravel.example',
  website: 'https://etravel.example',
};

test('contracts: contacts validate public data only; sections and four-eyes match the migration', () => {
  assert.equal(contactsSchema.safeParse(contacts).success, true);
  assert.equal(contactsSchema.safeParse(emptyContacts).success, true);
  // Empty strings become null, so a cleared field prints nothing.
  assert.equal(contactsSchema.parse({ ...contacts, supportEmail: '  ' }).supportEmail, null);
  for (const bad of [
    { supportHotline: 'call me' },
    { supportHotline: '12' },
    { supportEmail: 'not-an-email' },
    { website: 'http://insecure.example' },
    { website: 'javascript:alert(1)' },
    { extra: 'field' },
  ])
    assert.equal(contactsSchema.safeParse({ ...contacts, ...bad }).success, false, bad);
  assert.deepEqual(settingSections, [
    'contacts',
    'signin_providers',
    'insurer_partners',
    'products',
    'emergency_numbers',
    'gov_dashboard_policy',
    'exchange_rates',
    'service_times',
    'teletour_review_policy',
    'reference_lists',
  ]);
  assert.equal(needsSecondApprover('contacts'), false);
  assert.equal(needsSecondApprover('reference_lists'), true);
  for (const s of ['signin_providers', 'insurer_partners', 'products'] as const)
    assert.equal(needsSecondApprover(s), true, s);
});

test('settings stay dark: 404 while admin.settings is off, and the flag defaults off', async () => {
  const flag = (
    await db.pool.query("SELECT default_enabled FROM feature_flags WHERE key='admin.settings'")
  ).rows[0];
  assert.equal(flag.default_enabled, false);
  // A tenant with no flag rule: the seeded agency submitter (not an operations tenant).
  const outsider = await actor(2);
  await get(outsider, '/admin/settings/versions').expect(404);
});

test('admin settings: author drafts and publishes contacts; roles, author-only edits and frozen versions', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    s = await actor(staff),
    second = await actor(secondAdmin),
    f = await actor(finance);
  assert.equal(a.tenant, operations);

  // Readers: admin, staff and finance. Only admins write.
  for (const reader of [a, s, f]) await get(reader, '/admin/settings/versions').expect(200);
  await send(s, 'post', '/admin/settings/versions', { section: 'contacts' }).expect(403);
  await send(f, 'post', '/admin/settings/versions', { section: 'contacts' }).expect(403);
  // Unknown sections are refused.
  await send(a, 'post', '/admin/settings/versions', { section: 'tariffs' }).expect(400);

  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'contacts' }).expect(201)
  ).body as SettingVersion;
  assert.equal(draft.status, 'draft');
  assert.deepEqual(draft.body, emptyContacts);

  // Validation, stale revision and author-only edits.
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...contacts, supportHotline: 'ring ring' },
    expectedRevision: draft.revision,
  }).expect(400);
  await send(second, 'put', `/admin/settings/versions/${draft.id}`, {
    body: contacts,
    expectedRevision: draft.revision,
  }).expect(403);
  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: contacts,
      note: 'Hotline for the ePolicy',
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  assert.equal(saved.revision, draft.revision + 1);
  assert.equal(saved.body.supportHotline, '+856 21 000 111');
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: contacts,
    expectedRevision: draft.revision,
  }).expect(409);

  // Another admin cannot publish someone else's draft; the author can, in one step.
  await send(second, 'post', `/admin/settings/versions/${draft.id}/publish`).expect(403);
  const published = (
    await send(a, 'post', `/admin/settings/versions/${draft.id}/publish`).expect(201)
  ).body as SettingVersion;
  assert.equal(published.status, 'approved');
  assert.equal(published.decidedByName, published.createdByName);
  // S7 (ADR-097): self-publish stays, but every other active admin is told in-app; the
  // publisher is not, and nobody outside the operations tenant.
  const told = (
    await db.pool.query(
      "SELECT user_id,tenant_id,case_id,params FROM notifications WHERE kind='setting.contacts.published' AND source_id=$1",
      [draft.id],
    )
  ).rows;
  assert.ok(told.some((n) => n.user_id === user(secondAdmin)));
  assert.ok(told.every((n) => n.user_id !== user(admin) && n.tenant_id === operations));
  assert.ok(told.every((n) => n.case_id === null && Object.keys(n.params).length === 0));
  const admins = (
    await db.pool.query(
      "SELECT count(*)::int AS n FROM memberships WHERE tenant_id=$1 AND role='admin' AND active AND user_id<>$2",
      [operations, user(admin)],
    )
  ).rows[0].n;
  assert.equal(told.length, admins);
  const inbox = (await get(second, '/notifications').expect(200)).body as {
    items: { titleKey: string }[];
  };
  assert.ok(inbox.items.some((i) => i.titleKey === 'notifications.setting.contacts.published'));
  // Only the publishing admin of an approved contacts version can raise it, and only once.
  const again = await db.tx({ userId: user(admin), tenantId: operations }, (c) =>
    c.query('SELECT notify_contacts_published($1) AS n', [draft.id]),
  );
  assert.equal(again.rows[0].n, 0);
  const notMine = await db.tx({ userId: user(secondAdmin), tenantId: operations }, (c) =>
    c.query('SELECT notify_contacts_published($1) AS n', [draft.id]),
  );
  assert.equal(notMine.rows[0].n, 0);
  await send(a, 'post', `/admin/settings/versions/${draft.id}/publish`).expect(409);

  // Signed out: the public contacts carry the published values.
  const pub = (await request(app.getHttpServer()).get('/api/v1/settings/contacts').expect(200))
    .body as PublicContacts;
  assert.equal(pub.supportHotline, '+856 21 000 111');
  assert.equal(pub.supportEmail, 'help@etravel.example');
  assert.equal(pub.version, published.version);

  // A second version from the active one replaces it; the first is kept as retired.
  const next = (
    await send(a, 'post', '/admin/settings/versions', {
      section: 'contacts',
      fromVersionId: published.id,
    }).expect(201)
  ).body as SettingVersion;
  assert.deepEqual(next.body, published.body);
  await send(a, 'put', `/admin/settings/versions/${next.id}`, {
    body: { ...contacts, supportHotline: '+856 21 000 222' },
    expectedRevision: next.revision,
  }).expect(200);
  // Submit then decide also works for contacts, by the author.
  await send(a, 'post', `/admin/settings/versions/${next.id}/submit`).expect(201);
  await send(a, 'post', `/admin/settings/versions/${next.id}/decision`, {
    approve: false,
  }).expect(422);
  await send(a, 'post', `/admin/settings/versions/${next.id}/decision`, {
    approve: true,
  }).expect(201);
  const list = (await get(a, '/admin/settings/versions?section=contacts').expect(200))
    .body as SettingVersionList;
  assert.equal(list.items.filter((v) => v.status === 'approved').length, 1);
  assert.equal(list.items.find((v) => v.id === published.id)?.status, 'retired');
  const after = (await request(app.getHttpServer()).get('/api/v1/settings/contacts').expect(200))
    .body as PublicContacts;
  assert.equal(after.supportHotline, '+856 21 000 222');

  // Diff between the two versions names the changed hotline only.
  const diff = (await get(a, `/admin/settings/diff?from=${published.id}&to=${next.id}`).expect(200))
    .body as { changes: { path: string }[] };
  assert.deepEqual(
    diff.changes.map((c) => c.path),
    ['supportHotline'],
  );

  // The database freezes decided versions and refuses deletes, whatever the API does.
  await assert.rejects(
    db.pool.query('UPDATE setting_versions SET body=$2 WHERE id=$1', [
      published.id,
      JSON.stringify(emptyContacts),
    ]),
    /Only a draft setting version can change/,
  );
  await assert.rejects(db.pool.query('DELETE FROM setting_versions WHERE id=$1', [published.id]));

  // The console's audit list names every step.
  const audit = await auditTrail();
  const actions = audit.items
    .filter((e) => e.subject === `settings: contacts v${published.version}`)
    .map((e) => e.action);
  for (const action of [
    'settings.draft_created',
    'settings.draft_edited',
    'settings.submitted',
    'settings.published',
    'settings.admins_alerted',
    'settings.retired',
  ])
    assert.ok(actions.includes(action), action);
});

test('four-eyes sections: the database refuses an author approving a sensitive section', async () => {
  // No API serves `products` yet (step 052); exercise the CHECK and trigger directly as the
  // migration identity so the four-eyes rule exists before any sensitive section ships.
  const id = randomUUID();
  await db.pool
    .query(
      "INSERT INTO setting_versions(id,tenant_id,section,version,body,created_by,status,submitted_by,decided_by,decided_at,submitted_at) VALUES($1,$2,'products',99000,'{}',$3,'approved',$3,$3,now(),now())",
      [id, operations, user(admin)],
    )
    .then(
      () => assert.fail('An author-approved products version was accepted'),
      (e: Error) => assert.match(e.message, /setting_versions_check|violates check constraint/),
    );
});

test('public contacts and the system section: no secrets, flags read-only', async () => {
  const pub = (await request(app.getHttpServer()).get('/api/v1/settings/contacts').expect(200))
    .body as PublicContacts;
  assert.deepEqual(
    Object.keys(pub).sort(),
    [...Object.keys(emptyContacts), 'version', 'approvedAt'].sort(),
  );
  // Only public sections are served by the security-definer reader.
  const other = await db.pool.query("SELECT * FROM settings_public('signin_providers')");
  assert.equal(other.rowCount, 0);

  await flagOn(operations);
  const s = await actor(staff);
  const system = (await get(s, '/admin/settings/system').expect(200)).body as SettingsSystem;
  const flag = system.flags.find((x) => x.key === 'admin.settings');
  assert.ok(flag);
  assert.equal(flag.defaultEnabled, false);
  assert.equal(flag.enabledForYou, true);
  assert.ok(system.limits.some((l) => l.id === 'reveal_minutes'));
  // There is no write path for flags in Settings.
  await send(s, 'post', '/admin/settings/system', {}).expect(404);

  // Customers and partners never reach the admin endpoints.
  const customer = await actor(1);
  await flagOn(customer.tenant);
  await get(customer, '/admin/settings/versions').expect(403);
});

// ------------------------------------------------- step 2: sign-in providers (ADR-061)

const providers = {
  providers: {
    google: { clientId: '123-abc.apps.googleusercontent.com' },
    microsoft: { clientId: '00000000-1111-2222-3333-444444444444', audience: 'consumers' },
    facebook: { clientId: null },
    line: { clientId: '1650000000' },
    wechat: { clientId: null },
  },
};
const googleSecret = 'GOCSPX-synthetic-test-secret-1';

test('sign-in providers: write-only encrypted secrets, four-eyes approval, broker sync input', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin),
    f = await actor(finance);
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'signin_providers' }).expect(201)
  ).body as SettingVersion;
  assert.deepEqual(draft.secrets, []);
  // Unknown secret names and malformed values are refused; neither is echoed back.
  const unknown = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: providers,
    expectedRevision: draft.revision,
    secrets: { 'google.api_key': 'abcdefghij' },
  }).expect(422);
  assert.doesNotMatch(JSON.stringify(unknown.body), /abcdefghij/);
  const spaced = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: providers,
    expectedRevision: draft.revision,
    secrets: { 'google.client_secret': 'has a space inside' },
  }).expect(400);
  assert.doesNotMatch(JSON.stringify(spaced.body), /has a space inside/);

  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: providers,
      expectedRevision: draft.revision,
      secrets: { 'google.client_secret': googleSecret, 'line.client_secret': 'line-secret-123' },
    }).expect(200)
  ).body as SettingVersion;
  // The response says which secrets are set, never their values.
  assert.deepEqual(
    saved.secrets.map((s) => s.name),
    ['google.client_secret', 'line.client_secret'],
  );
  assert.doesNotMatch(JSON.stringify(saved), /GOCSPX|line-secret-123/);
  const list = (await get(a, '/admin/settings/versions?section=signin_providers').expect(200))
    .body as SettingVersionList;
  assert.doesNotMatch(JSON.stringify(list), /GOCSPX|line-secret-123/);
  // Stored encrypted: the ciphertext is not the value.
  const stored = (
    await db.pool.query('SELECT cipher FROM setting_secrets WHERE version_id=$1', [draft.id])
  ).rows.map((r) => r.cipher as string);
  assert.equal(stored.length, 2);
  for (const c of stored) assert.doesNotMatch(c, /GOCSPX|line-secret/);

  // The runtime role cannot read the ciphertext, even inside its own tenant.
  await assert.rejects(
    db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('SELECT cipher FROM setting_secrets'),
    ),
    /permission denied/,
  );

  // Remove one secret, then submit: the author may not approve (four-eyes) or publish.
  const trimmed = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: providers,
      expectedRevision: saved.revision,
      secrets: { 'line.client_secret': null },
    }).expect(200)
  ).body as SettingVersion;
  assert.deepEqual(
    trimmed.secrets.map((s) => s.name),
    ['google.client_secret'],
  );
  await send(a, 'post', `/admin/settings/versions/${draft.id}/publish`).expect(403);
  await send(a, 'post', `/admin/settings/versions/${draft.id}/submit`).expect(201);
  // ADR-094: the other admins of the tenant are told a change waits; the author is not.
  const waiting = (
    await db.pool.query(
      "SELECT user_id,tenant_id,params FROM notifications WHERE kind='approval.setting.pending' AND source_id=$1",
      [draft.id],
    )
  ).rows;
  assert.ok(waiting.length >= 1);
  assert.ok(waiting.every((w) => w.user_id !== user(admin) && w.tenant_id === operations));
  assert.ok(waiting.every((w) => Object.keys(w.params).length === 0));
  // Frozen: secrets of a submitted version cannot change, even directly in the database.
  await assert.rejects(
    db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('DELETE FROM setting_secrets WHERE version_id=$1', [draft.id]),
    ),
    /Secrets change only on a draft/,
  );
  await send(a, 'post', `/admin/settings/versions/${draft.id}/decision`, {
    approve: true,
  }).expect(403);
  const approved = (
    await send(f, 'post', `/admin/settings/versions/${draft.id}/decision`, {
      approve: true,
    }).expect(201)
  ).body as SettingVersion;
  assert.equal(approved.status, 'approved');

  // A new draft from the approved version carries the secret over (still write-only), and
  // keeps who set it and when.
  const next = (
    await send(second, 'post', '/admin/settings/versions', {
      section: 'signin_providers',
      fromVersionId: approved.id,
    }).expect(201)
  ).body as SettingVersion;
  assert.deepEqual(next.secrets, approved.secrets);
  const diff = (
    await get(second, `/admin/settings/diff?from=${approved.id}&to=${next.id}`).expect(200)
  ).body as { changes: unknown[] };
  assert.deepEqual(diff.changes, []);
  // Signed out: sign-in provider settings are never public.
  const pub = await request(app.getHttpServer()).get('/api/v1/settings/signin_providers');
  assert.equal(pub.status, 404);

  // The broker sync reads the approved values with the key (operations identity only).
  const approvedForBroker = await readApproved(db.pool, loadConfig().key);
  assert.ok(approvedForBroker);
  assert.equal(approvedForBroker.secrets['google.client_secret'], googleSecret);
  const { values, plan } = envFromSettings(approvedForBroker.body, approvedForBroker.secrets);
  assert.equal(values.TRAVELLER_GOOGLE_CLIENT_ID, providers.providers.google.clientId);
  assert.equal(values.TRAVELLER_GOOGLE_CLIENT_SECRET, googleSecret);
  assert.deepEqual(
    plan.map((p) => [p.provider, p.status]),
    [
      ['google', 'write'],
      ['microsoft', 'missing_secret'],
      ['facebook', 'missing_client_id'],
      ['line', 'missing_secret'],
      ['wechat', 'missing_client_id'],
    ],
  );
});

test('broker env merge: replaces keys in place, appends new ones, quotes unsafe values', () => {
  const before = 'PG_PASS=keep\nTRAVELLER_GOOGLE_CLIENT_ID=mock-google\n# comment\n';
  const merged = mergeEnv(before, {
    TRAVELLER_GOOGLE_CLIENT_ID: 'real.apps.googleusercontent.com',
    TRAVELLER_GOOGLE_CLIENT_SECRET: 'a$b c',
  });
  assert.equal(
    merged.text,
    "PG_PASS=keep\nTRAVELLER_GOOGLE_CLIENT_ID=real.apps.googleusercontent.com\n# comment\nTRAVELLER_GOOGLE_CLIENT_SECRET='a$b c'\n",
  );
  assert.deepEqual(merged.changed, [
    'TRAVELLER_GOOGLE_CLIENT_ID',
    'TRAVELLER_GOOGLE_CLIENT_SECRET',
  ]);
  assert.deepEqual(mergeEnv(merged.text, { TRAVELLER_GOOGLE_CLIENT_SECRET: 'a$b c' }).changed, []);
  assert.throws(() => envValue("it's"), /quote or line break/);
  assert.deepEqual(envKeys('wechat'), {
    id: 'TRAVELLER_WECHAT_CLIENT_ID',
    secret: 'TRAVELLER_WECHAT_CLIENT_SECRET',
  });
});

// Insurer partners (ADR-062, migration 051).
const png1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('contracts: insurer partners need a portal to be active, unique ids and portals; public view hides contacts', () => {
  assert.equal(insurerPartnersSchema.safeParse(defaultInsurerPartners).success, true);
  assert.deepEqual(
    defaultInsurerPartners.insurers.map((p) => p.id),
    ['demo-a', 'demo-b', 'demo-c', 'demo-d', 'demo-e'],
  );
  const extra = {
    ...newInsurerPartner('lane-xang', 'Lane Xang Assurance', 'LX'),
    status: 'active',
  };
  const noPortal = insurerPartnersSchema.safeParse({ insurers: [extra] });
  assert.equal(noPortal.success, false);
  assert.match(JSON.stringify(noPortal.error?.issues), /needs a portal/);
  const twice = insurerPartnersSchema.safeParse({
    insurers: [defaultInsurerPartners.insurers[0], defaultInsurerPartners.insurers[0]],
  });
  assert.match(JSON.stringify(twice.error?.issues), /own id/);
  const sharedPortal = insurerPartnersSchema.safeParse({
    insurers: [
      defaultInsurerPartners.insurers[0],
      {
        ...defaultInsurerPartners.insurers[1],
        tenantId: defaultInsurerPartners.insurers[0].tenantId,
      },
    ],
  });
  assert.match(JSON.stringify(sharedPortal.error?.issues), /already uses this portal/);
  assert.equal(
    insurerPartnersSchema.safeParse({ insurers: [{ ...extra, id: 'Bad Id', tenantId: null }] })
      .success,
    false,
  );
  const shown = publicInsurer({
    ...extra,
    tenantId: randomUUID(),
    contactPerson: { name: 'Account manager', email: 'am@insurer.example', phone: '+856 20 1' },
    agreement: { status: 'signed', reference: 'AGR-1', signedOn: '2026-12-01' },
  } as never);
  assert.doesNotMatch(JSON.stringify(shown), /Account manager|am@insurer|AGR-1|tenantId/);
  // Older contacts versions without the data protection keys still parse.
  const { dataProtectionOwner, dataProtectionEmail, ...older } = emptyContacts;
  void dataProtectionOwner;
  void dataProtectionEmail;
  assert.equal(contactsSchema.parse(older).dataProtectionOwner, null);
});

test('insurer partners: create a portal, upload a logo, four-eyes approval; the directory routes by it', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    s = await actor(staff),
    second = await actor(secondAdmin);

  // Signed out, the directory always answers (placeholders until a version is approved),
  // with public fields only.
  const before = (await request(app.getHttpServer()).get('/api/v1/insurers').expect(200))
    .body as PublicInsurers;
  assert.ok(before.insurers.some((p) => p.id === 'demo-a'));
  assert.doesNotMatch(JSON.stringify(before), /contactPerson|tenantId|agreement/);

  // Portals: admin creates, staff reads but cannot create.
  await send(s, 'post', '/admin/settings/portals', { name: 'Staff portal' }).expect(403);
  const portal = (
    await send(a, 'post', '/admin/settings/portals', {
      name: 'Synthetic Lane Xang Assurance',
    }).expect(201)
  ).body as InsurerPortal;
  const portals = (await get(s, '/admin/settings/portals').expect(200)).body
    .items as InsurerPortal[];
  assert.ok(portals.some((p) => p.id === portal.id && p.members === 0));
  assert.ok(portals.some((p) => p.id === user(201)));

  // Logos: PNG, JPEG or WebP by magic bytes only; served immutable with nosniff.
  await send(a, 'post', '/admin/settings/assets', {
    dataBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>').toString(
      'base64',
    ),
  }).expect(422);
  await send(s, 'post', '/admin/settings/assets', { dataBase64: png1x1 }).expect(403);
  const logo = (await send(a, 'post', '/admin/settings/assets', { dataBase64: png1x1 }).expect(201))
    .body as SettingAsset;
  assert.equal(logo.mime, 'image/png');
  const image = await request(app.getHttpServer())
    .get(`/api/v1/settings/assets/${logo.sha256}`)
    .expect(200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.equal(image.headers['x-content-type-options'], 'nosniff');
  await request(app.getHttpServer())
    .get(`/api/v1/settings/assets/${'0'.repeat(64)}`)
    .expect(404);

  // A draft from the active version (or the placeholders) plus the new partner.
  const list = (await get(a, '/admin/settings/versions?section=insurer_partners').expect(200)).body
    .items as SettingVersion[];
  const active = list.find((v) => v.status === 'approved');
  const draft = (
    await send(a, 'post', '/admin/settings/versions', {
      section: 'insurer_partners',
      ...(active ? { fromVersionId: active.id } : {}),
    }).expect(201)
  ).body as SettingVersion;
  const current = draft.body as InsurerPartners;
  const partner = {
    ...newInsurerPartner('synthetic-lane-xang', 'Synthetic Lane Xang Assurance', 'LX'),
    status: 'active' as const,
    tenantId: portal.id,
    logo: logo.sha256,
    hotline: '+856 21 555 000',
    contactPerson: { name: 'Partner desk', email: 'desk@insurer.example', phone: null },
    agreement: { status: 'negotiating' as const, reference: 'AGR-TEST', signedOn: null },
  };
  const body = {
    insurers: [...current.insurers.filter((p) => p.id !== partner.id), partner],
  };
  const unknownPortal = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { insurers: [...body.insurers.slice(0, -1), { ...partner, tenantId: randomUUID() }] },
    expectedRevision: draft.revision,
  }).expect(422);
  assert.equal(unknownPortal.body.error.code, 'PORTAL_UNKNOWN');
  const unknownLogo = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { insurers: [...body.insurers.slice(0, -1), { ...partner, logo: 'f'.repeat(64) }] },
    expectedRevision: draft.revision,
  }).expect(422);
  assert.equal(unknownLogo.body.error.code, 'LOGO_UNKNOWN');
  // A brand already on quotes cannot disappear: suspend it instead.
  const inUse = (
    await db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('SELECT insurer_id FROM operations_insurer_brands_in_use()'),
    )
  ).rows.map((r) => r.insurer_id as string);
  if (inUse.length) {
    const dropped = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: { insurers: body.insurers.filter((p) => p.id !== inUse[0]) },
      expectedRevision: draft.revision,
    }).expect(422);
    assert.equal(dropped.body.error.code, 'INSURER_IN_USE');
  }
  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body,
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  await send(a, 'post', `/admin/settings/versions/${saved.id}/publish`).expect(403);
  await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
  await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, { approve: true }).expect(
    403,
  );
  await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
    approve: true,
  }).expect(201);

  // The directory now lists the partner publicly, without its contact person or agreement.
  const after = (await request(app.getHttpServer()).get('/api/v1/insurers').expect(200))
    .body as PublicInsurers;
  const shown = after.insurers.find((p) => p.id === partner.id);
  assert.equal(shown?.hotline, '+856 21 555 000');
  assert.equal(shown?.logo, logo.sha256);
  assert.doesNotMatch(JSON.stringify(after), /Partner desk|desk@insurer|AGR-TEST/);

  // Server routing reads the approved directory: brand -> portal and portal -> brand.
  const dir = await db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
    insurerDirectory(tx),
  );
  assert.equal(dir.tenants[partner.id], portal.id);
  assert.equal(brandOfTenant(dir, portal.id), partner.id);
  assert.equal(assertQuotable(dir, partner.id).id, partner.id);
  assert.throws(() => assertQuotable(dir, 'no-such-insurer'), /not available/);
  assert.throws(
    () =>
      assertQuotable(
        { ...dir, insurers: dir.insurers.map((p) => ({ ...p, status: 'suspended' as const })) },
        partner.id,
      ),
    /not available/,
  );

  // Portal access goes to people waiting after a broker sign-in only.
  await send(s, 'post', `/admin/settings/portals/${portal.id}/members`, {
    userId: user(staff),
  }).expect(403);
  const seeded = await send(a, 'post', `/admin/settings/portals/${portal.id}/members`, {
    userId: user(staff),
  });
  assert.ok([409].includes(seeded.status), JSON.stringify(seeded.body));

  // Audit: the portal, logo and version transitions are in the console trail.
  const audit = await auditTrail();
  const actions = JSON.stringify(audit);
  assert.match(actions, /settings\.portal_created/);
});

// Products, rates, commission and emergency numbers (ADR-063, migration 052).
test('contracts: products need non-overlapping bands and one active package; emergency numbers need a source', () => {
  assert.equal(productsSettingSchema.safeParse(defaultProductsSetting).success, true);
  assert.deepEqual(
    defaultProductsSetting.products.map((p) => p.id),
    workbook.map((p) => p.id),
  );
  const gold = defaultProductsSetting.products[0];
  const overlap = productsSettingSchema.safeParse({
    ...defaultProductsSetting,
    products: [{ ...gold, bands: [...gold.bands, { minDays: 3, maxDays: 5, amountMinor: 1 }] }],
  });
  assert.match(JSON.stringify(overlap.error?.issues), /overlap/);
  const none = productsSettingSchema.safeParse({
    ...defaultProductsSetting,
    products: defaultProductsSetting.products.map((p) => ({ ...p, status: 'withdrawn' })),
  });
  assert.match(JSON.stringify(none.error?.issues), /at least one active/);
  assert.equal(
    productsSettingSchema.safeParse({ ...defaultProductsSetting, commissionRateBps: 5000 }).success,
    false,
  );
  assert.equal(emergencyNumbersSchema.safeParse(defaultEmergencyNumbersSetting).success, true);
  const pendingButConfirmed = emergencyNumbersSchema.safeParse({
    numbers: defaultEmergencyNumbersSetting.numbers.map((n) => ({ ...n, status: 'confirmed' })),
  });
  assert.match(JSON.stringify(pendingButConfirmed.error?.issues), /names the Ministry letter/);
  const noPolice = emergencyNumbersSchema.safeParse({
    numbers: defaultEmergencyNumbersSetting.numbers.filter((n) => n.id !== 'police'),
  });
  assert.equal(noPolice.success, false);
});

test('products and emergency numbers: four-eyes approval reprices quotes and updates the public lists', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin);
  const server = app.getHttpServer();

  const latest = async (section: string) =>
    (
      (await get(a, `/admin/settings/versions?section=${section}`).expect(200)).body
        .items as SettingVersion[]
    ).find((v) => v.status === 'approved');
  const approveNew = async (section: string, change: (body: never) => unknown) => {
    const active = await latest(section);
    const draft = (
      await send(a, 'post', '/admin/settings/versions', {
        section,
        ...(active ? { fromVersionId: active.id } : {}),
      }).expect(201)
    ).body as SettingVersion;
    const saved = (
      await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
        body: change(draft.body as never),
        expectedRevision: draft.revision,
      }).expect(200)
    ).body as SettingVersion;
    await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
    await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(403);
    await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(201);
    return saved;
  };

  // Signed out, both lists answer before anything is approved (code defaults) or after.
  const before = (await request(server).get('/api/v1/products').expect(200)).body as PublicCatalog;
  assert.ok(before.products.length >= 1);
  const numbers = (await request(server).get('/api/v1/settings/emergency-numbers').expect(200))
    .body as PublicEmergencyNumbers;
  assert.ok(numbers.numbers.some((n) => n.id === 'police'));

  // A product on existing quotes cannot be removed; withdrawing is the way out.
  const inUse = (
    await db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('SELECT product_id FROM operations_products_in_use()'),
    )
  ).rows.map((r) => r.product_id as string);
  if (inUse.length) {
    const active = await latest('products');
    const draft = (
      await send(a, 'post', '/admin/settings/versions', {
        section: 'products',
        ...(active ? { fromVersionId: active.id } : {}),
      }).expect(201)
    ).body as SettingVersion;
    const body = draft.body as ProductsSetting;
    const dropped = await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: { ...body, products: body.products.filter((p) => p.id !== inUse[0]) },
      expectedRevision: draft.revision,
    });
    // Keeping one active product may already refuse it (400); otherwise PRODUCT_IN_USE (422).
    assert.ok([400, 422].includes(dropped.status), String(dropped.status));
    if (dropped.status === 422) assert.equal(dropped.body.error.code, 'PRODUCT_IN_USE');
  }

  // A new active package is priced from the approved version. Other test files use Gold and
  // Platinum at the workbook rates and the default commission, so this test leaves those alone
  // and removes its package again (it was never quoted).
  const extra = {
    ...defaultProductsSetting.products[0],
    id: 'zz-settings-test',
    name: { en: 'Settings test package', lo: null },
    bands: [{ minDays: 1, maxDays: 5, amountMinor: 123_000 }],
    termsVersion: 'settings-test-1',
    synthetic: true,
    suggested: false,
  };
  await approveNew('products', (body: ProductsSetting) => ({
    ...body,
    products: [...body.products.filter((p) => p.id !== extra.id), extra],
  }));
  const after = (await request(server).get('/api/v1/products').expect(200)).body as PublicCatalog;
  assert.equal(after.commissionRateBps, before.commissionRateBps);
  assert.equal(after.products.find((p) => p.id === extra.id)?.bands[0].amountMinor, 123_000);
  // The server prices from the approved version.
  const catalog = await db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
    productCatalog(tx),
  );
  assert.equal(priceFor(extra.id, '2026-12-10', '2026-12-12', 2, catalog.active), 246_000);
  assert.equal(priceFor(extra.id, '2026-12-10', '2026-12-20', 2, catalog.active), null);
  assert.throws(() => quotableProduct(catalog, 'no-such-package'), /unavailable/);
  await approveNew('products', (body: ProductsSetting) => ({
    ...body,
    products: body.products.filter((p) => p.id !== extra.id),
  }));
  const restored = (await request(server).get('/api/v1/products').expect(200))
    .body as PublicCatalog;
  assert.ok(!restored.products.some((p) => p.id === extra.id));

  // Emergency numbers: tourist police added, still pending confirmation.
  await approveNew('emergency_numbers', (body: EmergencyNumbersSetting) => ({
    numbers: [
      ...body.numbers.filter((n) => n.id !== 'tourist_police'),
      {
        id: 'tourist_police',
        number: '1192',
        label: { en: 'Tourist police', lo: 'ຕຳຫຼວດທ່ອງທ່ຽວ' },
        status: 'unconfirmed',
        source: 'Commonly published; pending MoPS confirmation',
      },
    ],
  }));
  const listed = (await request(server).get('/api/v1/settings/emergency-numbers').expect(200))
    .body as PublicEmergencyNumbers;
  assert.equal(listed.numbers.find((n) => n.id === 'tourist_police')?.number, '1192');
  await approveNew('emergency_numbers', () => defaultEmergencyNumbersSetting);
});

test('government dashboard policy: bounds, four-eyes approval writes the policy row', async () => {
  // Bounds mirror the gov_dashboard_policy CHECKs (migration 053).
  assert.equal(govDashboardPolicySchema.safeParse(defaultGovDashboardPolicy).success, true);
  for (const bad of [
    { minCell: 2, monthsShown: 6 },
    { minCell: 51, monthsShown: 6 },
    { minCell: 5, monthsShown: 25 },
    { minCell: 5.5, monthsShown: 6 },
    { minCell: 5, monthsShown: 6, extra: 1 },
  ])
    assert.equal(govDashboardPolicySchema.safeParse(bad).success, false, JSON.stringify(bad));

  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin);
  const policy = () =>
    db.tx({ userId: user(admin), tenantId: operations }, async (tx) => {
      const r = await tx.query<{ min_cell: number; months_shown: number; updated_at: Date }>(
        'SELECT min_cell,months_shown,updated_at FROM gov_dashboard_policy',
      );
      return r.rows[0];
    });
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'gov_dashboard_policy' }).expect(
      201,
    )
  ).body as SettingVersion;
  assert.deepEqual(draft.body, defaultGovDashboardPolicy);
  // Out of bounds is refused at the API, before it can reach the table.
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { minCell: 1, monthsShown: 6 },
    expectedRevision: draft.revision,
  }).expect(400);
  // The gov dashboard test reads the live policy concurrently, so this keeps the default values
  // and proves the write through updated_at.
  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: defaultGovDashboardPolicy,
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
  const before = await policy();
  // The author cannot approve their own change; nothing is written.
  await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, { approve: true }).expect(
    403,
  );
  assert.equal((await policy()).updated_at.getTime(), before.updated_at.getTime());
  await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
    approve: true,
  }).expect(201);
  const after = await policy();
  assert.equal(after.min_cell, 5);
  assert.equal(after.months_shown, 6);
  assert.ok(after.updated_at.getTime() > before.updated_at.getTime());
  // The runtime role still cannot write the row directly.
  await assert.rejects(
    db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('UPDATE gov_dashboard_policy SET min_cell=3'),
    ),
  );
});

test('service times: bounds, four-eyes approval, public view and server readers (ADR-083)', async () => {
  // Defaults are the values the code used before Settings.
  assert.equal(serviceTimesSchema.safeParse(defaultServiceTimes).success, true);
  assert.equal(defaultServiceTimes.quoteValidMinutes, 30);
  assert.equal(defaultServiceTimes.claimLinkHours, 72);
  assert.equal(defaultServiceTimes.stuckAfterHours, 48);
  assert.equal(defaultServiceTimes.supportReopenDays, 14);
  assert.equal(defaultServiceTimes.govRollupHour, 2);
  assert.deepEqual(defaultServiceTimes.supportTargets.payment, supportSla.targets.payment);
  for (const bad of [
    { quoteValidMinutes: 4 },
    { quoteValidMinutes: 30.5 },
    // The claim link table allows at most 7 days (migration 020).
    { claimLinkHours: 169 },
    { supportReopenDays: 0 },
    { govRollupHour: 24 },
    { extra: 1 },
    {
      supportTargets: {
        ...defaultServiceTimes.supportTargets,
        payment: { firstResponseHours: 10, resolutionHours: 5 },
      },
    },
  ])
    assert.equal(
      serviceTimesSchema.safeParse({ ...defaultServiceTimes, ...bad }).success,
      false,
      JSON.stringify(bad),
    );

  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin),
    clerk = await actor(staff);
  const server = app.getHttpServer();
  const asAdmin = <T>(fn: (tx: never) => Promise<T>) =>
    db.tx({ userId: user(admin), tenantId: operations }, (tx) => fn(tx as never));
  const approve = async (body: ServiceTimesSetting) => {
    const items = (await get(a, '/admin/settings/versions?section=service_times').expect(200)).body
      .items as SettingVersion[];
    const active = items.find((v) => v.status === 'approved');
    const draft = (
      await send(a, 'post', '/admin/settings/versions', {
        section: 'service_times',
        ...(active ? { fromVersionId: active.id } : {}),
      }).expect(201)
    ).body as SettingVersion;
    const saved = (
      await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
        body,
        expectedRevision: draft.revision,
      }).expect(200)
    ).body as SettingVersion;
    await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
    // Four-eyes: the author cannot approve; a second admin can.
    await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(403);
    await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(201);
    return saved;
  };

  // Staff cannot author a version.
  assert.equal(
    (await send(clerk, 'post', '/admin/settings/versions', { section: 'service_times' })).status,
    403,
  );
  // Out of bounds is refused at the API.
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'service_times' }).expect(201)
  ).body as SettingVersion;
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...defaultServiceTimes, quoteValidMinutes: 2 },
    expectedRevision: draft.revision,
  }).expect(400);

  // Other test files run at the same time against the defaults, so this test only lengthens
  // quote validity (harmless to them) and restores the defaults at the end.
  const longer = { ...defaultServiceTimes, quoteValidMinutes: 45 };
  const saved = await approve(longer);
  const shown = (await request(server).get('/api/v1/settings/service-times').expect(200))
    .body as PublicServiceTimes;
  assert.equal(shown.quoteValidMinutes, 45);
  assert.ok(shown.version !== null && shown.version >= saved.version);
  const times = await asAdmin((tx) => serviceTimes(tx));
  assert.equal(times.quoteValidMinutes, 45);
  assert.equal(times.supportReopenDays, 14);
  // The nightly worker reads the approved start hour through the same public reader.
  assert.equal(await nightlyHour(db.pool), 2);
  const broken = { query: async () => Promise.reject(new Error('down')) } as never;
  assert.equal(await nightlyHour(broken, '5'), 5);

  await approve(defaultServiceTimes);
  assert.equal((await asAdmin((tx) => serviceTimes(tx))).quoteValidMinutes, 30);
  // The runtime role cannot write a ticket's copied reopen window afterwards.
  await assert.rejects(
    db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query('UPDATE support_tickets SET reopen_days=90'),
    ),
  );
});

test('TeleTour review policy: bounds, four-eyes approval writes the policy row (ADR-084)', async () => {
  // Bounds mirror the teletour_review_policies CHECKs (migration 030).
  assert.equal(teletourReviewPolicySchema.safeParse(defaultTeletourReviewPolicy).success, true);
  for (const bad of [
    { tourismSlaHours: 0 },
    { securitySlaHours: 2161 },
    { passportMarginDays: -1 },
    { passportMarginDays: 367 },
    { stageOrder: 'security_only' },
    { insuranceGate: 'none' },
    { tourismSlaHours: 1.5 },
    { extra: 1 },
  ])
    assert.equal(
      teletourReviewPolicySchema.safeParse({ ...defaultTeletourReviewPolicy, ...bad }).success,
      false,
      JSON.stringify(bad),
    );

  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin);
  const row = () =>
    db.tx({ userId: user(admin), tenantId: operations }, async (tx) => {
      const r = await tx.query<{
        stage_order: string;
        tourism_sla_hours: number;
        passport_margin_days: number;
        insurance_gate: string;
        decision_status: string;
        require_meals: boolean;
        require_shopping: boolean;
        updated_at: Date;
      }>(
        "SELECT stage_order,tourism_sla_hours,passport_margin_days,insurance_gate,decision_status,require_meals,require_shopping,updated_at FROM teletour_review_policies WHERE id='default'",
      );
      return r.rows[0];
    });
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'teletour_review_policy' }).expect(
      201,
    )
  ).body as SettingVersion;
  assert.deepEqual(draft.body, defaultTeletourReviewPolicy);
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...defaultTeletourReviewPolicy, tourismSlaHours: 0 },
    expectedRevision: draft.revision,
  }).expect(400);
  // TeleTour tests read the live policy at the same time, so this keeps the seeded values and
  // proves the write through updated_at.
  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: defaultTeletourReviewPolicy,
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
  const before = await row();
  await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, { approve: true }).expect(
    403,
  );
  assert.equal((await row()).updated_at.getTime(), before.updated_at.getTime());
  await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
    approve: true,
  }).expect(201);
  const after = await row();
  assert.equal(after.stage_order, 'tourism_then_security');
  assert.equal(after.tourism_sla_hours, 72);
  assert.equal(after.passport_margin_days, 180);
  assert.equal(after.insurance_gate, 'advisory');
  assert.equal(after.require_meals, false);
  assert.equal(after.require_shopping, false);
  // Configuration only: the ministries' decision mark is untouched.
  assert.equal(after.decision_status, 'PENDING_ADR_004');
  assert.ok(after.updated_at.getTime() > before.updated_at.getTime());
  await assert.rejects(
    db.tx({ userId: user(admin), tenantId: operations }, (tx) =>
      tx.query("UPDATE teletour_review_policies SET tourism_sla_hours=1 WHERE id='default'"),
    ),
  );
});

// Decision D-B (15 Dec 2026, test finding N1): traveller sign-up is switched in Settings and
// applies only when a second person approves. The flag is global and tests/signin.test.ts
// relies on it in parallel, so the applying approval runs in a transaction that is rolled back.
test('traveller sign-up switch: second approver applies it to the traveller.signin flag', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    f = await actor(finance);
  const flagSql = "SELECT default_enabled FROM feature_flags WHERE key='traveller.signin'";
  const before = (await db.pool.query(flagSql)).rows[0].default_enabled as boolean;
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'signin_providers' }).expect(201)
  ).body as SettingVersion;
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...providers, travellerSignup: !before },
    expectedRevision: draft.revision,
  }).expect(200);
  await send(a, 'post', `/admin/settings/versions/${draft.id}/submit`).expect(201);
  // Submitting changes nothing; the author cannot approve their own version.
  await send(a, 'post', `/admin/settings/versions/${draft.id}/decision`, { approve: true }).expect(
    403,
  );
  assert.equal(
    (await db.pool.query('SELECT status FROM setting_versions WHERE id=$1', [draft.id])).rows[0]
      .status,
    'submitted',
  );
  // A second person's approval applies the switch (seen inside the transaction only).
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    // Any value the other file left is fine: lock it, start from the opposite of the draft and
    // see the approval turn it over. Nothing outside this transaction is compared.
    await c.query(flagSql + ' FOR UPDATE');
    await c.query("UPDATE feature_flags SET default_enabled=$1 WHERE key='traveller.signin'", [
      before,
    ]);
    // The setting guard reads who decides from the session settings, as for the runtime role.
    await c.query("SELECT set_config('app.user_id',$1,true), set_config('app.tenant_id',$2,true)", [
      user(finance),
      operations,
    ]);
    await c.query(
      "UPDATE setting_versions SET status='retired' WHERE section='signin_providers' AND status='approved' AND tenant_id=$1",
      [operations],
    );
    await c.query("UPDATE setting_versions SET status='approved',decided_by=$2 WHERE id=$1", [
      draft.id,
      user(finance),
    ]);
    assert.equal((await c.query(flagSql)).rows[0].default_enabled, !before);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
  await send(f, 'post', `/admin/settings/versions/${draft.id}/decision`, {
    approve: false,
    reason: 'Synthetic test: switch checked, not applied.',
  }).expect(201);
});

test('sign-in defaults (M5): only the channel and dial code leave the providers section', async () => {
  await flagOn(operations);
  const a = await actor(admin);
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'signin_providers' }).expect(201)
  ).body as SettingVersion;
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...providers, phoneCountryCode: '856' },
    expectedRevision: draft.revision,
  }).expect(400);
  const saved = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: { ...providers, otpDefaultChannel: 'sms', phoneCountryCode: '+66' },
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
  const sql = 'SELECT * FROM settings_signin_defaults()';
  // Approved inside a rolled-back transaction: the sign-in tests read the live defaults.
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.user_id',$1,true), set_config('app.tenant_id',$2,true)", [
      user(finance),
      operations,
    ]);
    await c.query(
      "UPDATE setting_versions SET status='retired' WHERE section='signin_providers' AND status='approved' AND tenant_id=$1",
      [operations],
    );
    await c.query("UPDATE setting_versions SET status='approved',decided_by=$2 WHERE id=$1", [
      saved.id,
      user(finance),
    ]);
    const row = (await c.query(sql)).rows;
    assert.deepEqual(row, [{ otp_default_channel: 'sms', phone_country_code: '+66' }]);
    assert.deepEqual(Object.keys(row[0]).sort(), ['otp_default_channel', 'phone_country_code']);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
  const f = await actor(finance);
  await send(f, 'post', `/admin/settings/versions/${saved.id}/decision`, {
    approve: false,
    reason: 'Synthetic test: defaults checked, not applied.',
  }).expect(201);
});

test('reference lists (L4, L7, L8): banks, first nationalities and claim reasons, four-eyes and public', async () => {
  for (const bad of [
    { topNationalities: ['XX'] },
    { topNationalities: ['LA', 'la'] },
    { topNationalities: [] },
    { payoutBanks: [] },
    {
      payoutBanks: [
        { id: 'same', name: { en: 'A bank', lo: '' } },
        { id: 'same', name: { en: 'B bank', lo: '' } },
      ],
    },
    { declineReasons: [{ id: 'x', name: { en: 'Too short id', lo: '' } }] },
    { extra: 1 },
  ])
    assert.equal(
      referenceListsSchema.safeParse({ ...defaultReferenceLists, ...bad }).success,
      false,
      JSON.stringify(bad),
    );
  assert.deepEqual(
    referenceListsSchema.parse({ ...defaultReferenceLists, topNationalities: ['th', ' la '] })
      .topNationalities,
    ['TH', 'LA'],
  );

  await flagOn(operations);
  const a = await actor(admin),
    second = await actor(secondAdmin),
    clerk = await actor(staff);
  const server = app.getHttpServer();
  const shown = async () =>
    (await request(server).get('/api/v1/settings/reference-lists').expect(200))
      .body as PublicReferenceLists;
  const before = await shown();
  if (before.version === null)
    assert.deepEqual(before, { ...defaultReferenceLists, version: null });

  assert.equal(
    (await send(clerk, 'post', '/admin/settings/versions', { section: 'reference_lists' })).status,
    403,
  );
  const approve = async (body: ReferenceListsSetting) => {
    const items = (await get(a, '/admin/settings/versions?section=reference_lists').expect(200))
      .body.items as SettingVersion[];
    const active = items.find((v) => v.status === 'approved');
    const draft = (
      await send(a, 'post', '/admin/settings/versions', {
        section: 'reference_lists',
        ...(active ? { fromVersionId: active.id } : {}),
      }).expect(201)
    ).body as SettingVersion;
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body: { ...body, topNationalities: ['ZZ'] },
      expectedRevision: draft.revision,
    }).expect(400);
    const saved = (
      await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
        body,
        expectedRevision: draft.revision,
      }).expect(200)
    ).body as SettingVersion;
    await send(a, 'post', `/admin/settings/versions/${saved.id}/submit`).expect(201);
    await send(a, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(403);
    await send(second, 'post', `/admin/settings/versions/${saved.id}/decision`, {
      approve: true,
    }).expect(201);
    return saved;
  };
  const changed: ReferenceListsSetting = {
    ...defaultReferenceLists,
    topNationalities: ['TH', 'LA', 'KR'],
    payoutBanks: [{ id: 'bcel', name: { en: 'BCEL', lo: 'ທະນາຄານການຄ້າ' } }],
    partialReasons: [],
  };
  const saved = await approve(changed);
  const after = await shown();
  assert.ok(after.version !== null && after.version >= saved.version);
  assert.deepEqual(after.topNationalities, ['TH', 'LA', 'KR']);
  assert.deepEqual(after.payoutBanks, changed.payoutBanks);
  assert.deepEqual(after.partialReasons, []);
  await approve(defaultReferenceLists);
  assert.deepEqual((await shown()).topNationalities, defaultReferenceLists.topNationalities);
});
