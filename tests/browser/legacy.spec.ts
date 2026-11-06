import pg from 'pg';
import { test, expect } from '@playwright/test';
import { loadConfig } from '../../server/config.js';
import { legacyReference } from './legacy.fixture.js';

test('upgraded legacy group can complete the browser demonstration bind', async ({
  page,
}, testInfo) => {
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
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  let c: { id: string; reference: string };
  try {
    const rows = (
      await pool.query(
        'SELECT c.id,c.reference,s.legacy_review_required,s.roster_version,s.purpose FROM cases c JOIN snapshots s ON s.id=c.current_snapshot WHERE c.reference=$1',
        [legacyReference(testInfo.project.name)],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      legacy_review_required: true,
      roster_version: null,
      purpose: 'insurance',
    });
    c = rows[0];
  } finally {
    await pool.end();
  }

  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Kham · security reviewer' });
  await expect(page.getByRole('heading', { name: 'Security review desk' })).toBeVisible();
  await page.getByLabel('Case reference').fill(c.reference);
  await page.getByRole('button', { name: 'Find assigned case' }).click();
  await page.getByRole('button').filter({ hasText: c.reference }).click();
  await expect(page.getByText('Waiting for the tourism stage to complete.')).toBeVisible();
  await expect(page.getByLabel('Outcome', { exact: true })).toHaveCount(0);

  for (const [account, heading] of [
    ['Noy · tourism reviewer', 'Tourism review desk'],
    ['Kham · security reviewer', 'Security review desk'],
  ] as const) {
    await page.getByLabel('Switch demonstration account').selectOption({ label: account });
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.getByLabel('Case reference').fill(c.reference);
    await page.getByRole('button', { name: 'Find assigned case' }).click();
    await expect(page.getByText(/^1 assigned versions · page 1, 1 shown\./)).toBeVisible();
    await page.getByRole('button').filter({ hasText: c.reference }).click();
    await page.getByLabel('Outcome', { exact: true }).selectOption('DEMO_APPROVED');
    await page.getByLabel('Reason', { exact: true }).fill('Legacy synthetic review approved');
    await page.getByRole('button', { name: 'Record immutable decision' }).click();
    await page.getByRole('button', { name: 'Confirm immutable decision' }).click();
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
  await expect(
    page.getByRole('heading', { name: `Legacy upgrade ${testInfo.project.name}` }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await page.getByLabel('I confirm the listed travellers').check();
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
