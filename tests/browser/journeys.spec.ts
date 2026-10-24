import { test, expect, request, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

test('restricted admin console edits metadata and membership without case access', async ({
  page,
}) => {
  const actors = (await (await page.request.get('/api/v1/auth/actors')).json()) as {
    id: string;
    name: string;
  }[];
  const administrator = actors.find((actor) => actor.name === 'Ari · synthetic platform admin');
  expect(administrator).toBeDefined();
  await page.request.post('/api/v1/auth/dev', {
    headers: { Origin: 'http://127.0.0.1:5182' },
    data: { userId: administrator!.id },
  });
  const adminSession = await (await page.request.get('/api/v1/auth/session')).json();
  const createdOrg = await page.request.post('/api/v1/admin/organisations', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': adminSession.csrf },
    data: { name: 'Admin browser fixture', kind: 'agency', parentId: null },
  });
  expect(createdOrg.ok(), await createdOrg.text()).toBe(true);
  const orgId = (await createdOrg.json()).id;
  await page.goto('/#admin');
  await expect(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Organization', exact: true }).selectOption(orgId);
  await page.getByLabel('Organization name').fill('Synthetic admin browser fixture');
  await page.getByLabel('Confirm organization change').check();
  await page.getByRole('button', { name: 'Save organization' }).click();
  await expect(page.getByText('Organization saved.')).toBeVisible();
  await page.getByLabel('Member user ID').fill('00000000-0000-4000-8000-000000000014');
  await page.getByLabel('Member role').selectOption('preparer');
  await page.getByLabel('Confirm membership change').check();
  await page.getByRole('button', { name: 'Save membership' }).click();
  await expect(page.getByText('Membership saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit membership Synthetic admin target' }).click();
  await expect(page.getByLabel('Member role')).toHaveValue('preparer');
  await page.getByLabel('Active membership').uncheck();
  await page.getByLabel('Confirm membership change').check();
  let releaseMembers!: () => void;
  const memberGate = new Promise<void>((resolve) => (releaseMembers = resolve));
  let membersRouted!: () => void;
  const membersContinued = new Promise<void>((resolve) => (membersRouted = resolve));
  let membershipWrites = 0;
  let membershipReads = 0;
  await page.route(`**/api/v1/admin/organisations/${orgId}/memberships/*`, async (route) => {
    if (route.request().method() === 'PUT') membershipWrites++;
    await route.continue();
  });
  await page.route(`**/api/v1/admin/organisations/${orgId}/memberships`, async (route) => {
    if (route.request().method() === 'GET' && membershipReads++ === 0) {
      await memberGate;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"Unavailable"}',
      });
      membersRouted();
    } else {
      await route.continue();
    }
  });
  const reloadingMembers = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/v1/admin/organisations/${orgId}/memberships`) &&
      request.method() === 'GET',
  );
  await page.getByRole('button', { name: 'Save membership' }).click();
  await reloadingMembers;
  await expect(page.getByRole('combobox', { name: 'Organization', exact: true })).toBeDisabled();
  releaseMembers();
  await membersContinued;
  await expect(page.getByText('Membership saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save membership' })).toBeDisabled();
  await expect(page.getByText('Membership list could not be refreshed.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry memberships' }).click();
  await expect(
    page.getByRole('button', { name: 'Edit membership Synthetic admin target' }),
  ).toBeVisible();
  expect(membershipWrites).toBe(1);
  await page.unroute(`**/api/v1/admin/organisations/${orgId}/memberships`);
  await page.unroute(`**/api/v1/admin/organisations/${orgId}/memberships/*`);
  await page.getByRole('button', { name: 'Edit membership Synthetic admin target' }).click();
  await expect(page.getByLabel('Active membership')).not.toBeChecked();
  await page.getByLabel('Confirm membership change').check();
  await page
    .getByRole('combobox', { name: 'Organization', exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  await expect(page.getByLabel('Member user ID')).toHaveValue('');
  await expect(page.getByLabel('Confirm membership change')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Save membership' })).toBeDisabled();
  expect((await page.request.get('/api/v1/cases')).status()).toBe(403);
  expect((await page.request.get('/api/v1/reviews')).status()).toBe(403);
  expect((await page.request.get('/api/v1/insurer/tasks')).status()).toBe(403);

  const ordinary = actors.find((actor) => actor.name === 'Mali · traveller')!;
  await page.request.post('/api/v1/auth/dev', {
    headers: { Origin: 'http://127.0.0.1:5182' },
    data: { userId: ordinary.id },
  });
  await page.reload();
  await expect(page.getByText('Platform administrator access is required.')).toBeVisible();
  await expect(page.getByText('Synthetic admin browser fixture')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Admin demonstration account').selectOption(administrator!.id);
  await expect(page.getByRole('combobox', { name: 'Organization', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('combobox', { name: 'Organization', exact: true }).focus();
  await expect(page.getByRole('combobox', { name: 'Organization', exact: true })).toBeFocused();
});

test('individual application to demonstration evidence, responsive and accessible', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('overview.png'), fullPage: true });
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByLabel('Preferred name').fill('Synthetic Browser Profile');
  await page.getByLabel('Nationality (two letters)').fill('LA');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText(/Version [1-9]/)).toBeVisible();
  await page.getByRole('link', { name: 'Overview' }).click();
  const overviewAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    overviewAudit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await page.getByLabel('Destination', { exact: true }).fill('Browser journey ' + Date.now());
  await expect(page.getByLabel('Planned entry · Border of Access')).toBeVisible();
  const borders = await (await page.request.get('/reference/border-access.json')).json();
  await page
    .getByLabel('Planned entry · Border of Access')
    .selectOption(String(borders.checkpoints[0].id));
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await expect(page.getByText('No travellers in this draft yet.')).toBeVisible();
  await expect(page.locator('.draft-editor > .panel').first()).toContainText(
    'Gold · Placeholder insurer A · proposed only',
  );
  await expect(page.getByRole('button', { name: 'Edit trip & cover' })).toBeVisible();
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await page.getByLabel('Full name', { exact: true }).fill('Synthetic Browser Traveller');
  await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await page.getByLabel('Travel document number').fill('TEST-BROWSER');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('cover-and-travellers.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const formAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    formAudit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  await page.getByLabel('I have checked the traveller details').check();
  await page.getByRole('button', { name: 'Submit frozen version' }).click();
  await expect(page.getByRole('heading', { name: 'Submitted version' })).toBeVisible();
  await expect(page.getByText(`Planned entry: ${borders.checkpoints[0].name_en}`)).toBeVisible();
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  const caseId = page.url().split('#case/')[1].split('?')[0];
  const expiredQuote = (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).quotes[0];
  await page.clock.setFixedTime(new Date(Date.parse(expiredQuote.expiresAt) + 1000));
  await page.reload();
  await expect(page.getByText('This quote has expired.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Request a fresh demonstration quote' }),
  ).toBeVisible();
  await page.clock.setFixedTime(new Date());
  await page.getByRole('button', { name: 'Request a fresh demonstration quote' }).click();
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  await expect(page.getByRole('button', { name: 'Create demonstration payment' })).toBeVisible();
  await page.getByRole('radio', { name: /Card/ }).check();
  await page.getByRole('radio', { name: /Lao QR/ }).check();
  // A second tab can quote again before the accepted first quote creates its payment.
  const me = await (await page.request.get('/api/v1/me')).json();
  const secondQuote = await page.request.post(`/api/v1/cases/${caseId}/quotes`, {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: { productId: 'gold-demo', insurerId: 'demo-a' },
  });
  expect(secondQuote.ok()).toBe(true);
  await page.getByRole('button', { name: 'Create demonstration payment' }).click();
  await expect(page.getByText('Method: LAO QR')).toBeVisible();
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  const documents = page.getByRole('region', { name: 'Step 04 verification and documents' });
  await expect(documents).toContainText('Payment simulated successful');
  const reference = (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).reference;
  await expect(documents).toContainText(`Case reference ${reference}`);
  await expect(documents).toContainText('ePolicy download unavailable');
  await expect(documents.getByRole('link', { name: /ePolicy/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Run demonstration bind' }).click();
  await expect(page.getByText('Demo complete', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download workflow record' }).click();
  const file = await download;
  const evidence = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(evidence.noCoverage).toBe(true);
  const application = await (await page.request.get(`/api/v1/cases/${caseId}`)).json();
  await page.getByRole('link', { name: 'All applications' }).click();
  await page.getByPlaceholder('Search reference').fill(application.reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('1 matching applications')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('completed.png'), fullPage: true });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
});

test('insurance trip intake keeps optional stay and asks for planned entry at submission', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await page.getByLabel('Initial stay name (optional)').fill('Synthetic Guesthouse');
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await expect(page.getByText('Planned entry point is required.')).toBeVisible();
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await page.getByLabel('Full name', { exact: true }).fill('Synthetic Traveller');
  await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await page.getByLabel('Travel document number').fill('TEST-ENTRY');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Planned entry point is required.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit trip & cover' }).click();
  await page.getByLabel('Planned entry checkpoint detail').fill('Manual checkpoint');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  const id = page.url().split('#case/')[1].split('?')[0];
  const detail = await (await page.request.get(`/api/v1/cases/${id}`)).json();
  expect(detail.payload.destination).toBe('');
  expect(detail.payload.stayName).toBe('Synthetic Guesthouse');
  expect(detail.payload.entryPoint).toBe('Manual checkpoint');
});

test('quote breakdown and document status stay truthful for pending, failed and older quotes', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'individual',
      destination: '',
      entryPoint: 'Synthetic checkpoint',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      itinerary: [],
      travellers: [
        {
          name: 'Synthetic A',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-QUOTE-A',
        },
        {
          name: 'Synthetic B',
          nationality: 'LA',
          birthDate: '1992-01-01',
          documentNumber: 'TEST-QUOTE-B',
        },
      ],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok(), await submitted.text()).toBe(true);
  const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
    headers,
    data: { productId: 'gold-demo', insurerId: 'demo-a' },
  });
  expect(quoted.ok(), await quoted.text()).toBe(true);
  const q = (await quoted.json()).quotes[0];
  await page.goto(`/#case/${c.id}`);
  const breakdown = page.getByRole('region', { name: 'Proposed premium breakdown' });
  await expect(breakdown).toContainText('Net premium');
  await expect(breakdown).toContainText('LAK 45,000 per person');
  await expect(breakdown).toContainText('LAK 4,500 per person');
  await expect(breakdown).toContainText('LAK 20,000 per person');
  await expect(breakdown).toContainText('LAK 90,000');
  await expect(breakdown).toContainText('LAK 9,000');
  await expect(breakdown).toContainText('LAK 40,000');
  await expect(breakdown).toContainText('LAK 139,000');
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  await page.getByRole('button', { name: 'Create demonstration payment' }).click();
  const documents = page.getByRole('region', { name: 'Step 04 verification and documents' });
  await expect(documents).toContainText('Payment pending');
  await expect(documents).toContainText('ePolicy download unavailable');
  await expect(documents.getByRole('link', { name: /ePolicy/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Simulate failure' }).click();
  await expect(documents).toContainText('Payment failed');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(
      'UPDATE quotes SET net_minor=NULL,vat_minor=NULL,registration_minor=NULL,insured_count=NULL WHERE id=$1',
      [q.id],
    );
  } finally {
    await pool.end();
  }
  await page.reload();
  await expect(page.getByText('Breakdown unavailable for this earlier quote.')).toBeVisible();
  await expect(page.locator('.quote-total')).toContainText('LAK 139,000');
});

test('retail dates highlight proposed bands and friends can be imported without TeleTour', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  const start = await page.getByLabel('Planned entry date / requested cover start').inputValue();
  const end = new Date(Date.parse(start) + 3 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel('Planned exit date / requested cover end').fill(end);
  await expect(page.getByText(/4 travel days/)).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Proposed premiums per person' })
      .locator('tr[aria-current="true"]'),
  ).toContainText('4–7 days');
  await expect(page.getByRole('button', { name: /Select Platinum/ })).toBeVisible();
  await page.getByLabel('Destination', { exact: true }).fill('Synthetic friends trip');
  await page.getByLabel('Planned entry checkpoint detail').fill('Synthetic checkpoint');
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await page.getByText('Import a CSV or XLSX manifest').click();
  await page
    .getByLabel('Or paste CSV')
    .fill(
      'name,nationality,birthDate,documentNumber\nSynthetic Friend,LA,1990-01-01,TEST-FRIEND\nAnother Friend,11,1990-01-01,TEST-PRIVATE-99\n',
    );
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('1 valid rows · 1 errors')).toBeVisible();
  await expect(
    page.getByText(/row 3.nationality: Use a two-letter nationality code/),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download error report' }).click();
  const report = await downloadPromise;
  expect(report.suggestedFilename()).toBe('etravel-manifest-errors.csv');
  const reportText = await readFile(await report.path(), 'utf8');
  expect(reportText).toContain('row 3.nationality');
  expect(reportText).not.toContain('TEST-PRIVATE-99');
  await page
    .getByLabel('Or paste CSV')
    .fill(
      'name,nationality,birthDate,documentNumber\nSynthetic Friend,LA,1990-01-01,TEST-FRIEND\n',
    );
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('1 valid rows · 0 errors')).toBeVisible();
  await page.getByRole('button', { name: 'Replace draft manifest with these rows' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  await expect(page.getByText('TeleTour Contract')).toHaveCount(0);
});

test('group trip compares date-matched premiums and previews selected coverage', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  const progress = page.getByRole('region', { name: 'Application progress' });
  await expect(progress.locator(':scope > div')).toHaveCount(4);
  await expect(progress.locator('[aria-current="step"]')).toContainText('Trip & cover');
  const prices = page.getByRole('table', { name: 'Proposed premiums per person' });
  await expect(prices.locator('tr[aria-current="true"]')).toContainText('1 day');
  await expect(page.getByRole('button', { name: /Select Platinum/ })).toHaveCount(0);
  const start = await page.getByLabel('Planned entry date / requested cover start').inputValue();
  const endInput = page.getByLabel('Planned exit date / requested cover end');
  const fourDayEnd = new Date(Date.parse(start) + 3 * 86400000).toISOString().slice(0, 10);
  await endInput.fill(fourDayEnd);
  await expect(prices.locator('tr[aria-current="true"]')).toContainText('4–7 days');
  await page.getByRole('button', { name: /Select Platinum/ }).click();
  await expect(page.getByRole('heading', { name: 'Coverage list · Platinum' })).toBeVisible();
  const coverage = page.getByRole('table', { name: 'Proposed coverage limits' });
  await expect(coverage.getByRole('row', { name: /Accident medical expenses/ })).toContainText(
    'LAK 75,000,000',
  );
  await endInput.fill(start);
  await expect(prices.locator('tr[aria-current="true"]')).toContainText('1 day');
  await expect(page.getByRole('heading', { name: 'Coverage list · Gold' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Select Platinum/ })).toHaveCount(0);
  await endInput.fill(fourDayEnd);
  await page.getByRole('button', { name: /Select Platinum/ }).click();
  await page.getByRole('radio', { name: 'Placeholder insurer C' }).check();
  await page.setViewportSize({ width: 995, height: 900 });
  const left = await page.locator('.new-trip-fields').boundingBox();
  const right = await page.locator('.new-trip-pricing').boundingBox();
  const insurerBounds = await page.locator('.new-trip-insurer').boundingBox();
  const coverageBounds = await coverage.boundingBox();
  expect(left && right && left.x + left.width <= right.x).toBe(true);
  expect(insurerBounds && right && insurerBounds.width > right.width).toBe(true);
  expect(coverageBounds && right && coverageBounds.width > right.width).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('premium-comparison-995.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await progress.scrollIntoViewIfNeeded();
  await expect(progress.locator(':scope > div').nth(3)).toBeInViewport();
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(accessibility.violations.map((violation) => violation.id)).toEqual([]);
  await page.screenshot({ path: info.outputPath('premium-comparison-320.png'), fullPage: true });
  await page.getByLabel('Destination', { exact: true }).fill('Synthetic premium comparison trip');
  await page.getByLabel('Planned entry checkpoint detail').fill('Synthetic checkpoint');
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await expect(progress.locator('[aria-current="step"]')).toContainText('Traveller list');
  await expect(page.locator('.draft-editor > .panel').first()).toContainText(
    'Platinum · Placeholder insurer C · proposed only',
  );
  await expect(page.locator('.trip-summary-compact')).toBeVisible();
  await expect(page.getByText('No travellers in this draft yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit trip & cover' })).toBeVisible();
  const importBounds = await page.locator('.group-import summary').boundingBox();
  const addBounds = await page.getByRole('button', { name: 'Add traveller' }).boundingBox();
  const checksBounds = await page
    .getByRole('heading', { name: 'Application checks' })
    .boundingBox();
  const tourBounds = await page.getByRole('heading', { name: 'TeleTour Contract' }).boundingBox();
  expect(importBounds && addBounds && importBounds.y < addBounds.y).toBe(true);
  expect(checksBounds && tourBounds && checksBounds.y < tourBounds.y).toBe(true);
  await page.screenshot({ path: info.outputPath('traveller-step-320.png'), fullPage: true });
  await page.getByRole('button', { name: 'Edit trip & cover' }).click();
  await expect(page.getByRole('button', { name: /Select Platinum/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('table', { name: 'Proposed premiums per person' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Proposed coverage limits' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Placeholder insurer C' })).toBeChecked();
  await expect(page.locator('.draft-editor .place-picker')).not.toBeVisible();
  await page.setViewportSize({ width: 995, height: 900 });
  const editEntry995 = await page.getByLabel('Planned entry · Border of Access').boundingBox();
  const editDestination995 = await page.getByLabel('Destination', { exact: true }).boundingBox();
  expect(editEntry995 && editDestination995 && editEntry995.y < editDestination995.y).toBe(true);
  const editFields995 = await page.locator('.coverage-inputs').boundingBox();
  const editPricing995 = await page.locator('.draft-editor .new-trip-pricing').boundingBox();
  expect(
    editFields995 && editPricing995 && editFields995.x + editFields995.width <= editPricing995.x,
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('edited-trip-995.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('edited-trip-320.png'), fullPage: true });
  const editableInsurerBounds = await page.locator('.coverage-insurer').boundingBox();
  const editableFieldsBounds = await page.locator('.coverage-inputs').boundingBox();
  expect(
    editableInsurerBounds &&
      editableFieldsBounds &&
      editableInsurerBounds.width >= editableFieldsBounds.width,
  ).toBe(true);
  await page.getByText('Import traveller list (CSV/XLSX)').click();
  await page
    .getByLabel('Or paste CSV')
    .fill(
      'name,nationality,birthDate,documentNumber\nSynthetic Group Member,LA,1990-01-01,TEST-GROUP-FLOW\n',
    );
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await page.getByRole('button', { name: 'Replace draft manifest with these rows' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  await page.getByLabel('I have checked the traveller details').check();
  await page.getByRole('button', { name: 'Submit frozen version' }).click();
  await expect(progress.locator('[aria-current="step"]')).toContainText('Payment');
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await expect(page.locator('.purchase-panel').getByText('Placeholder insurer C')).toBeVisible();
  const caseId = page.url().split('#case/')[1].split('?')[0];
  const quoted = await (await page.request.get(`/api/v1/cases/${caseId}`)).json();
  expect(quoted.quotes[0]).toMatchObject({ productId: 'platinum-demo', insurerId: 'demo-c' });
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  await page.getByRole('button', { name: 'Create demonstration payment' }).click();
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(progress.locator('[aria-current="step"]')).toContainText('QR verify & ePolicy');
  await expect(page.getByText('ePolicy download unavailable.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download workflow record' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Prepare traveller QR' }).click();
  await expect(page.locator('#verification img')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('verification-step-320.png'), fullPage: true });
});

test('purchaser explicitly selects valid rows from an errorful manifest before saving', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await page.getByLabel('Destination', { exact: true }).fill('Synthetic selected-row trip');
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await expect(page).toHaveURL(/#case\/[0-9a-f-]+\?step=travellers/);
  const caseId = new URL(page.url()).hash.slice('#case/'.length).split('?')[0];
  await page.getByText('Import a CSV or XLSX manifest').click();
  await page
    .getByLabel('Or paste CSV')
    .fill(
      [
        'name,nationality,birthDate,documentNumber',
        'Synthetic Twin,LA,1990-01-01,TEST-CHOICE-A',
        'Invalid B,11,1990-01-01,TEST-CHOICE-B',
        ...Array.from(
          { length: 19 },
          (_, index) => `Synthetic Other ${index + 1},LA,1990-01-01,TEST-CHOICE-OTHER-${index + 1}`,
        ),
        'Synthetic Twin,LA,1990-01-01,TEST-CHOICE-D',
      ].join('\n'),
    );
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('21 valid rows · 1 errors')).toBeVisible();
  await expect(page.getByRole('button', { name: /Confirm and replace draft/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Select source row 2', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('checkbox', { name: 'Select source row 2', exact: true }),
  ).toBeChecked();
  await page.getByRole('button', { name: 'Next valid rows' }).click();
  await page.getByRole('checkbox', { name: 'Select source row 23', exact: true }).check();
  await expect(page.getByText('Selected source rows (2): 2, 23')).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page
    .getByRole('button', { name: 'Confirm and replace draft with 2 selected valid rows' })
    .click();
  expect(
    (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).payload.travellers,
  ).toHaveLength(0);
  const savedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/cases/${caseId}`) && response.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await savedResponse).status()).toBe(200);
  await expect(page.locator('fieldset.traveller-form')).toHaveCount(2);
  await expect(page.locator('fieldset.traveller-form').nth(0).getByLabel('Full name')).toHaveValue(
    'Synthetic Twin',
  );
  await expect(page.locator('fieldset.traveller-form').nth(1).getByLabel('Full name')).toHaveValue(
    'Synthetic Twin',
  );
  await expect(
    page.locator('fieldset.traveller-form').nth(0).getByLabel('Travel document number'),
  ).toHaveValue('TEST-CHOICE-A');
  await expect(
    page.locator('fieldset.traveller-form').nth(1).getByLabel('Travel document number'),
  ).toHaveValue('TEST-CHOICE-D');
  expect(
    (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).payload.travellers,
  ).toHaveLength(2);
  await page.reload();
  await expect(page.getByText('CSV · 21 valid · 1 error · 2 applied in draft v2')).toBeVisible();
  await page.getByText('Selected source rows for this import').click();
  await expect(page.getByText('2, 23', { exact: true })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  for (let i = 0; i < 10; i++) {
    const response = await page.request.post('/api/v1/imports/preview', {
      headers: {
        Origin: 'http://127.0.0.1:5182',
        'X-CSRF-Token': me.csrf,
        'X-Tenant-ID': me.tenantId,
      },
      data: {
        caseId,
        sourceKind: 'csv',
        csv: 'name,nationality,birthDate,documentNumber\nSynthetic Later,LA,1990-01-01,TEST-LATER\n',
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.reload();
  await expect(page.getByText('CSV · 21 valid · 1 error · 2 applied in draft v2')).toHaveCount(0);
  await page.getByRole('button', { name: 'Load older import previews' }).click();
  await expect(page.getByText('CSV · 21 valid · 1 error · 2 applied in draft v2')).toBeVisible();
});

test('manifest preview pages errors while the report retains every location', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('link', { name: 'Start an application', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await page.getByLabel('Destination', { exact: true }).fill('Synthetic error report trip');
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await page.getByText('Import a CSV or XLSX manifest').click();
  const header = 'name,nationality,birthDate,documentNumber';
  const invalidRows = Array.from(
    { length: 21 },
    (_, i) => `Synthetic Friend ${i + 1},11,1990-01-01,TEST-PRIVATE-${i + 1}`,
  );
  await page.getByLabel('Or paste CSV').fill([header, ...invalidRows].join('\n'));
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('0 valid rows · 21 errors')).toBeVisible();
  await expect(page.getByText('Errors 1–20 of 21')).toBeVisible();
  await expect(page.getByText(/^row 21\.nationality:/)).toBeVisible();
  await expect(page.getByText(/^row 22\.nationality:/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Next errors' }).click();
  await expect(page.getByText('Errors 21–21 of 21')).toBeVisible();
  await expect(page.getByText(/^row 22\.nationality:/)).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download error report' }).click();
  const report = await downloadPromise;
  const reportText = await readFile(await report.path(), 'utf8');
  const reportLines = reportText.split('\r\n');
  expect(reportLines).toHaveLength(22);
  for (let i = 0; i < invalidRows.length; i++) {
    expect(reportLines[i + 1]).toContain(`row ${i + 2}.nationality`);
  }
  expect(reportText).not.toContain('TEST-PRIVATE');
  expect(reportText).not.toContain('Synthetic Friend');
  await page.getByRole('button', { name: 'Previous errors' }).click();
  await expect(page.getByText('Errors 1–20 of 21')).toBeVisible();
  await page.getByLabel('Or paste CSV').fill([header, invalidRows[0]].join('\n'));
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('0 valid rows · 1 errors')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Manifest error pages' })).toHaveCount(0);
});

test('traveller editor pages a roster and saves a later traveller without losing earlier rows', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('link', { name: 'Start an application', exact: true })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const travellers = Array.from({ length: 21 }, (_, i) => ({
    name: `Synthetic Traveller ${i + 1}`,
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-PAGE-${i + 1}`,
  }));
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'individual',
      destination: 'Synthetic roster trip',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers,
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  await page.goto('/#case/' + c.id);
  await expect(page.locator('fieldset.traveller-form')).toHaveCount(20);
  await expect(page.getByText('Travellers 1–20 of 21')).toBeVisible();
  await page.getByRole('button', { name: 'Next travellers' }).click();
  await expect(page.locator('fieldset.traveller-form')).toHaveCount(1);
  await expect(page.getByText('Travellers 21–21 of 21')).toBeVisible();
  await page.locator('fieldset.traveller-form').getByLabel('Full name').fill('');
  await page.getByRole('button', { name: 'Previous travellers' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Travellers 21–21 of 21')).toBeVisible();
  await expect(page.getByText(/Traveller 21 · Full name:/)).toBeVisible();
  const invalidName = page.locator('fieldset.traveller-form').getByLabel('Full name');
  await expect(invalidName).toBeFocused();
  await invalidName.fill('Synthetic Corrected');
  const savedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/cases/${c.id}`) && response.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await savedResponse).status()).toBe(200);
  const saved = await (await page.request.get('/api/v1/cases/' + c.id)).json();
  expect(saved.payload.travellers).toHaveLength(21);
  expect(saved.payload.travellers[0].name).toBe('Synthetic Traveller 1');
  expect(saved.payload.travellers[20].name).toBe('Synthetic Corrected');
  await expect(page.getByText('Travellers 1–20 of 21')).toBeVisible();
  await page.getByRole('button', { name: 'Next travellers' }).click();
  await invalidName.fill('');
  await page.getByRole('button', { name: 'Previous travellers' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText(/Traveller 21 · Full name:/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove traveller 21' }).click();
  await expect(page.getByText(/Traveller 21 · Full name:/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await expect(page.getByText(/Traveller 21 · Full name:/)).toHaveCount(0);
});

test('TeleTour chooser pages group cases and finds an older reference', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  let olderReference = '';
  for (let index = 0; index < 21; index++) {
    const response = await page.request.post('/api/v1/cases', {
      headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
      data: {
        kind: 'group',
        destination: `Synthetic pagination trip ${index}`,
        startDate: '2026-12-01',
        endDate: '2026-12-01',
        travellers: [],
        itinerary: [],
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    if (index === 0) olderReference = (await response.json()).reference;
  }
  await page.getByRole('link', { name: 'Tele Tour Contract', exact: true }).click();
  await expect(page.getByText(/matching group trips · showing 1–20/)).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText(/matching group trips · showing 21–/)).toBeVisible();
  await page.getByPlaceholder('Search case reference').fill(olderReference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('1 matching group trips · showing 1–1')).toBeVisible();
  await expect(page.getByText(olderReference)).toBeVisible();
});

test('group trip has one overview with separate insurance and TeleTour states', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Shared trip overview journey',
      entryPoint: 'Synthetic checkpoint',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers: [
        {
          name: 'Synthetic Group Member',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-SHARED-TRIP',
        },
      ],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok(), await submitted.text()).toBe(true);

  await page.getByRole('link', { name: 'Insure Application' }).click();
  await expect(page.locator('.application-row', { hasText: c.reference })).toHaveCount(1);
  await page.locator('.application-row', { hasText: c.reference }).click();
  await expect(page).toHaveURL(new RegExp(`#trip/${c.id}$`));
  await expect(page.getByRole('heading', { name: 'Shared trip overview journey' })).toBeVisible();
  const insurance = page.getByRole('region', { name: 'Insurance workflow' });
  const tour = page.getByRole('region', { name: 'TeleTour workflow' });
  await expect(insurance).toContainText('Ready for a quote');
  await expect(tour).toContainText('Not submitted');
  await expect(insurance.getByRole('link', { name: 'Open insurance' })).toHaveAttribute(
    'href',
    `#case/${c.id}`,
  );
  await expect(tour.getByRole('link', { name: 'Open TeleTour' })).toHaveAttribute(
    'href',
    `#tour/${c.id}`,
  );
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await insurance.getByRole('link', { name: 'Open insurance' }).focus();
  await expect(insurance.getByRole('link', { name: 'Open insurance' })).toBeFocused();
  await insurance.getByRole('link', { name: 'Open insurance' }).click();
  await expect(page).toHaveURL(new RegExp(`#case/${c.id}$`));
  await page.goto(`/#tour/${c.id}`);
  await expect(page.getByRole('heading', { name: 'TeleTour Contract' })).toBeVisible();

  await page.getByLabel('Switch demonstration account').selectOption({
    label: 'Vieng · unrelated operator',
  });
  await expect
    .poll(async () => (await (await page.request.get('/api/v1/me')).json()).name)
    .toBe('Vieng · unrelated operator');
  await expect(page).toHaveURL(/#overview$/);
  await page.goto(`/#trip/${c.id}`);
  await expect(page.locator('#main-content')).not.toContainText(c.reference);
  await expect(page.getByText('Trip could not be loaded.')).toBeVisible();
});

test('TeleTour distributes vehicle assignments and pages preview without losing a later traveller', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'group',
      destination: 'Paged vehicle assignment',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: Array.from({ length: 21 }, (_, i) => ({
        name: `Synthetic Traveller ${i + 1}`,
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-PAGED-${i + 1}`,
      })),
      itinerary: [
        {
          date: '2026-12-01',
          route: 'Route',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
      vehicleLicence: { number: 'TEST-CAR-A', expiresOn: '2027-01-01', capacity: 21 },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  await page.goto('/#tour/' + c.id);
  const tour = page.locator('#teletour');
  await tour.getByRole('button', { name: 'Add vehicle' }).click();
  const firstVehicle = tour.locator('fieldset.licence-form').filter({ hasText: 'Vehicle 1' });
  const secondVehicle = tour.locator('fieldset.licence-form').filter({ hasText: 'Vehicle 2' });
  await secondVehicle.getByLabel('Licence reference').fill('TEST-CAR-B');
  await secondVehicle.getByLabel('Valid until').fill('2027-01-01');
  await secondVehicle.getByLabel('Passenger capacity').fill('1');
  const distribute = tour.getByRole('button', {
    name: 'Redistribute roster and remove unused vehicles',
  });
  await expect(distribute).toBeEnabled();
  await firstVehicle.getByLabel('Passenger capacity').fill('19');
  await expect(distribute).toBeDisabled();
  await firstVehicle.getByLabel('Passenger capacity').fill('20');
  await expect(distribute).toBeEnabled();
  await distribute.click();
  await expect(tour.getByLabel('Vehicle for traveller 1', { exact: true })).toHaveValue('0');
  await tour.getByLabel('Vehicle assignment page', { exact: true }).selectOption('1');
  await expect(tour.getByLabel('Vehicle for traveller 21')).toBeVisible();
  await expect(tour.getByLabel('Vehicle for traveller 21')).toHaveValue('1');
  await firstVehicle.getByLabel('Passenger capacity').fill('21');
  await distribute.focus();
  await distribute.press('Enter');
  await expect(secondVehicle).toHaveCount(0);
  await expect(distribute).toBeFocused();
  await expect(tour.getByRole('status')).toHaveText(
    'Draft assignments updated. 1 unused vehicle removed.',
  );
  await expect(tour.getByLabel('Vehicle for traveller 21')).toHaveValue('0');
  await tour.getByRole('button', { name: 'Add vehicle' }).click();
  await secondVehicle.getByLabel('Licence reference').fill('TEST-CAR-B');
  await secondVehicle.getByLabel('Valid until').fill('2027-01-01');
  await secondVehicle.getByLabel('Passenger capacity').fill('1');
  await firstVehicle.getByLabel('Passenger capacity').fill('20');
  await distribute.click();
  await expect(tour.getByLabel('Vehicle for traveller 21')).toHaveValue('1');
  await expect(tour.getByLabel('Vehicle for traveller 1', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations.map((violation) => violation.id)).toEqual([]);
  await tour.getByLabel('Entry checkpoint detail').fill('Wattay airport');
  await tour.getByLabel('Exit checkpoint detail').fill('Friendship Bridge');
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  await expect(tour.getByText('Synthetic Traveller 21')).toBeVisible();
  await expect(tour.getByText('Synthetic Traveller 1', { exact: true })).toHaveCount(0);
  const submission = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/cases/${c.id}/teletour`) &&
      response.request().method() === 'POST',
  );
  await tour.getByRole('button', { name: 'Confirm and submit version' }).click();
  expect((await submission).ok()).toBe(true);
  await expect(tour.getByText('TeleTour version 1')).toBeVisible();
  const saved = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(saved.tour.payload.travellers).toHaveLength(21);
  expect(saved.tour.payload.vehicles[0].travellerIds).toHaveLength(20);
  expect(saved.tour.payload.vehicles[1].travellerIds).toEqual([
    saved.tour.payload.travellers[20].membershipId,
  ]);
  const verification = page.locator('#verification');
  await expect(verification.locator('img')).toHaveCount(20);
  await expect(verification.getByText('Synthetic Traveller 21')).toHaveCount(0);
  await verification.getByLabel('Traveller QR page', { exact: true }).selectOption('1');
  await expect(verification.locator('img')).toHaveCount(1);
  await expect(
    verification.getByRole('img', { name: 'Verification QR for Synthetic Traveller 21' }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const qrAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(qrAudit.violations.map((violation) => violation.id)).toEqual([]);
  await page.goto('/#case/' + c.id);
  await expect(verification.locator('img')).toHaveCount(20);
  await verification.getByLabel('Traveller QR page', { exact: true }).selectOption('1');
  await expect(verification.locator('img')).toHaveCount(1);
  await expect(
    verification.getByRole('img', { name: 'Verification QR for Synthetic Traveller 21' }),
  ).toBeVisible();
});

test('a full-size group renders only the selected QR page in both workflows', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'group',
      destination: 'Full-size QR paging',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: Array.from({ length: 1000 }, (_, index) => ({
        name: `Synthetic Traveller ${index + 1}`,
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-QR-${index + 1}`,
      })),
      itinerary: [
        {
          date: '2026-12-01',
          route: 'Route',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  await page.goto(`/#tour/${c.id}`);
  const tour = page.locator('#teletour');
  await tour.getByRole('button', { name: 'Add vehicle' }).click();
  const firstVehicle = tour.locator('fieldset.licence-form').filter({ hasText: 'Vehicle 1' });
  const secondVehicle = tour.locator('fieldset.licence-form').filter({ hasText: 'Vehicle 2' });
  await firstVehicle.getByLabel('Licence reference').fill('TEST-CAR-1');
  await firstVehicle.getByLabel('Valid until').fill('2027-01-01');
  await firstVehicle.getByLabel('Passenger capacity').fill('500');
  await secondVehicle.getByLabel('Licence reference').fill('TEST-CAR-2');
  await secondVehicle.getByLabel('Valid until').fill('2027-01-01');
  await secondVehicle.getByLabel('Passenger capacity').fill('500');
  await tour
    .getByRole('button', { name: 'Redistribute roster and remove unused vehicles' })
    .click();
  await tour.getByLabel('Vehicle assignment page', { exact: true }).selectOption('49');
  await expect(tour.getByLabel('Vehicle for traveller 1000')).toHaveValue('1');
  await tour.getByLabel('Entry checkpoint detail').fill('Wattay airport');
  await tour.getByLabel('Exit checkpoint detail').fill('Friendship Bridge');
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  const submitted = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/cases/${c.id}/teletour`) &&
      response.request().method() === 'POST',
  );
  await tour.getByRole('button', { name: 'Confirm and submit version' }).click();
  expect((await submitted).ok()).toBe(true);
  const saved = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(
    saved.tour.payload.vehicles.map(
      (vehicle: { travellerIds: string[] }) => vehicle.travellerIds.length,
    ),
  ).toEqual([500, 500]);
  for (const route of ['tour', 'case']) {
    await page.goto(`/#${route}/${c.id}`);
    const verification = page.locator('#verification');
    await expect(verification.locator('img')).toHaveCount(20);
    await expect(verification.getByText('Synthetic Traveller 1000')).toHaveCount(0);
    await expect(
      verification.getByLabel('Traveller QR page', { exact: true }).locator('option'),
    ).toHaveCount(50);
    await verification.getByLabel('Traveller QR page', { exact: true }).selectOption('49');
    await expect(verification.locator('img')).toHaveCount(20);
    await expect(
      verification.getByRole('img', { name: 'Verification QR for Synthetic Traveller 1000' }),
    ).toBeVisible();
    await expect(verification.getByText('Synthetic Traveller 1', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('group operator can submit and amend TeleTour on desktop and phone', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const borderCatalog = await (await page.request.get('/reference/border-access.json')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'group',
      destination: 'TeleTour-first browser journey',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: [
        {
          name: 'Synthetic Group Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-TOUR-FIRST',
        },
        {
          name: 'Second Synthetic Group Traveller',
          nationality: 'LA',
          birthDate: '1991-01-01',
          documentNumber: 'TEST-TOUR-SECOND',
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
  await page.goto('/#tour/' + c.id);
  const tour = page.locator('#teletour');
  await expect(tour.getByRole('heading', { name: 'Plan and evidence' })).toBeVisible();
  await tour.getByRole('button', { name: 'Add vehicle' }).click();
  const secondVehicle = tour.locator('fieldset.licence-form').filter({ hasText: 'Vehicle 2' });
  await secondVehicle.getByLabel('Licence reference').fill('TEST-CAR-B');
  await secondVehicle.getByLabel('Valid until').fill('2027-01-01');
  await secondVehicle.getByLabel('Passenger capacity').fill('1');
  await tour.getByLabel('Vehicle for traveller 2').selectOption('1');
  await expect(secondVehicle.getByText('1 assigned')).toBeVisible();
  await tour
    .getByLabel('Entry · Border of Access')
    .selectOption(String(borderCatalog.checkpoints[0].id));
  await tour
    .getByLabel('Exit · Border of Access')
    .selectOption(String(borderCatalog.checkpoints[1].id));
  const placeCatalog = await (await page.request.get('/reference/lao-places.json')).json();
  const province = placeCatalog.provinces[0];
  const district = placeCatalog.districts.find((row: { pid: number }) => row.pid === province.pid);
  const village = placeCatalog.villages.find((row: { did: number }) => row.did === district.did);
  const stayLocation = tour.locator('.itinerary-day .place-picker').first();
  await stayLocation.getByLabel('Province / ແຂວງ').selectOption(String(province.pid));
  await stayLocation.getByLabel('District / ເມືອງ').selectOption(String(district.did));
  await stayLocation.getByLabel('Village / ບ້ານ').selectOption(String(village.vid));
  await stayLocation
    .getByLabel('Province / ແຂວງ')
    .selectOption(String(placeCatalog.provinces[1].pid));
  await expect(stayLocation.getByLabel('District / ເມືອງ')).toHaveValue('');
  await expect(stayLocation.getByLabel('Village / ບ້ານ')).toBeDisabled();
  await stayLocation.getByLabel('Province / ແຂວງ').selectOption(String(province.pid));
  await stayLocation.getByLabel('District / ເມືອງ').selectOption(String(district.did));
  await stayLocation.getByLabel('Village / ບ້ານ').selectOption(String(village.vid));
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  await expect(
    tour.getByText('TEST-CAR-B · valid until 2027-01-01 · 1 seats · 1 assigned'),
  ).toBeVisible();
  await expect(
    tour.getByText(
      `reference IDs ${borderCatalog.checkpoints[0].id} → ${borderCatalog.checkpoints[1].id}`,
    ),
  ).toBeVisible();
  await tour.getByRole('button', { name: 'Confirm and submit version' }).click();
  await expect(tour.getByText('TeleTour version 1')).toBeVisible();
  await expect(page.locator('#verification img')).toHaveCount(2);
  await page.goto('/#case/' + c.id);
  await expect(page.getByRole('heading', { name: 'Shared trip and roster frozen' })).toBeVisible();
  await expect(page.locator('#verification img')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#verification a').first().click();
  await expect(page.getByRole('heading', { name: 'Insurance status' })).toBeVisible();
  await expect(page.getByText('Not started')).toBeVisible();
  await expect(page.getByText('No real coverage or permit')).toBeVisible();
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  const first = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(first.tour.payload.entryBorder.id).toBe(String(borderCatalog.checkpoints[0].id));
  expect(first.tour.payload.itinerary[0].stayPlace.village.id).toBe(String(village.vid));
  const reviewer = await request.newContext({ baseURL: 'http://127.0.0.1:5182' });
  try {
    await reviewer.post('/api/v1/auth/dev', {
      headers: { Origin: 'http://127.0.0.1:5182' },
      data: { userId: '00000000-0000-4000-8000-000000000003' },
    });
    const reviewerMe = await (await reviewer.get('/api/v1/me')).json();
    const returned = await reviewer.post(`/api/v1/reviews/${first.tour.snapshotId}/decisions`, {
      headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': reviewerMe.csrf },
      data: {
        snapshotHash: first.tour.snapshotHash,
        outcome: 'RETURNED',
        reason: 'Correct the roster',
      },
    });
    expect(returned.ok(), await returned.text()).toBe(true);
  } finally {
    await reviewer.dispose();
  }
  await page.goto('/#tour/' + c.id);
  await expect(tour.getByLabel('Entry · Border of Access')).toHaveValue(
    String(borderCatalog.checkpoints[0].id),
  );
  await page.goto('/#case/' + c.id);
  await expect(page.getByLabel('Planned entry · Border of Access')).toHaveValue('');
  await page.getByLabel('Full name', { exact: true }).first().fill('Corrected Group Traveller');
  await page.getByRole('button', { name: 'Remove traveller 2' }).click();
  await page.getByLabel('Planned entry · Border of Access').selectOption('');
  await page.getByLabel('Planned entry checkpoint detail').fill('Revised manual entry');
  await page.getByText('Add Lao administrative location (optional)').click();
  const destinationPlace = page.locator('.draft-editor .place-picker').first();
  await destinationPlace.getByLabel('Province / ແຂວງ').selectOption(String(province.pid));
  await destinationPlace.getByLabel('District / ເມືອງ').selectOption(String(district.did));
  await destinationPlace.getByLabel('Village / ບ້ານ').selectOption(String(village.vid));
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Corrected Group Traveller')).toBeVisible();
  await page.goto('/#tour/' + c.id);
  await expect(tour.getByLabel('Entry · Border of Access')).toHaveValue('');
  await expect(tour.getByLabel('Entry checkpoint detail')).toHaveValue('Revised manual entry');
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  await tour.getByRole('button', { name: 'Confirm and submit version' }).click();
  await expect(tour.getByText(/TeleTour version 2 · snapshot/)).toBeVisible();
  const amended = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  expect(amended.tour.payload.travellers[0].name).toBe('Corrected Group Traveller');
  expect(amended.tour.payload.vehicles).toHaveLength(1);
  expect(amended.tour.payload.vehicles[0].travellerIds).toEqual([
    amended.tour.payload.travellers[0].membershipId,
  ]);
  expect(amended.tour.payload.destinationPlace.village.id).toBe(String(village.vid));
  expect(amended.tour.payload.entryPoint).toBe('Revised manual entry');
  expect(amended.tour.payload.entryBorder).toBeUndefined();
  expect(amended.verification[0].token).toBe(first.verification[0].token);
});

test('checkout and TeleTour show the frozen insurance entry after a returned Tour', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Frozen entry browser check',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      entryPoint: 'Wattay airport',
      travellers: [
        {
          name: 'Synthetic Group Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-FROZEN-ENTRY',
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
  const tourResponse = await page.request.post(`/api/v1/cases/${c.id}/teletour`, {
    headers,
    data: {
      expectedVersion: 0,
      idempotencyKey: crypto.randomUUID(),
      attested: true,
      payload: {
        ...c.payload,
        entryPoint: 'Friendship Bridge',
        exitPoint: 'Wattay airport',
        vehicleLicence: undefined,
        vehicles: [
          {
            ...c.payload.vehicleLicence,
            travellerIds: c.payload.travellers.map(
              (row: { membershipId: string }) => row.membershipId,
            ),
          },
        ],
      },
    },
  });
  expect(tourResponse.ok(), await tourResponse.text()).toBe(true);
  const tour = (await tourResponse.json()).tour;
  const reviewer = await request.newContext({ baseURL: 'http://127.0.0.1:5182' });
  try {
    await reviewer.post('/api/v1/auth/dev', {
      headers: { Origin: 'http://127.0.0.1:5182' },
      data: { userId: '00000000-0000-4000-8000-000000000003' },
    });
    const reviewerMe = await (await reviewer.get('/api/v1/me')).json();
    const returned = await reviewer.post(`/api/v1/reviews/${tour.snapshotId}/decisions`, {
      headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': reviewerMe.csrf },
      data: {
        snapshotHash: tour.snapshotHash,
        outcome: 'RETURNED',
        reason: 'Correct the plan',
      },
    });
    expect(returned.ok(), await returned.text()).toBe(true);
  } finally {
    await reviewer.dispose();
  }
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok(), await submitted.text()).toBe(true);
  await page.goto('/#case/' + c.id);
  await expect(page.getByText('Planned entry: Wattay airport')).toBeVisible();
  await page.goto('/#tour/' + c.id);
  await expect(page.getByLabel('Entry checkpoint · frozen with insurance')).toHaveValue(
    'Wattay airport',
  );
  await expect(page.getByLabel('Entry checkpoint · frozen with insurance')).toHaveAttribute(
    'readonly',
    '',
  );
});

test('insurer portal shows only its assigned synthetic pre-review summaries', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Synthetic insurer queue trip',
      entryPoint: 'Synthetic checkpoint',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: [
        {
          name: 'Synthetic Insurer Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-INSURER-PORTAL',
        },
      ],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok(), await submitted.text()).toBe(true);
  const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
    headers,
    data: { productId: 'gold-demo', insurerId: 'demo-a' },
  });
  expect(quoted.ok(), await quoted.text()).toBe(true);
  const q = (await quoted.json()).quotes[0];
  const accepted = await page.request.post(`/api/v1/quotes/${q.id}/accept`, {
    headers,
    data: { termsVersion: q.termsVersion, accepted: true },
  });
  expect(accepted.ok(), await accepted.text()).toBe(true);
  const payment = await page.request.post(`/api/v1/quotes/${q.id}/payment`, {
    headers,
    data: { idempotencyKey: crypto.randomUUID(), method: 'card' },
  });
  expect(payment.ok(), await payment.text()).toBe(true);
  const paid = await page.request.post(`/api/v1/payments/${(await payment.json()).id}/simulate`, {
    headers,
    data: { outcome: 'success' },
  });
  expect(paid.ok(), await paid.text()).toBe(true);
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Insurer A · demo portal' });
  await expect(page.getByRole('heading', { name: 'Insurer pre-review queue' })).toBeVisible();
  await expect(page.getByText(c.reference)).toBeVisible();
  await expect(page.locator('#main-content')).not.toContainText('Synthetic Insurer Traveller');
  const tasks = (await (await page.request.get('/api/v1/insurer/tasks')).json()) as {
    id: string;
    caseReference: string;
  }[];
  const task = tasks.find((item) => item.caseReference === c.reference)!;
  await page.route(`**/api/v1/insurer/tasks/${task.id}`, async (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Synthetic detail unavailable' } }),
    }),
  );
  await page.getByRole('link', { name: `View task ${c.reference}` }).click();
  await expect(page).toHaveURL(new RegExp(`#insurer-task/${task.id}$`));
  await expect(page.getByText('Insurer task could not be loaded.')).toBeVisible();
  await page.unroute(`**/api/v1/insurer/tasks/${task.id}`);
  await page.getByRole('button', { name: 'Retry task' }).click();
  await expect(page.getByRole('heading', { name: 'Insurer task detail' })).toBeVisible();
  await expect(page.locator('#main-content')).toContainText(c.reference);
  await expect(page.locator('#main-content')).not.toContainText('Synthetic Insurer Traveller');
  await expect(page.getByRole('button', { name: /bind|issue/i })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.back-link').focus();
  await expect(page.locator('.back-link')).toBeFocused();
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Insurer B · demo portal' });
  await expect
    .poll(async () => (await (await page.request.get('/api/v1/me')).json()).name)
    .toBe('Insurer B · demo portal');
  await expect(page).toHaveURL(/#overview$/);
  await page.goto(`/#insurer-task/${task.id}`);
  await expect(page.getByText('Insurer task could not be loaded.')).toBeVisible();
  await expect(page.locator('#main-content')).not.toContainText(c.reference);
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Insurer A · demo portal' });
  await expect(page.getByRole('heading', { name: 'Insurer pre-review queue' })).toBeVisible();
  await page.route('**/api/v1/insurer/tasks', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 350));
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Synthetic insurer queue unavailable' } }),
    });
  });
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Insurer B · demo portal' });
  await expect(page.locator('#main-content')).not.toContainText(c.reference);
  await expect(page.getByText('Synthetic insurer queue unavailable')).toBeVisible();
  await expect(page.getByText('Insurer queue could not be loaded.')).toBeVisible();
  await expect(page.getByText('No pre-review tasks')).toHaveCount(0);
  await expect(page.locator('#main-content')).not.toContainText(c.reference);
  await page.unroute('**/api/v1/insurer/tasks');
});

test('failed customer and group loads stop loading and retry in the same workspace', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'group',
      destination: 'Retry journey',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers: [],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const group = await created.json();
  const fail = async (route: import('@playwright/test').Route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Temporary synthetic outage' } }),
    });
  await page.route('**/api/v1/cases/page?**', fail);
  await page.getByRole('link', { name: 'Insure Application' }).click();
  await expect(page.getByText('Applications could not be loaded.')).toBeVisible();
  await expect(page.getByText('Loading applications…')).toHaveCount(0);
  await page.unroute('**/api/v1/cases/page?**', fail);
  await page.getByRole('button', { name: 'Retry applications' }).click();
  await expect(page.getByText(group.reference)).toBeVisible();

  await page.route('**/api/v1/cases/page?**', fail);
  await page.getByRole('link', { name: 'Tele Tour Contract' }).click();
  await expect(page.getByText('Group trips could not be loaded.')).toBeVisible();
  await expect(page.getByText('Loading group trips…')).toHaveCount(0);
  await page.unroute('**/api/v1/cases/page?**', fail);
  await page.getByRole('button', { name: 'Retry group trips' }).click();
  await expect(page.getByText(group.reference)).toBeVisible();

  await page.route(`**/api/v1/cases/${group.id}`, fail);
  await page.goto(`/#case/${group.id}`);
  await expect(page.getByText('Application could not be loaded.')).toBeVisible();
  await expect(page.getByText('Loading application…')).toHaveCount(0);
  await page.unroute(`**/api/v1/cases/${group.id}`, fail);
  await page.getByRole('button', { name: 'Retry application' }).click();
  await expect(page.locator('#main-content')).toContainText('Retry journey');
});

test('overview and refreshed officer queue hide stale content and recover in place', async ({
  page,
}) => {
  await page.goto('/');
  await page.route('**/api/v1/cases', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Synthetic case load failed' } }),
    }),
  );
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByText('Trips could not be loaded.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toHaveCount(0);
  await page.unroute('**/api/v1/cases');
  await page.getByRole('button', { name: 'Retry trips' }).click();
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Noy · tourism reviewer' });
  await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toBeVisible();
  await page.route('**/api/v1/reviews/page?**', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Synthetic review refresh failed' } }),
    }),
  );
  await page.evaluate(() => {
    location.hash = 'reviews';
  });
  await expect(page.getByText('Assigned reviews could not be loaded.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toHaveCount(0);
  await page.unroute('**/api/v1/reviews/page?**');
  await page.getByRole('button', { name: 'Retry assigned reviews' }).click();
  await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toBeVisible();
});

test('failed officer and insurer queues offer scoped retry', async ({ page }) => {
  const fail = async (route: import('@playwright/test').Route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Temporary synthetic outage' } }),
    });
  await page.goto('/');
  await page.route('**/api/v1/reviews/page?**', fail);
  await page.getByLabel('Demonstration account').selectOption({ label: 'Noy · tourism reviewer' });
  await expect(page.getByText('Assigned reviews could not be loaded.')).toBeVisible();
  await expect(page.getByText('Loading assigned queue…')).toHaveCount(0);
  await page.unroute('**/api/v1/reviews/page?**', fail);
  await page.getByRole('button', { name: 'Retry assigned reviews' }).click();
  await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toBeVisible();

  await page.route('**/api/v1/insurer/tasks', fail);
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Insurer A · demo portal' });
  await expect(page.getByText('Insurer queue could not be loaded.')).toBeVisible();
  await expect(page.getByText('Loading insurer queue…')).toHaveCount(0);
  await page.unroute('**/api/v1/insurer/tasks', fail);
  await page.getByRole('button', { name: 'Retry insurer queue' }).click();
  await expect(page.getByRole('heading', { name: 'Insurer pre-review queue' })).toBeVisible();
});

test('workspace choice and partial Lao language stay explicit, with sign-out on both layouts', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle Lao navigation preview' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(
    page.getByRole('heading', { name: 'ການເດີນທາງຂອງທ່ານ, ເບິ່ງແຍງໄດ້' }),
  ).toHaveAttribute('lang', 'lo');
  await page.getByRole('button', { name: 'Toggle Lao navigation preview' }).click();
  const selected = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me') &&
      response.request().headers()['x-tenant-id'] === '00000000-0000-4000-8000-000000000102',
  );
  await page
    .getByLabel('Workspace', { exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  expect((await (await selected).json()).role).toBe('preparer');
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue(
    '00000000-0000-4000-8000-000000000102',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  // The tab still has its workspace after the browser session cookie expires or disappears.
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
});

test('switching tenant never renders the previous paged application list', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'individual',
      destination: 'Synthetic tenant isolation trip',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers: [],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const reference = (await created.json()).reference;
  await page.getByRole('link', { name: 'Insure Application' }).click();
  await expect(page.locator('#main-content')).toContainText(reference);
  await page
    .getByLabel('Workspace', { exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  await expect(page.getByRole('link', { name: 'Tele Tour Contract' })).toBeVisible();
  await page.evaluate((oldReference) => {
    document.body.dataset.tenantFlash = 'false';
    new MutationObserver(() => {
      if (document.querySelector('#main-content')?.textContent?.includes(oldReference))
        document.body.dataset.tenantFlash = 'true';
    }).observe(document.querySelector('#main-content')!, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, reference);
  await page.getByRole('link', { name: 'Insure Application' }).click();
  await expect(page.getByText(/matching applications · showing/)).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-tenant-flash', 'false');
  await expect(page.locator('#main-content')).not.toContainText(reference);
});

test('switching to an unprovisioned account clears the prior case view', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'group',
      destination: 'Account switch isolation trip',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers: [],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const trip = await created.json();
  await page.goto(`/#trip/${trip.id}`);
  await expect(page.locator('#main-content')).toContainText(trip.reference);
  const switched = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/auth/dev') && response.request().method() === 'POST',
  );
  await page.getByLabel('Switch demonstration account').selectOption({
    label: 'Synthetic no-access account',
  });
  expect((await switched).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(trip.reference);
  expect((await page.request.get(`/api/v1/cases/${trip.id}`)).status()).toBe(403);
  expect((await page.request.get('/api/v1/admin/session')).status()).toBe(403);
});

test('switching tenant aborts an in-flight application page without showing old data', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const created = await page.request.post('/api/v1/cases', {
    headers: { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf },
    data: {
      kind: 'individual',
      destination: 'In-flight tenant boundary',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      travellers: [],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const reference = (await created.json()).reference;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/cases/page?**', async (route) => {
    if (route.request().headers()['x-tenant-id'] === me.tenantId) await gate;
    try {
      await route.continue();
    } catch {
      // The expected tenant switch can abort the old request before release.
    }
  });
  const requested = page.waitForRequest(
    (request) =>
      request.url().includes('/api/v1/cases/page?') &&
      request.headers()['x-tenant-id'] === me.tenantId,
  );
  await page.getByRole('link', { name: 'Insure Application' }).click();
  await requested;
  await page.evaluate((oldReference) => {
    document.body.dataset.tenantFlash = 'false';
    new MutationObserver(() => {
      if (document.querySelector('#main-content')?.textContent?.includes(oldReference))
        document.body.dataset.tenantFlash = 'true';
    }).observe(document.querySelector('#main-content')!, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, reference);
  await page
    .getByLabel('Workspace', { exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  release();
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-tenant-flash', 'false');
  await expect(page.locator('#main-content')).not.toContainText(reference);
});

test('group navigation remains keyboard reachable at a 320px reflow width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
  const navBounds = await nav.boundingBox();
  expect(navBounds).not.toBeNull();
  for (const [index, name] of [
    /Overview/,
    /Insure Application/,
    /Tele Tour Contract/,
    /Refund/,
    /Claim/,
    /SOS/,
    /Hospital Directory/,
    /Settings/,
  ].entries()) {
    const link = nav.getByRole('link', { name });
    if (index === 0) await link.focus();
    else await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const bounds = await link.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(navBounds!.x + 6);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(navBounds!.x + navBounds!.width - 6);
    expect(bounds!.y).toBeGreaterThanOrEqual(navBounds!.y + 6);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(navBounds!.y + navBounds!.height - 6);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await nav.getByRole('link', { name: /Insure Application/ }).click();
  await expect(page.getByRole('heading', { name: 'Insure Application' })).toBeVisible();
  await nav.getByRole('link', { name: /Tele Tour Contract/ }).click();
  await expect(page.getByRole('heading', { name: 'Tele Tour Contract' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('insurance and TeleTour form controls reflow with user text spacing at 320px', async ({
  page,
}) => {
  const spacingApplied = () =>
    page
      .locator('p')
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);
        const size = Number.parseFloat(style.fontSize);
        return (
          Number.parseFloat(style.lineHeight) >= size * 1.5 - 0.1 &&
          Number.parseFloat(style.marginBottom) >= size * 2 - 0.1 &&
          Number.parseFloat(style.letterSpacing) >= size * 0.12 - 0.1 &&
          Number.parseFloat(style.wordSpacing) >= size * 0.16 - 0.1
        );
      });
  const withinViewport = async (control: Locator) => {
    const bounds = await control.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  };
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.addStyleTag({
    content:
      '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
  });
  await page.goto('/#new');
  await expect(page.getByRole('heading', { name: 'Create a group trip' })).toBeVisible();
  expect(await spacingApplied()).toBe(true);
  await page.getByLabel('Destination', { exact: true }).fill('Synthetic narrow trip');
  await page.getByLabel('Planned entry checkpoint detail').fill('Synthetic checkpoint');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await withinViewport(page.getByRole('button', { name: 'Continue to traveller list' }));
  await page.getByRole('button', { name: 'Continue to traveller list' }).click();
  await expect(page.getByRole('button', { name: 'Add traveller' })).toBeVisible();
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await page.getByLabel('Full name', { exact: true }).fill('Synthetic Narrow Traveller');
  await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await page.getByLabel('Travel document number').fill('TEST-NARROW');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await withinViewport(page.getByLabel('Travel document number'));
  await withinViewport(page.getByRole('button', { name: 'Save draft' }));
  const caseId = page.url().split('#case/')[1].split('?')[0];
  await page.goto('/#tour/' + caseId);
  await expect(page.getByRole('heading', { name: 'Plan and evidence' })).toBeVisible();
  expect(await spacingApplied()).toBe(true);
  await expect(page.getByLabel('Entry · Border of Access')).toBeVisible();
  await expect(page.getByLabel('Exit · Border of Access')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await withinViewport(page.getByLabel('Entry · Border of Access'));
  await withinViewport(page.getByLabel('Exit · Border of Access'));
  const borders = await (await page.request.get('/reference/border-access.json')).json();
  await page.getByLabel('Entry · Border of Access').selectOption(String(borders.checkpoints[0].id));
  await page.getByLabel('Exit · Border of Access').selectOption(String(borders.checkpoints[1].id));
  await expect(page.getByLabel('Entry · Border of Access')).toHaveValue(
    String(borders.checkpoints[0].id),
  );
  await expect(page.getByLabel('Exit · Border of Access')).toHaveValue(
    String(borders.checkpoints[1].id),
  );
});

test('assigned officer returns a snapshot without exposing raw identity fields', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json(),
    headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Officer browser journey ' + Date.now(),
      entryPoint: 'Wattay airport',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: [
        {
          name: 'Synthetic Group Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-PRIVATE-BROWSER',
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
  expect(created.ok()).toBe(true);
  const c = await created.json();
  await page.goto('/#case/' + c.id);
  await page.getByText('Import traveller list (CSV/XLSX)').click();
  await page
    .getByLabel('CSV or XLSX file')
    .setInputFiles('tests/fixtures/synthetic-oversized.xlsx');
  await expect(page.getByRole('alert')).toHaveText(
    'Manifest preview: XLSX archive exceeds local expansion limits.',
  );
  await page.getByLabel('CSV or XLSX file').setInputFiles('tests/fixtures/synthetic-sparse.xlsx');
  await expect(page.getByRole('alert')).toHaveText(
    'Manifest preview: XLSX row or column exceeds local limits.',
  );
  await page
    .getByLabel('CSV or XLSX file')
    .setInputFiles('tests/fixtures/synthetic-custom-path.xlsx');
  await expect(page.getByRole('alert')).toHaveText(
    'Manifest preview: XLSX row or column exceeds local limits.',
  );
  await page
    .getByLabel('CSV or XLSX file')
    .setInputFiles('tests/fixtures/synthetic-prefixed-row.xlsx');
  await expect(page.getByRole('alert')).toHaveText(
    'Manifest preview: XLSX row or column exceeds local limits.',
  );
  for (const fixture of [
    'synthetic-bin-target.xlsx',
    'synthetic-duplicate.xlsx',
    'synthetic-directory-target.xlsx',
  ]) {
    await page.getByLabel('CSV or XLSX file').setInputFiles(`tests/fixtures/${fixture}`);
    await expect(page.getByRole('alert')).toHaveText(
      'Manifest preview: XLSX contains a duplicate or unsupported archive entry.',
    );
  }
  await page
    .getByLabel('CSV or XLSX file')
    .setInputFiles('tests/fixtures/synthetic-manifest-gap.xlsx');
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('1 valid rows · 1 errors')).toBeVisible();
  await expect(page.getByText(/^row 4\.nationality:/)).toBeVisible();
  await expect(page.getByLabel('Select source row 2')).toBeVisible();
  await expect(page.getByText(/^row 3\./)).toHaveCount(0);
  await page.getByLabel('CSV or XLSX file').setInputFiles('tests/fixtures/synthetic-manifest.xlsx');
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await expect(page.getByText('1 valid rows · 0 errors')).toBeVisible();
  await page.getByRole('button', { name: 'Replace draft manifest with these rows' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: 2, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok()).toBe(true);
  const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
    headers,
    data: { productId: 'gold-demo', insurerId: 'demo-a' },
  });
  expect(quoted.ok()).toBe(true);
  const quote = (await quoted.json()).quotes[0];
  expect(
    (
      await page.request.post(`/api/v1/quotes/${quote.id}/accept`, {
        headers,
        data: { termsVersion: quote.termsVersion, accepted: true },
      })
    ).ok(),
  ).toBe(true);
  const paymentResponse = await page.request.post(`/api/v1/quotes/${quote.id}/payment`, {
    headers,
    data: { idempotencyKey: crypto.randomUUID(), method: 'lao_qr' },
  });
  expect(paymentResponse.ok()).toBe(true);
  const payment = await paymentResponse.json();
  expect(
    (
      await page.request.post(`/api/v1/payments/${payment.id}/simulate`, {
        headers,
        data: { outcome: 'success' },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Run demonstration bind' })).toHaveCount(0);
  expect(
    (
      await page.request.post(`/api/v1/cases/${c.id}/simulate-bind`, {
        headers,
        data: { quoteId: quote.id, idempotencyKey: crypto.randomUUID(), outcome: 'confirm' },
      })
    ).status(),
  ).toBe(409);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'TeleTour Contract' })).toBeVisible();
  await expect(page.locator('#verification img')).toHaveCount(0);
  await page.goto('/#tour/' + c.id);
  const tour = page.locator('#teletour');
  await expect(tour.getByLabel('Entry checkpoint · frozen with insurance')).toHaveValue(
    'Wattay airport',
  );
  await tour.getByLabel('Exit checkpoint detail').fill('Friendship Bridge');
  await tour.getByRole('button', { name: 'Generate days' }).click();
  await tour.getByLabel('Route').fill('Vientiane to Luang Prabang');
  await tour.getByLabel('Meals').fill('Lunch');
  await tour.getByLabel('Accommodation').fill('Guesthouse');
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  await tour.getByRole('button', { name: 'Confirm and submit version' }).click();
  await expect(tour.getByText('TeleTour version 1')).toBeVisible();
  await expect(page.locator('#verification img')).toBeVisible();
  await page.goto('/#case/' + c.id);
  await expect(page.locator('#verification img')).toBeVisible();
  await page.locator('#verification a').first().click();
  await expect(page.getByRole('heading', { name: 'Insurance status' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'TeleTour status' })).toBeVisible();
  await expect(page.getByText('No real coverage or permit')).toBeVisible();
  await page.goto('/#case/' + c.id);
  const base = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
  const roster = base.payload.travellers.map(
    ({ membershipId: _membershipId, ...traveller }: { membershipId: string }) => traveller,
  );
  for (let i = 0; i < 20; i++) {
    const added = await page.request.post('/api/v1/cases', {
      headers,
      data: { ...base.payload, destination: `Paged officer case ${i}`, travellers: roster },
    });
    expect(added.ok(), await added.text()).toBe(true);
    const next = await added.json();
    const tourVersion = await page.request.post(`/api/v1/cases/${next.id}/teletour`, {
      headers,
      data: {
        expectedVersion: 0,
        idempotencyKey: crypto.randomUUID(),
        attested: true,
        payload: {
          ...next.payload,
          entryPoint: 'Wattay airport',
          exitPoint: 'Friendship Bridge',
          vehicleLicence: undefined,
          vehicles: [
            {
              ...next.payload.vehicleLicence,
              travellerIds: next.payload.travellers.map(
                (row: { membershipId: string }) => row.membershipId,
              ),
            },
          ],
        },
      },
    });
    expect(tourVersion.ok(), await tourVersion.text()).toBe(true);
  }
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Noy · tourism reviewer' });
  await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toBeVisible();
  await page.getByLabel('Case reference').fill(c.reference.toLowerCase());
  await page.getByRole('button', { name: 'Find assigned case' }).click();
  await expect(page.getByRole('button').filter({ hasText: c.reference })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clear reference' }).click();
  await page.getByLabel('Case reference').fill(c.reference.toLowerCase());
  await page.getByLabel('Review status').selectOption('pending');
  await expect(page.getByLabel('Review status')).toHaveValue('pending');
  await expect(page.getByLabel('Case reference')).toHaveValue(c.reference);
  await expect(page.getByRole('button').filter({ hasText: c.reference })).toBeVisible();
  await page.getByRole('button', { name: 'Clear reference' }).click();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled();
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button').filter({ hasText: c.reference }).click();
  await expect(page.getByText('Synthetic Group Traveller', { exact: true })).toBeVisible();
  await expect(page.getByText('Planned entry Border of Access: Wattay airport')).toBeVisible();
  await expect(page.getByText('Planned exit Border of Access: Friendship Bridge')).toBeVisible();
  await expect(page.getByText('TEST-XLSX')).toHaveCount(0);
  const officerAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    officerAudit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  await page.getByLabel('Outcome', { exact: true }).selectOption('RETURNED');
  await page
    .getByLabel('Reason', { exact: true })
    .fill('Synthetic correction request: confirm the itinerary.');
  await page.getByRole('button', { name: 'Record immutable decision' }).click();
  await expect(
    page.getByText('Decision recorded. Find this version under Decided this stage.'),
  ).toBeVisible();
  await page.getByLabel('Review status').selectOption('decided');
  await expect(page.getByRole('button').filter({ hasText: c.reference })).toBeVisible();
  await page
    .getByLabel('Switch demonstration account')
    .selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.goto('/#case/' + c.id);
  await expect(page.getByRole('heading', { name: /Officer browser journey/ })).toBeVisible();
  await expect(
    page.getByText(
      /Insurance issuance is blocked; payment cancellation or refund needs a separate assessment/,
    ),
  ).toBeVisible();
  await page.goto('/#tour/' + c.id);
  await expect(page.getByText(/This paid or bound group needs reconciliation/)).toBeVisible();
  await expect(page.locator('#teletour')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    audit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('officer.png'), fullPage: true });
});
