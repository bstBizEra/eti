import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Admin Settings (ADR-060) inside the admin console: off hides the screen; an admin edits
// and publishes the contacts section, which the signed-out contacts endpoint then serves.
// The phone check covers the stacked layout and the read-only System section.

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
    withTenantFlag('admin.settings', operations, run),
  );

test('settings: off hides the screen; an admin publishes contacts for the ePolicy', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey; phone covered below.');
  await withTenantFlag('admin.console', operations, async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  });
  await both(async () => {
    await page.reload();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Contacts and hotline' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await page.getByRole('button', { name: 'Edit contacts' }).click();
    await expect(
      page.getByText('Draft created. Change the values, save, then publish.'),
    ).toBeVisible();
    const hotline = page.getByLabel('Support hotline');
    // An invalid number is explained and cannot be saved.
    await hotline.fill('call us');
    await expect(page.getByText(/Use digits, spaces/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await hotline.fill('+856 21 999 000');
    await page.getByLabel('Support email').fill('help@etravel.example');
    await page.getByRole('group', { name: 'Hotline hours' }).getByLabel('English').fill('24/7');
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(
      page.getByText('Published. The ePolicy and traveller screens use these contacts now.'),
    ).toBeVisible();
    const facts = page.locator('.settings-facts').first();
    await expect(facts).toContainText('+856 21 999 000');
    await expect(page.getByRole('region', { name: 'Settings versions table' })).toContainText(
      'Published · active',
    );

    // Signed out, the contacts endpoint serves the published hotline.
    const pub = await page.request.get('/api/v1/settings/contacts');
    expect(pub.ok()).toBe(true);
    expect((await pub.json()).supportHotline).toBe('+856 21 999 000');

    // System: feature flags are read-only here.
    await page.getByRole('button', { name: 'System (read-only)' }).click();
    await expect(page.getByRole('heading', { name: 'Feature flags' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Feature flags table' }).getByText('admin.settings'),
    ).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });
});

test('settings: sign-in provider secrets are write-only and need a second approver', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey.');
  await both(async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Social sign-in providers' }).click();
    await page.getByRole('button', { name: 'Edit sign-in providers' }).click();
    await expect(
      page.getByText('Draft created. Change the values, save, then submit for approval.'),
    ).toBeVisible();
    await page.getByLabel('Google · Client ID').fill('123-test.apps.googleusercontent.com');
    const secret = page.getByLabel('Google · Client secret');
    await expect(secret).toHaveAttribute('type', 'password');
    await secret.fill('short');
    await expect(page.getByText('A secret has 8 to 512 characters and no spaces.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await secret.fill('GOCSPX-browser-test-secret');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    // The stored secret is never shown again: the field is empty with a "Set" hint.
    await expect(page.getByLabel('Google · Client secret')).toHaveValue('');
    await expect(page.getByLabel('Google · Client secret')).toHaveAttribute(
      'placeholder',
      'Set · leave empty to keep it',
    );
    expect(await page.content()).not.toContain('GOCSPX-browser-test-secret');
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(
      page.getByText(
        'You wrote or submitted this version. A different admin or finance member must decide.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Approve version/ })).toHaveCount(0);

    // A second admin approves.
    await page.getByLabel('Demonstration account').selectOption({
      label: 'Chanthala · second eTravel admin',
    });
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Social sign-in providers' }).click();
    await expect(page.getByRole('heading', { name: /Awaiting decision/ })).toBeVisible();
    await page.getByRole('button', { name: /Approve version/ }).click();
    await expect(page.getByText('Approved. This version is now active.')).toBeVisible();
    const table = page.getByRole('region', { name: 'Sign-in providers' }).first();
    await expect(table).toContainText('123-test.apps.googleusercontent.com');
    await expect(table.getByRole('row', { name: /Google/ })).toContainText('Set');
    expect(await page.content()).not.toContain('GOCSPX-browser-test-secret');
    expect(await axe(page)).toEqual([]);
  });
});

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('settings: an admin onboards an insurer with a portal and logo; a second admin approves', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey.');
  const name = `Synthetic Mekong ${Math.random().toString(36).slice(2, 6)}`;
  await both(async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Insurer partners and portals' }).click();
    await expect(page.getByRole('region', { name: 'Insurer partners' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit insurer partners' }).click();
    await expect(
      page.getByText('Draft created. Change the values, save, then submit for approval.'),
    ).toBeVisible();

    await page.getByLabel('New insurer name').fill(name);
    await page.getByRole('button', { name: 'Add insurer' }).click();
    const card = page.getByRole('group', { name: new RegExp(name) });
    await expect(card).toBeVisible();
    // Active needs a portal: explained, and the draft cannot be saved yet.
    await card.getByRole('combobox', { name: /^Status/ }).selectOption('active');
    await expect(
      card.getByText('An active insurer needs a portal.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await card.getByRole('button', { name: `Create portal for ${name}` }).click();
    await expect(card.getByLabel('Portal (insurer workspace)')).not.toHaveValue('');
    await card.getByLabel('Logo (PNG, JPEG or WebP, at most 150 KB)').setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: png1x1,
    });
    await expect(card.getByRole('img', { name: `${name} logo` })).toBeVisible();
    await card.getByLabel('Insurer hotline').fill('+856 21 777 000');
    await card.getByLabel('Contact name').fill('Partner desk');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByRole('button', { name: /Approve version/ })).toHaveCount(0);

    await page.getByLabel('Demonstration account').selectOption({
      label: 'Chanthala · second eTravel admin',
    });
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Insurer partners and portals' }).click();
    await page.getByRole('button', { name: /Approve version/ }).click();
    await expect(page.getByText('Approved. This version is now active.')).toBeVisible();
    const table = page.getByRole('region', { name: 'Insurer partners' }).first();
    await expect(table.getByRole('row', { name: new RegExp(name) })).toContainText('Active');
    await expect(page.getByRole('region', { name: 'Insurer portals table' })).toContainText(name);
    expect(await axe(page)).toEqual([]);

    // Signed out, the public directory lists it without the partner contact.
    const pub = await page.request.get('/api/v1/insurers');
    const listed = JSON.stringify(await pub.json());
    expect(listed).toContain(name);
    expect(listed).not.toContain('Partner desk');
  });
});

test('settings: products and emergency numbers explain invalid bands and sources before saving', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey.');
  await both(async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Products, rates and commission' }).click();
    const table = page.getByRole('region', { name: 'Products and rates' });
    if (await table.count()) await expect(table).toContainText('Gold');
    else await expect(page.getByText(/proposed workbook packages Gold and Platinum/)).toBeVisible();
    await page.getByRole('button', { name: 'Edit products and rates' }).click();
    const gold = page.getByRole('group', { name: /Gold/ }).first();
    // An overlapping band is explained and blocks saving; nothing is priced from a draft.
    await gold.getByRole('button', { name: 'Add price band' }).click();
    await gold.getByLabel('From day').last().fill('2');
    await expect(gold.getByText('Price bands overlap.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);

    await page.getByRole('button', { name: 'Emergency numbers' }).click();
    await page.getByRole('button', { name: 'Edit emergency numbers' }).click();
    await page.getByRole('combobox', { name: 'Police · Confirmation' }).selectOption('confirmed');
    await expect(
      page.getByText('A confirmed number names the Ministry letter or notice that confirms it.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);
    // Government dashboard privacy: the minimum hidden count cannot go under 3.
    await page.getByRole('button', { name: 'Government dashboard privacy' }).click();
    await page.getByRole('button', { name: 'Edit dashboard privacy' }).click();
    await page.getByRole('spinbutton', { name: 'Smallest count shown' }).fill('2');
    await expect(page.getByText('Hide counts under 3 at least.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);
    // Service times (ADR-083): a support target cannot be resolved before its first response.
    await page.getByRole('button', { name: 'Service times and schedules' }).click();
    await page.getByRole('button', { name: 'Edit service times' }).click();
    await expect(
      page.getByRole('spinbutton', { name: 'Quote and payment can be paid for (minutes)' }),
    ).toHaveValue('30');
    const payment = page.getByRole('group', { name: 'Payment', exact: true });
    await payment.getByRole('spinbutton', { name: 'Resolution (hours)' }).fill('2');
    await expect(
      payment.getByText('Resolution cannot come before the first response.'),
    ).toBeVisible();
    // TeleTour review policy (ADR-084): a response target needs at least 1 hour.
    await page.getByRole('button', { name: 'TeleTour review policy' }).click();
    await page.getByRole('button', { name: 'Edit TeleTour review policy' }).click();
    await expect(page.getByRole('combobox', { name: 'Review order' })).toHaveValue(
      'tourism_then_security',
    );
    await page.getByRole('spinbutton', { name: 'Tourism response target (hours)' }).fill('0');
    await expect(page.getByText('Use 1 or more.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);
    // Reference lists (ADR-102): banks, nationalities first and claim reasons.
    await page.getByRole('button', { name: 'Banks, countries and claim reasons' }).click();
    await page.getByRole('button', { name: 'Edit lists' }).click();
    await expect(page.getByRole('textbox', { name: 'Payout banks 1 · English' })).toHaveValue(
      /^BCEL/,
    );
    await page
      .getByRole('textbox', { name: 'Nationalities listed first (two-letter codes, in order)' })
      .fill('LA, XX');
    await expect(
      page.getByText('Use a two-letter country code, for example LA or TH.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);
  });
});

test('settings on a phone: stacked sections, readable for finance', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone layout check.');
  await both(async () => {
    await signIn(page, 'Vanh · eTravel finance');
    // Wait for the signed-in console before navigating, or the route change races sign-in.
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    // Finance reads but does not write contacts.
    await expect(page.getByRole('heading', { name: 'Contacts and hotline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit contacts' })).toHaveCount(0);
    // The version history (when present) scrolls inside its own region, never the page.
    await expect(page.getByText('Loading…')).toHaveCount(0);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(await axe(page)).toEqual([]);
    // Products and rates read the same way on a phone.
    await page.getByRole('button', { name: 'Products, rates and commission' }).click();
    await expect(
      page.getByRole('heading', { name: 'Products, rates and commission' }),
    ).toBeVisible();
    await expect(page.getByText('Loading…')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit products and rates' })).toHaveCount(0);
    const productsWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(productsWidth).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(await axe(page)).toEqual([]);
  });
});

test('settings: exchange rates for USD, THB and RMB need a source and a second approver', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop journey.');
  await both(async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Currency and exchange rates' }).click();
    await expect(page.getByText(/LAK is the base currency/)).toBeVisible();
    await page.getByRole('button', { name: 'Edit exchange rates' }).click();
    await page.getByLabel(/US dollar \(USD\)/).fill('21500');
    await page.getByLabel(/Thai baht \(THB\)/).fill('640');
    await page.getByLabel(/\(RMB, CNY\)/).fill('3000');
    // A new draft starts with the owner's source (Bank of the Lao PDR) and daily schedule (ADR-072).
    await expect(page.getByLabel('Source of the rates')).toHaveValue(
      'Bank of the Lao PDR (BOL) daily rate, mid of buy and sell',
    );
    await expect(page.getByLabel('Update schedule')).toHaveValue('daily');
    // A rate without its source and date cannot be saved.
    await expect(page.getByText('Give the date the rates apply from.')).toBeVisible();
    await page.getByLabel('Source of the rates').fill('');
    await expect(page.getByText('Name the source of the rates.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await page.getByLabel('Source of the rates').fill('Bank of the Lao PDR reference rate');
    await page.getByLabel('Applies from').fill('2026-12-07');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByRole('button', { name: /Approve version/ })).toHaveCount(0);

    await page.getByLabel('Demonstration account').selectOption({
      label: 'Chanthala · second eTravel admin',
    });
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Currency and exchange rates' }).click();
    await page.getByRole('button', { name: /Approve version/ }).click();
    await expect(page.getByText('Approved. This version is now active.')).toBeVisible();
    await expect(page.getByText('1 USD = LAK 21,500 · LAK 1,000,000 ≈ USD 46.51')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('settings-exchange-rates.png'), fullPage: true });
    const pub = await (await page.request.get('/api/v1/settings/exchange-rates')).json();
    expect(pub.rates).toEqual({ USD: 21500, THB: 640, CNY: 3000 });
  });
});
