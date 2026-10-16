import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { test, expect } from '@playwright/test';
import { loadConfig } from '../../server/config.js';
import { contentHash, encrypt, insuredHash } from '../../server/domain.js';

const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const agency = (n: number) => `00000000-0000-4000-8000-${String(100 + n).padStart(12, '0')}`;

test('reviewed legacy group can complete the browser demonstration bind', async ({ page }) => {
  const config = loadConfig();
  const database = new URL(config.databaseUrl);
  if (
    database.hostname !== '127.0.0.1' ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(database.pathname)
  )
    throw new Error('Legacy browser fixture requires a disposable local database.');

  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Legacy browser journey',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: [
        {
          name: 'Legacy Synthetic Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-LEGACY-BROWSER',
        },
      ],
      itinerary: [
        {
          date: '2026-12-01',
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 10 },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  const legacyPayload = {
    ...c.payload,
    travellers: c.payload.travellers.map(
      ({ membershipId: _membershipId, ...traveller }: { membershipId?: string }) => traveller,
    ),
  };
  const snapshotId = randomUUID();
  const snapshot = {
    application: legacyPayload,
    reference: c.reference,
    version: c.version,
    profile: { tenantId: me.tenantId, kind: 'company', ownerId: user(2), version: 1 },
  };
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,legacy_review_required) VALUES($1,$2,$3,$4,$5,$6,$7,true)',
      [
        snapshotId,
        c.id,
        me.tenantId,
        c.version,
        encrypt(snapshot, `${me.tenantId}:${snapshotId}`, config.key),
        contentHash(snapshot),
        insuredHash(legacyPayload.travellers),
      ],
    );
    await client.query(
      "UPDATE cases SET status='SUBMITTED',current_snapshot=$1,payload=$2 WHERE id=$3",
      [snapshotId, encrypt(legacyPayload, `${me.tenantId}:${c.id}`, config.key), c.id],
    );
    for (const [reviewer, stage] of [
      [3, 'tourism'],
      [4, 'security'],
    ] as const)
      await client.query(
        'INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,$4,true,$5)',
        [snapshotId, me.tenantId, user(reviewer), stage, agency(reviewer)],
      );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }

  for (const [account, heading] of [
    ['Noy · tourism reviewer', 'Tourism review desk'],
    ['Kham · security reviewer', 'Security review desk'],
  ] as const) {
    await page.getByLabel('Switch demonstration account').selectOption({ label: account });
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.getByRole('button').filter({ hasText: c.reference }).click();
    await page.getByLabel('Reason', { exact: true }).fill('Legacy synthetic review approved');
    await page.getByRole('button', { name: 'Record immutable decision' }).click();
    await expect(
      page.getByText('An immutable decision has been recorded for this stage.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Back to assigned queue' }).click();
  }
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.goto('/#case/' + c.id);
  await expect(page.getByRole('heading', { name: 'Legacy browser journey' })).toBeVisible();
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await page.getByLabel('I have reviewed the sample terms').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  await page.getByRole('button', { name: 'Create demonstration payment' }).click();
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  const beforeBind = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(beforeBind.demoBindReady).toBe(true);
  expect(beforeBind.tour).toBeNull();
  await expect(page.getByRole('button', { name: 'Run demonstration bind' })).toBeVisible();
  await page.getByRole('button', { name: 'Run demonstration bind' }).click();
  await expect(page.getByText('Demo complete', { exact: true })).toBeVisible();
  const completed = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(completed.verification).toHaveLength(1);
  const currentMe = await (await page.request.get('/api/v1/me')).json();
  const checked = await page.request.post('/api/v1/verification/check', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': currentMe.csrf },
    data: { token: completed.verification[0].token },
  });
  expect(checked.ok(), await checked.text()).toBe(true);
  expect(await checked.json()).toMatchObject({
    insurance: { status: 'DEMO_CONFIRMED' },
    teletour: { status: 'NOT_SUBMITTED' },
    noCoverage: true,
  });
  await page.locator('#verification a').first().click();
  await expect(page.getByRole('heading', { name: 'Insurance status' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'TeleTour status' })).toBeVisible();
  await expect(page.locator('.verification-grid section').first().locator('.badge')).toHaveText(
    'demo confirmed',
  );
  await expect(page.locator('.verification-grid section').last().locator('.badge')).toHaveText(
    'Not submitted',
  );
  await expect(page.getByText('No real coverage or permit')).toBeVisible();
});
