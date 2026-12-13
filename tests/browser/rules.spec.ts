import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Rules as configuration (ADR-039) inside the admin console. Synthetic placeholder values:
// staff writes and submits a draft, a different admin approves it, and the diff compares it
// with a later draft. The phone check covers the read-only finance view and Lao wrapping.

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
}
const both = <T>(run: () => Promise<T>) =>
  withTenantFlag('admin.console', operations, () =>
    withTenantFlag('rules.config', operations, run),
  );

test('rules: off hides the screen; staff drafts, a second admin approves, versions compare', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey; phone covered below.');
  await withTenantFlag('admin.console', operations, async () => {
    await signIn(page, 'Souk · eTravel staff');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    // `rules.config` off: no Rules link and the hash route falls back to the queue.
    await expect(page.getByRole('link', { name: 'Rules' })).toHaveCount(0);
  });
  await both(async () => {
    await page.reload();
    await page.getByRole('link', { name: 'Rules' }).click();
    await expect(page.getByRole('heading', { name: 'Rules', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('note').getByText('Synthetic placeholder values, not signed terms'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refund table' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Staff starts a draft from the synthetic default and edits it with the form.
    await page.getByRole('button', { name: 'New draft from the synthetic default' }).click();
    await expect(page.getByText('New draft created from the synthetic default.')).toBeVisible();
    const heading = page.locator('#rules-version-heading');
    const version = (await heading.textContent())!.match(/Version (\d+)/)![1];
    const percent = page.getByLabel('Band 1 · Refund %');
    await expect(percent).toHaveValue('90');
    // An invalid value is explained and cannot be saved.
    await page.getByLabel('Band 2 · Days before travel (at least)').fill('40');
    await expect(page.getByText('Fix these values before saving:')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await page.getByLabel('Band 2 · Days before travel (at least)').fill('8');
    await percent.fill('85');
    await page.getByLabel('Change note (optional)').fill('Synthetic test of the editor');
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    // The estimate preview uses the shared helper on the saved values.
    await expect(page.getByText('85 % of the premium (59 days before the start date)')).toHaveCount(
      0,
    );
    // Saving bumps the version's revision, which remounts the editor (keyed on id, revision and
    // status) once the reload lands; a value typed before that remount is reset. Retry the fill.
    await expect(async () => {
      await page.getByLabel('Cancelled on').fill('2027-01-01');
      await expect(
        page.getByText('85 % of the premium (59 days before the start date)'),
      ).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(
      page.getByText(
        'You wrote or submitted this version. A different admin or finance member must decide.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Approve version/ })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('rules-staff-submitted.png'), fullPage: true });

    // A second person (admin) approves; the version becomes active.
    await page
      .getByLabel('Switch demonstration account')
      .selectOption({ label: 'Anousone · eTravel admin' });
    await expect(page.locator('.profile')).toContainText('Anousone');
    await page.getByRole('link', { name: 'Rules' }).click();
    await page.getByRole('button', { name: `Open version ${version}` }).click();
    await expect(page.getByText('Synthetic test of the editor').first()).toBeVisible();
    // Read-only view: values as a table, not JSON.
    await expect(page.getByText('Cancelled at least 31 days before travel')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await page.getByRole('button', { name: `Approve version ${version}` }).click();
    await expect(page.getByText('Version approved. It is now the active version.')).toBeVisible();
    await expect(page.locator('#rules-active-heading + p')).toContainText(
      `Version ${version} · approved`,
    );
    await expect(page.getByRole('row').filter({ hasText: 'Approved · active' })).toHaveCount(1);

    // A new draft from the approved version, changed, then compared side by side.
    await page.getByRole('button', { name: 'Start a new draft from this version' }).click();
    await expect(page.getByText('New draft created from this version.')).toBeVisible();
    await page.getByLabel('Refund % on or after the start date').fill('10');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    const compare = page.getByRole('region', { name: 'Differences table' });
    await expect(compare).toBeVisible();
    const row = compare.getByRole('row', { name: /Refund % on or after the start date/ });
    await expect(row.getByRole('cell')).toHaveText(['0', '10']);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('rules-compare.png'), fullPage: true });

    // The console audit names the rule transitions.
    await page.getByRole('link', { name: 'Console audit' }).click();
    const trail = page.getByRole('list').filter({ hasText: 'Rules · approved' });
    await expect(trail).toContainText(`refund table v${version}`);
  });
});

test('rules: finance reads versions on a phone; Lao wording wraps at 320px', async ({
  page,
}, info) => {
  await both(async () => {
    await signIn(page, 'Vanh · eTravel finance');
    await page.getByRole('link', { name: 'Rules' }).click();
    await expect(page.getByRole('heading', { name: 'Rules', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('note').getByText('Synthetic placeholder values, not signed terms'),
    ).toBeVisible();
    // Finance decides but never drafts.
    await expect(
      page.getByRole('button', { name: 'New draft from the synthetic default' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Claim types and documents' }).click();
    await page.getByRole('button', { name: 'Open version 1' }).click();
    await expect(page.locator('.rules-view')).toContainText(
      'Medical report from the treating doctor',
    );
    await expect(page.getByText('Only the author can edit and submit this draft.')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('rules-finance-phone.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(
      page.getByRole('note').getByText('ຄ່າຕົວຢ່າງສົມມຸດ, ບໍ່ແມ່ນເງື່ອນໄຂທີ່ໄດ້ລົງນາມ'),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('rules-finance-lao-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
  });
});
