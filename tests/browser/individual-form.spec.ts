import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// UX retest M6 (7 Dec 2026): an individual buying on a phone gets a short one-person form with
// gender, no manifest tools, and the first submission reads version 1.
test.use({ viewport: { width: 390, height: 844 } });

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

test('individual on a phone: one-person form with gender, no manifest tools, version 1', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    await page.goto('/app#new');
    const places = await (await page.request.get('/reference/lao-places.json')).json();
    const province = places.provinces[0];
    const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
    const picker = page.locator('.new-form .place-picker');
    await picker.getByLabel('Province').selectOption(String(province.pid));
    await picker.getByLabel('District').selectOption(String(district.did));
    await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
    await expect(page).toHaveURL(/#case\/[0-9a-f-]+$/);
    const caseId = new URL(page.url()).hash.slice('#case/'.length);

    // Step 2: one person form, with gender, and none of the operator manifest tools.
    await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
    await expect(page.locator('fieldset.traveller-form')).toHaveCount(1);
    await expect(page.getByLabel('Gender')).toBeVisible();
    await expect(page.getByText('Import a CSV or XLSX manifest')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Preview manifest' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Download CSV template/ })).toHaveCount(0);
    await expect(page.getByText('Example only · not saved')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove traveller 1' })).toHaveCount(0);

    // A second person brings the roster tools back; removing them hides the tools again.
    await page.getByRole('button', { name: 'Add traveller' }).click();
    await expect(page.getByText('Import a CSV or XLSX manifest')).toBeVisible();
    await page.getByRole('button', { name: 'Remove traveller 2' }).click();
    await expect(page.getByText('Import a CSV or XLSX manifest')).toHaveCount(0);

    await page.getByLabel('Full name', { exact: true }).fill('Synthetic Phone Traveller');
    await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
    await page.getByLabel('Travel document number').fill('TEST-PHONE');
    await page.getByLabel('Gender').selectOption('F');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('individual-form.png'), fullPage: true });
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
    const saved = await (await page.request.get(`/api/v1/cases/${caseId}`)).json();
    expect(saved.payload.travellers).toHaveLength(1);
    expect(saved.payload.travellers[0].gender).toBe('F');
    // The saved draft has a locking version above 1, yet still reads as version 1.
    expect(saved.version).toBeGreaterThan(1);
    expect(saved.submissionNumber).toBe(1);
    await expect(page.getByText(/· VERSION 1$/)).toBeVisible();

    await page.getByLabel('I have checked the traveller details').check();
    await expect(page.getByRole('button', { name: 'Submit frozen version' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Submit application' }).click();
    await expect(page.getByText('Submitted version 1 · 1 traveller')).toBeVisible();
    await expect(page.getByText(/· VERSION 1$/)).toBeVisible();
    await page.screenshot({ path: info.outputPath('individual-submitted.png'), fullPage: true });
  });
});

// Test finding 5 (15 Dec 2026): two typed, unsaved people submit in one click; Submit saves
// the typed rows first instead of staying disabled on the stale "add a traveller" check.
test('individual: Submit saves typed, unsaved travellers first', async ({ page }) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    await page.goto('/app#new');
    const places = await (await page.request.get('/reference/lao-places.json')).json();
    const province = places.provinces[0];
    const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
    const picker = page.locator('.new-form .place-picker');
    await picker.getByLabel('Province').selectOption(String(province.pid));
    await picker.getByLabel('District').selectOption(String(district.did));
    await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
    await expect(page).toHaveURL(/#case\/[0-9a-f-]+$/);

    await page.getByRole('button', { name: 'Add traveller' }).click();
    const rows = page.locator('fieldset.traveller-form');
    for (const [i, row] of [rows.nth(0), rows.nth(1)].entries()) {
      await row.getByLabel('Full name', { exact: true }).fill(`Synthetic Unsaved Person ${i + 1}`);
      await row.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
      await row.getByLabel('Travel document number').fill(`TEST-UNSAVED-${i + 1}`);
    }
    await page.getByLabel('I have checked the traveller details').check();
    await page.getByRole('button', { name: 'Submit application' }).click();
    await expect(page.getByText('Submitted version 1 · 2 travellers')).toBeVisible();
  });
});
