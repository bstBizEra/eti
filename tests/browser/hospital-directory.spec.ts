import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Hospital directory screen in the admin console (Wave 1, 13 December plan). Admin and staff
// add and edit directory rows (ADR-029) including the Lao opening hours (ADR-086); finance
// does not see the screen. The test row stays hidden from travellers, so the finder specs are
// unaffected.

const operations = '00000000-0000-4000-8000-000000002900';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
  // The console opens on its exception queue once the switch has finished.
  await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
}

test('hospital directory: staff add a hidden clinic, then an admin adds its Lao hours', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop-first console.');
  const name = `Specimen Directory Clinic ${Date.now()}`;
  await withTenantFlag('admin.console', operations, async () => {
    await signIn(page, 'Souk · eTravel staff');
    await page.getByRole('link', { name: 'Hospital directory' }).click();
    await expect(page.getByRole('heading', { name: 'Hospital directory', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Hospital directory' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByRole('button', { name: 'Add a hospital or clinic' }).click();
    const form = page.locator('form.facility-form');
    await form.getByLabel('Name in English').fill(name);
    await form.getByLabel('Name in Lao').fill('ຄລີນິກຕົວຢ່າງ');
    await form.getByLabel('Type').selectOption('clinic');
    const location = form.getByRole('group', { name: 'Location' });
    await location.getByLabel('Province').selectOption('1');
    await location.getByLabel('District').selectOption('101');
    await form.getByLabel('Opening hours in English').fill('Mon–Fri 08:00–16:00');
    await form.getByLabel('Source').fill('Synthetic test entry');
    await form.getByLabel('Shown to travellers').uncheck();
    expect(await axe(page)).toEqual([]);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Saved: ${name}` })).toBeVisible();

    // Hidden rows appear only when asked for.
    await expect(page.getByRole('row').filter({ hasText: name })).toHaveCount(0);
    await page.getByLabel('Show hidden entries').check();
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toContainText('Clinic');
    await expect(row).toContainText('no Lao line');
    await expect(row).toContainText('Hidden');
    await expect(row).toContainText('Unverified');

    // An admin adds the Lao line; the edit keeps every other field.
    await signIn(page, 'Anousone · eTravel admin');
    await page.getByRole('link', { name: 'Hospital directory' }).click();
    await page.getByLabel('Show hidden entries').check();
    await page.getByRole('button', { name: `Edit ${name}` }).click();
    await expect(form.getByLabel('Name in English')).toHaveValue(name);
    await expect(form.getByLabel('Source')).toHaveValue('Synthetic test entry');
    await form.getByLabel('Opening hours in Lao').fill('ຈັນ–ສຸກ 08:00–16:00');
    await form.getByLabel('Verified on').fill('2026-12-01');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Saved: ${name}` })).toBeVisible();
    const edited = page.getByRole('row').filter({ hasText: name });
    await expect(edited).toContainText('ຈັນ–ສຸກ 08:00–16:00');
    await expect(edited).toContainText('2026-12-01');
    await expect(edited).toContainText('Hidden');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('hospital-directory.png'), fullPage: true });

    // A server refusal shows on the form, not as a silent failure.
    await page.getByRole('button', { name: `Edit ${name}` }).click();
    await form.getByLabel('Latitude').fill('17.96');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert')).toContainText('latitude and longitude');
    await form.getByRole('button', { name: 'Cancel' }).click();

    // Finance has no directory screen.
    await signIn(page, 'Vanh · eTravel finance');
    await page.goto('/admin#hospitals');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Hospital directory' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Hospital directory' })).toHaveCount(0);
  });
});
