import { test, expect, request, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../../server/config.js';
import { checkpointLabel } from '../../shared/checkpointNames.js';

// The destination is chosen as a province and district; there is no free-text destination field.
async function chooseDestination(picker: Locator, provinceIndex = 0) {
  const places = await (await picker.page().request.get('/reference/lao-places.json')).json();
  const province = places.provinces[provinceIndex];
  const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
  await picker.getByLabel('Province').selectOption(String(province.pid));
  await picker.getByLabel('District').selectOption(String(district.did));
  return { province, district };
}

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
  await page.getByLabel('Nationality', { exact: true }).selectOption('LA');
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
  await chooseDestination(page.locator('.new-form .place-picker'));
  await expect(page.getByLabel('Planned entry · Border of Access')).toBeVisible();
  const borders = await (await page.request.get('/reference/border-access.json')).json();
  await page
    .getByLabel('Planned entry · Border of Access')
    .selectOption(String(borders.checkpoints[0].id));
  // M7: a new trip covers the Settings default length (5 days); moving the start keeps it.
  const startField = page.getByLabel('Planned entry date / requested cover start'),
    endField = page.getByLabel('Planned exit date / requested cover end');
  const plusDays = (day: string, n: number) =>
    new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
  const firstStart = await startField.inputValue();
  await expect(endField).toHaveValue(plusDays(firstStart, 4));
  await startField.fill(plusDays(firstStart, 10));
  await expect(endField).toHaveValue(plusDays(firstStart, 14));
  // This journey prices a one-day trip.
  await startField.fill(firstStart);
  await endField.fill(firstStart);
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  // One person: a short form with gender and no manifest tools (UX retest M6).
  await expect(page.locator('fieldset.traveller-form')).toHaveCount(1);
  await expect(page.getByText('Import a CSV or XLSX manifest')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /Gold/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Platinum/ })).toBeDisabled();
  // No insurer is pre-selected; the operator's own choice here carries into step 3 (UX test
  // finding 5) instead of being asked again.
  await expect(page.getByRole('radio', { name: /Placeholder insurer/, checked: true })).toHaveCount(
    0,
  );
  await page.getByRole('radio', { name: 'Placeholder insurer C' }).check();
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
  await page.getByRole('button', { name: 'Submit application' }).click();
  // Step 2 folds to its summary once submitted; step 3 opens.
  await expect(page.getByText('Submitted version 1 · 1 traveller')).toBeVisible();
  await expect(page.getByRole('button', { name: /Step 3 · Review & payment/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  // Step 2's insurer is still chosen; the operator can change it without starting over.
  await expect(page.locator('.summary-grid')).toContainText('Placeholder insurer C');
  await expect(page.getByText('Choose an insurer to get a quote.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Change insurer or package' }).click();
  await expect(
    page.getByText(
      `Planned entry: ${checkpointLabel(borders.checkpoints[0].id, borders.checkpoints[0].name_en)}`,
    ),
  ).toBeVisible();
  await page.getByRole('radio', { name: 'Placeholder insurer B' }).check();
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  const caseId = page.url().split('#case/')[1];
  const expiredQuote = (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).quotes[0];
  await page.clock.setFixedTime(new Date(Date.parse(expiredQuote.expiresAt) + 1000));
  await page.reload();
  await expect(page.getByText('This quote has expired.')).toBeVisible();
  // Cover is chosen once: a fresh quote shows the earlier choice with Change, not the chooser again.
  await expect(page.getByRole('radio', { name: 'Placeholder insurer B' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change insurer or package' })).toBeVisible();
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
  // Finding 6: a marked sample QR with the amount to scan and the time left.
  const sample = page.locator('.demo-laoqr');
  await expect(
    sample.getByRole('img', { name: 'Demonstration LaoQR code. It cannot be paid.' }),
  ).toBeVisible();
  await expect(sample.locator('.demo-laoqr-amount')).toHaveText(/\d/);
  await expect(sample.getByRole('timer')).toHaveText(/^\d+:\d{2}$/);
  await expect(sample).toContainText('Demonstration QR · not payable');
  expect(
    (
      await new AxeBuilder({ page })
        .include('.demo-laoqr')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  // One status everywhere: after payment the header no longer says "Ready for a quote".
  await expect(
    page.locator('.page-heading').getByText('Paid · awaiting insurer', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Run demonstration bind' }).click();
  await expect(
    page.locator('.page-heading').getByText('Demo complete', { exact: true }),
  ).toBeVisible();
  const statusBoard = page.getByRole('region', { name: 'Where each part stands' });
  await expect(statusBoard.getByText('Insurer confirmed (demo)', { exact: true })).toBeVisible();
  await expect(statusBoard.getByText('Payment simulated', { exact: true })).toBeVisible();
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
  // The rate card highlights the 4–7 day band for both packages.
  await expect(
    page.locator('.rate-card tr.is-current', { hasText: /4–7.*Your trip/ }),
  ).toContainText(/LAK\s?212,500/);
  await chooseDestination(page.locator('.new-form .place-picker'));
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  // Manifest tools appear once a second person is listed (UX retest M6).
  await page.getByRole('button', { name: 'Add traveller' }).click();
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

test('purchaser explicitly selects valid rows from an errorful manifest before saving', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await chooseDestination(page.locator('.new-form .place-picker'));
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  await expect(page).toHaveURL(/#case\/[0-9a-f-]+$/);
  const caseId = new URL(page.url()).hash.slice('#case/'.length);
  await page.getByRole('button', { name: 'Add traveller' }).click();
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
  await expect(page.getByText('2 travellers', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Full name 1')).toHaveValue('Synthetic Twin');
  await expect(page.getByLabel('Full name 2')).toHaveValue('Synthetic Twin');
  await expect(page.getByLabel('Travel document number 1')).toHaveValue('TEST-CHOICE-A');
  await expect(page.getByLabel('Travel document number 2')).toHaveValue('TEST-CHOICE-D');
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
  await chooseDestination(page.locator('.new-form .place-picker'));
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  // Manifest tools appear once a second person is listed (UX retest M6).
  await page.getByRole('button', { name: 'Add traveller' }).click();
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
      startDate: '2027-06-01',
      endDate: '2027-06-02',
      travellers,
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  await page.goto('/#case/' + c.id);
  // One shared roster editor (M1): 20 rows a page, each labelled by its number.
  const rosterRows = page.locator('.roster-table tbody tr:not(.roster-reason-row)');
  await expect(rosterRows).toHaveCount(20);
  await expect(page.getByText('Travellers 1–20 of 21')).toBeVisible();
  await page.getByRole('button', { name: 'Next travellers' }).click();
  await expect(rosterRows).toHaveCount(1);
  await expect(page.getByText('Travellers 21–21 of 21')).toBeVisible();
  await page.getByLabel('Full name 21').fill('');
  // M2: the row says what it needs before anything is saved.
  await expect(page.getByText('Full name: Enter a full name (2–160 characters).')).toBeVisible();
  await page.getByRole('button', { name: 'Previous travellers' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Travellers 21–21 of 21')).toBeVisible();
  await expect(page.getByText(/Traveller 21 · Full name:/)).toBeVisible();
  const invalidName = page.getByLabel('Full name 21');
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
        startDate: '2027-06-01',
        endDate: '2027-06-01',
        travellers: [],
        itinerary: [],
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    if (index === 0) olderReference = (await response.json()).reference;
  }
  await page.getByRole('link', { name: 'TeleTour contract', exact: true }).click();
  await expect(page.getByText(/matching group trips · showing 1–20/)).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText(/matching group trips · showing 21–/)).toBeVisible();
  await page.getByPlaceholder('Search case reference').fill(olderReference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('1 matching group trips · showing 1–1')).toBeVisible();
  await expect(page.getByText(olderReference)).toBeVisible();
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
      travellers: Array.from({ length: 21 }, (_, i) => ({
        name: `Synthetic Traveller ${i + 1}`,
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-PAGED-${i + 1}`,
      })),
      itinerary: [
        {
          date: '2027-06-01',
          route: 'Route',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
      vehicleLicence: { number: 'TEST-CAR-A', expiresOn: '2028-01-01', capacity: 21 },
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
  await secondVehicle.getByLabel('Valid until').fill('2028-01-01');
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
  await secondVehicle.getByLabel('Valid until').fill('2028-01-01');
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
      travellers: Array.from({ length: 1000 }, (_, index) => ({
        name: `Synthetic Traveller ${index + 1}`,
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-QR-${index + 1}`,
      })),
      itinerary: [
        {
          date: '2027-06-01',
          route: 'Route',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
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
  await firstVehicle.getByLabel('Valid until').fill('2028-01-01');
  await firstVehicle.getByLabel('Passenger capacity').fill('500');
  await secondVehicle.getByLabel('Licence reference').fill('TEST-CAR-2');
  await secondVehicle.getByLabel('Valid until').fill('2028-01-01');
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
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
          date: '2027-06-01',
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2028-01-01', capacity: 10 },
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
  await secondVehicle.getByLabel('Valid until').fill('2028-01-01');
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
  await stayLocation.getByLabel('Province').selectOption(String(province.pid));
  await stayLocation.getByLabel('District').selectOption(String(district.did));
  await stayLocation.getByLabel('Village').selectOption(String(village.vid));
  await stayLocation.getByLabel('Province').selectOption(String(placeCatalog.provinces[1].pid));
  await expect(stayLocation.getByLabel('District')).toHaveValue('');
  await expect(stayLocation.getByLabel('Village')).toBeDisabled();
  await stayLocation.getByLabel('Province').selectOption(String(province.pid));
  await stayLocation.getByLabel('District').selectOption(String(district.did));
  await stayLocation.getByLabel('Village').selectOption(String(village.vid));
  // Villages show their official romanised name (ADR-076); most have no catalog English name.
  const villageNames = await (await page.request.get('/reference/lao-village-names.json')).json();
  await expect(stayLocation.getByLabel('Village').locator('option:checked')).toHaveText(
    villageNames.villages[village.vid].official,
  );
  await tour.getByRole('button', { name: 'Review TeleTour version' }).click();
  await expect(
    tour.getByText('TEST-CAR-B · valid until 2028-01-01 · 1 seats · 1 assigned'),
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
  // Trip details live in step 1, folded once set; open it to edit.
  await page.getByRole('button', { name: /Step 1 · Trip details/ }).click();
  await expect(page.getByLabel('Planned entry · Border of Access')).toHaveValue('');
  await page.getByLabel('Full name 1').fill('Corrected Group Traveller');
  await page.getByRole('button', { name: 'Remove traveller 2' }).click();
  await page.getByLabel('Planned entry · Border of Access').selectOption('');
  await page.getByLabel('Planned entry checkpoint detail').fill('Revised manual entry');
  const destinationPlace = page.locator('.trip-step-form .place-picker').first();
  await destinationPlace.getByLabel('Province').selectOption(String(province.pid));
  await destinationPlace.getByLabel('District').selectOption(String(district.did));
  await expect(destinationPlace.getByLabel('Village')).toHaveCount(0);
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
  expect(amended.tour.payload.destinationPlace.district.id).toBe(String(district.did));
  expect(amended.tour.payload.destinationPlace.village).toBeUndefined();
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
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
          date: '2027-06-01',
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2028-01-01', capacity: 10 },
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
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

test('workspace choice and partial Lao language stay explicit, with sign-out on both layouts', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await expect(page).toHaveURL(/\/app#overview$/);
  const languageToggle = page.getByRole('button', { name: /Switch language/ });
  await expect
    .soft(languageToggle)
    .toHaveAccessibleName(/\u0e9e\u0eb2\u0eaa\u0eb2\u0ea5\u0eb2\u0ea7/);
  expect
    .soft(
      (await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze())
        .violations,
    )
    .toEqual([]);
  await languageToggle.click();
  await expect.soft(languageToggle).toHaveAccessibleName(/English/);
  expect
    .soft(
      (await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze())
        .violations,
    )
    .toEqual([]);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'ການເດີນທາງຂອງທ່ານ, ເບິ່ງແຍງໄດ້' })).toHaveAttribute(
    'lang',
    'lo',
  );
  await languageToggle.click();
  const selected = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me') &&
      response.request().headers()['x-tenant-id'] === '00000000-0000-4000-8000-000000000102',
  );
  await page
    .getByLabel('Workspace', { exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  expect((await (await selected).json()).role).toBe('preparer');
  await expect(page).toHaveURL(/\/agency#overview$/);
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
  await expect.poll(() => new URL(page.url()).pathname).toBe('/');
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
      startDate: '2027-06-01',
      endDate: '2027-06-02',
      travellers: [],
      itinerary: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const reference = (await created.json()).reference;
  await page.getByRole('link', { name: 'Insurance application' }).click();
  await expect(page.locator('#main-content')).toContainText(reference);
  await page
    .getByLabel('Workspace', { exact: true })
    .selectOption('00000000-0000-4000-8000-000000000102');
  await expect(page.getByRole('link', { name: 'TeleTour contract' })).toBeVisible();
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
  await page.getByRole('link', { name: 'Insurance application' }).click();
  await expect(page.getByText(/matching applications · showing/)).toBeVisible();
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
    /Insurance application/,
    /TeleTour contract/,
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
  await nav.getByRole('link', { name: /Insurance application/ }).click();
  await expect(page.getByRole('heading', { name: 'Insurance application' })).toBeVisible();
  await nav.getByRole('link', { name: /TeleTour contract/ }).click();
  await expect(page.getByRole('heading', { name: 'TeleTour contract' })).toBeVisible();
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
  // The operator's portal path keeps this a same-document hash change, so the style stays.
  await page.goto('/agency#new');
  await expect(page.getByRole('heading', { name: 'Create a group trip' })).toBeVisible();
  expect(await spacingApplied()).toBe(true);
  // One trip form: the group entry asks the destination and border like every other entry.
  await expect(page.getByLabel('Planned entry · Border of Access')).toBeVisible();
  await chooseDestination(page.locator('.new-form .place-picker'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await withinViewport(page.getByRole('button', { name: 'Continue to cover & travellers' }));
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  await expect(page.getByRole('button', { name: 'Add traveller' })).toBeVisible();
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await page.getByLabel('Full name 1').fill('Synthetic Narrow Traveller');
  await page.getByLabel('Date of birth 1').fill('1990-01-01');
  await page.getByLabel('Travel document number 1').fill('TEST-NARROW');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await withinViewport(page.getByLabel('Travel document number 1'));
  await withinViewport(page.getByRole('button', { name: 'Save draft' }));
  const caseId = page.url().split('#case/')[1];
  await page.goto('/agency#tour/' + caseId);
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
      startDate: '2027-06-01',
      endDate: '2027-06-01',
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
          date: '2027-06-01',
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2028-01-01', capacity: 10 },
    },
  });
  expect(created.ok()).toBe(true);
  const c = await created.json();
  await page.goto('/#case/' + c.id);
  await page.getByText('Import a CSV or XLSX manifest').click();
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
  await tour.getByLabel('Entry checkpoint detail').fill('Wattay airport');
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
  // Finding 11: the tourism reviewer sees the licence number to look up; IDs are folded.
  await expect(page.locator('.licence-status code', { hasText: 'TEST-COMPANY' })).toBeVisible();
  const ids = page.locator('details.review-ids');
  await expect(ids.locator('code')).toBeHidden();
  await ids.getByText('Reference IDs').click();
  await expect(ids.locator('code')).toHaveText(/^[0-9a-f]{64}$/);
  const officerAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    officerAudit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  for (const name of [/^Approve demonstration/, /^Request correction/, /^Reject submission/])
    await expect(page.getByRole('radio', { name })).not.toBeChecked();
  await page
    .getByLabel('Reason', { exact: true })
    .fill('Synthetic correction request: confirm the itinerary.');
  await page.getByRole('button', { name: 'Review decision' }).click();
  await expect(page.getByRole('heading', { name: 'Check before recording' })).toHaveCount(0);
  await page.getByRole('radio', { name: /^Request correction/ }).check();
  await page.getByRole('button', { name: 'Review decision' }).click();
  await expect(page.getByRole('heading', { name: 'Check before recording' })).toBeFocused();
  await expect(page.locator('.decision-confirm dd').first()).toHaveText('Request correction');
  await page.getByRole('button', { name: 'Change decision' }).click();
  await expect(page.getByRole('radio', { name: /^Request correction/ })).toBeChecked();
  await page.getByRole('button', { name: 'Review decision' }).click();
  await page.getByRole('button', { name: /^Record decision for version/ }).click();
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

test('a declined payment keeps step 3 open for a retry in place, and the list shows the insurance stage', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json(),
    headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Failed payment journey ' + Date.now(),
      startDate: day,
      endDate: day,
      travellers: [
        {
          name: 'Synthetic Failed Payment Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-FAILED-PAYMENT',
        },
      ],
      itinerary: [],
    },
  });
  expect(created.ok()).toBe(true);
  const c = await created.json();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok()).toBe(true);
  const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
    headers,
    data: { productId: 'gold-demo', insurerId: 'demo-c' },
  });
  expect(quoted.ok()).toBe(true);
  const quote = (await quoted.json()).quotes[0];
  const accepted = await page.request.post(`/api/v1/quotes/${quote.id}/accept`, {
    headers,
    data: { termsVersion: quote.termsVersion, accepted: true },
  });
  expect(accepted.ok()).toBe(true);
  const paid = await page.request.post(`/api/v1/quotes/${quote.id}/payment`, {
    headers,
    data: { idempotencyKey: crypto.randomUUID(), method: 'lao_qr' },
  });
  expect(paid.ok()).toBe(true);
  const failed = await page.request.post(`/api/v1/payments/${(await paid.json()).id}/simulate`, {
    headers,
    data: { outcome: 'failure' },
  });
  expect(failed.ok()).toBe(true);
  await page.goto('/#case/' + c.id);
  // The header and status board show the derived stage, not "Ready for a quote".
  await expect(
    page.locator('.page-heading').getByText('Quote accepted', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Step 3 · Review & payment/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(page.getByRole('button', { name: /Step 4 · ePolicy/ })).toBeDisabled();
  // The decline is recorded on an attempt (audit F2), so the payment stays open and is
  // retried in place; no revision is needed.
  await expect(page.getByTestId('payment-declined')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again with a revision' })).toHaveCount(0);
});

test('G3 (ADR-104): a declined card is retried in place with LaoQR, no revision', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json(),
    headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Declined card journey ' + Date.now(),
      startDate: day,
      endDate: day,
      travellers: [
        {
          name: 'Synthetic Declined Card Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-DECLINED-CARD',
        },
      ],
      itinerary: [],
    },
  });
  expect(created.ok()).toBe(true);
  const c = await created.json();
  const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
    headers,
    data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
  });
  expect(submitted.ok()).toBe(true);
  const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
    headers,
    data: { productId: 'gold-demo', insurerId: 'demo-c' },
  });
  expect(quoted.ok()).toBe(true);
  const quote = (await quoted.json()).quotes[0];
  const accepted = await page.request.post(`/api/v1/quotes/${quote.id}/accept`, {
    headers,
    data: { termsVersion: quote.termsVersion, accepted: true },
  });
  expect(accepted.ok()).toBe(true);
  const intent = await page.request.post(`/api/v1/quotes/${quote.id}/payment`, {
    headers,
    data: { idempotencyKey: crypto.randomUUID(), method: 'card' },
  });
  expect(intent.ok()).toBe(true);
  await page.goto('/#case/' + c.id);
  await page.getByRole('button', { name: 'Simulate failure' }).click();
  await expect(page.getByTestId('payment-declined')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again with a revision' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Lao QR' }).click();
  await expect(page.getByText('Method: LAO QR')).toBeVisible();
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByText('Payment simulated').first()).toBeVisible();
});

test('G5: step 3 warns when a traveller already has paid cover on overlapping dates', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json(),
    headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const traveller = {
    name: 'Synthetic Double Cover Traveller',
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: 'TEST-DOUBLE-' + Date.now(),
  };
  const quoted = async () => {
    const created = await page.request.post('/api/v1/cases', {
      headers,
      data: {
        kind: 'group',
        destination: 'Double cover journey ' + Date.now(),
        startDate: day,
        endDate: day,
        travellers: [traveller],
        itinerary: [],
      },
    });
    expect(created.ok()).toBe(true);
    const c = await created.json();
    const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
      headers,
      data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
    });
    expect(submitted.ok()).toBe(true);
    const q = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
      headers,
      data: { productId: 'gold-demo', insurerId: 'demo-c' },
    });
    expect(q.ok()).toBe(true);
    const quote = (await q.json()).quotes[0];
    const accepted = await page.request.post(`/api/v1/quotes/${quote.id}/accept`, {
      headers,
      data: { termsVersion: quote.termsVersion, accepted: true },
    });
    expect(accepted.ok()).toBe(true);
    return { c, quote };
  };
  const first = await quoted();
  const intent = await page.request.post(`/api/v1/quotes/${first.quote.id}/payment`, {
    headers,
    data: { idempotencyKey: crypto.randomUUID(), method: 'card' },
  });
  expect(intent.ok()).toBe(true);
  const paid = await page.request.post(`/api/v1/payments/${(await intent.json()).id}/simulate`, {
    headers,
    data: { outcome: 'success' },
  });
  expect(paid.ok()).toBe(true);
  const second = await quoted();
  await page.goto('/#case/' + second.c.id);
  const notice = page.getByTestId('double-cover');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(traveller.name);
  await expect(notice.getByRole('link', { name: first.c.reference })).toBeVisible();
  // Advice only: the traveller can still pay.
  await expect(page.getByRole('button', { name: 'Create demonstration payment' })).toBeEnabled();
});

test('a planned-portal officer sees their area and no case data, then signs out', async ({
  page,
}) => {
  const caseRequests: string[] = [];
  page.on('request', (r) => {
    if (/\/api\/v1\/(cases|reviews|insurer)/.test(r.url())) caseRequests.push(r.url());
  });
  await page.goto('/');
  await page
    .getByLabel('Demonstration account')
    .selectOption({ label: 'Bounmy · province officer' });
  await expect(page.getByRole('heading', { name: 'This workspace is not open yet' })).toBeVisible();
  await expect(page).toHaveURL(/\/gov#overview$/);
  await expect(page.getByText('Province: Louangphabang (Luang Prabang)')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(caseRequests).toEqual([]);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/');
});

test('notification bell shows unread updates, marks them read and stays accessible at 320px', async ({
  page,
}) => {
  // The bell ships dark (ADR-021/022): enable it for the second traveller's tenant only.
  const config = loadConfig();
  const database = new URL(config.databaseUrl);
  if (
    database.hostname !== '127.0.0.1' ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(database.pathname)
  )
    throw new Error('Notification browser fixture requires a disposable local database.');
  const tenant = '00000000-0000-4000-8000-000000000106';
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  await pool.query(
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'ui.notifications',$2,true) ON CONFLICT DO NOTHING",
    [randomUUID(), tenant],
  );
  try {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
    // Two submitted applications create two notifications for their owner.
    const me = await (await page.request.get('/api/v1/me')).json();
    expect(me.flags['ui.notifications']).toBe(true);
    const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
    const references: string[] = [];
    for (let i = 0; i < 2; i++) {
      const created = await page.request.post('/api/v1/cases', {
        headers,
        data: {
          kind: 'individual',
          destination: 'Luang Prabang',
          startDate: '2027-01-10',
          endDate: '2027-01-12',
          travellers: [
            {
              name: 'Synthetic Bell Traveller',
              nationality: 'LA',
              birthDate: '1990-01-01',
              documentNumber: 'TEST-BELL-' + i,
            },
          ],
          itinerary: [],
        },
      });
      expect(created.ok()).toBe(true);
      const c = await created.json();
      const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
        headers,
        data: { expectedVersion: c.version, idempotencyKey: randomUUID(), attested: true },
      });
      expect(submitted.ok()).toBe(true);
      references.push(c.reference);
    }
    await page.reload();
    const bell = page.getByRole('button', { name: /^Notifications, \d+ unread$/ });
    await expect(bell).toBeVisible();
    const count = async () =>
      Number((await bell.getAttribute('aria-label'))!.match(/(\d+) unread/)![1]);
    const unread = await count();
    expect(unread).toBeGreaterThanOrEqual(2);
    await bell.click();
    const sheet = page.getByRole('dialog', { name: 'Notifications' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(/do not approve a trip, take a payment or confirm/)).toBeVisible();
    for (const reference of references) await expect(sheet.getByText(reference)).toBeVisible();
    await expect(sheet.getByText('Synthetic Bell Traveller')).toHaveCount(0);
    const audit = await new AxeBuilder({ page })
      .include('dialog')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      audit.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
      })),
    ).toEqual([]);
    await sheet.getByRole('button', { name: 'Mark as read' }).first().click();
    await expect(sheet.getByText(`${unread - 1} unread`, { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const sheetBox = await sheet.boundingBox();
    expect(sheetBox!.x).toBeGreaterThanOrEqual(0);
    expect(sheetBox!.x + sheetBox!.width).toBeLessThanOrEqual(320);
    await sheet.getByRole('button', { name: 'Mark all as read' }).click();
    await expect(sheet.getByText('All caught up')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    const idle = page.getByRole('button', { name: 'Notifications', exact: true });
    await expect(idle).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await pool.query(
      "DELETE FROM feature_flag_rules WHERE flag_key='ui.notifications' AND tenant_id=$1",
      [tenant],
    );
    await pool.end();
  }
});

test('case audit trail filters, loads older events and reflows at 320px', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('link', { name: 'Start an application', exact: true })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const payload = {
    kind: 'individual',
    destination: 'Synthetic audit trip',
    startDate: '2027-06-01',
    endDate: '2027-06-02',
    travellers: [
      {
        name: 'Synthetic Audit Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-AUDIT',
      },
    ],
    itinerary: [],
  };
  const created = await page.request.post('/api/v1/cases', { headers, data: payload });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  // 1 creation + 26 saves = 27 events: one more than the first page of 25 and its +1 probe.
  let version = c.version;
  for (let i = 0; i < 26; i++) {
    const saved = await page.request.put('/api/v1/cases/' + c.id, {
      headers,
      data: { expectedVersion: version, payload },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
    version = (await saved.json()).version;
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/#case/' + c.id);
  const trail = page.getByRole('region', { name: 'Audit trail' });
  const events = trail.getByRole('listitem');
  await expect(events).toHaveCount(25);
  await expect(events.first()).toContainText('Draft · updated');
  await expect(events.first().locator('time')).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT/);
  const older = trail.getByRole('button', { name: 'Load older activity' });
  await older.focus();
  await page.keyboard.press('Enter');
  await expect(events).toHaveCount(27);
  await expect(events.nth(26)).toContainText('Application · created');
  await expect(older).toHaveCount(0);
  await expect(events.nth(25)).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await trail.getByLabel('Show').selectOption({ label: 'Submissions' });
  await expect(trail.getByText('No activity recorded for this filter yet.')).toBeVisible();
  await expect(events).toHaveCount(0);
  await trail.getByLabel('Show').selectOption({ label: 'All activity' });
  await expect(events).toHaveCount(25);
  const audit = await new AxeBuilder({ page })
    .include('.audit-trail')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    audit.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('TeleTour "Create a group trip" stacks the rate card under the form on a phone', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.goto('/agency#new/tour');
  await expect(page.getByRole('heading', { name: 'Create a group trip' })).toBeVisible();
  const fields = page.locator('.new-form .trip-fields');
  const card = page.locator('.new-form .rate-card');
  await expect(card).toBeVisible();
  // UX test 2026-12-06 finding 2: the fields keep the form's width and the card sits below.
  const form = (await page.locator('.new-form').boundingBox())!;
  const f = (await fields.boundingBox())!;
  const c = (await card.boundingBox())!;
  expect(f.width).toBeGreaterThan(form.width * 0.8);
  expect(c.y).toBeGreaterThanOrEqual(f.y + f.height - 1);
  await expect(page.getByLabel('Planned entry · Border of Access')).toBeVisible();
  const entry = (await page.getByLabel('Planned entry · Border of Access').boundingBox())!;
  expect(entry.width).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const audit = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual(
    [],
  );
  await page.screenshot({ path: info.outputPath('group-trip-phone.png'), fullPage: true });
});
