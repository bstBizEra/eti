import { test, expect, type Page, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { withGlobalFlag } from './flags.fixture.js';

// ADR-025. Synthetic address on the reserved .test domain; MRZ lines are the ICAO 9303
// specimen (Utopia), never real passport data.
const MRZ1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
const MRZ2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
// A single 1x1 PNG: stands in for a camera photo, which the stub scanner drops unread.
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function enterMrz(scan: Locator, line2 = MRZ2) {
  await scan.getByLabel('MRZ line 1').fill(MRZ1);
  await scan.getByLabel('MRZ line 2').fill(line2);
  await scan.getByRole('button', { name: 'Read lines' }).click();
}

test('one-time-code sign-in registers a traveller and passport lines pre-fill their details', async ({
  page,
}, info) => {
  await withGlobalFlag(
    'traveller.signin',
    [{ flag: 'traveller.app', role: 'customer' }],
    async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      const otp = page.getByRole('region', { name: 'Sign in with a one-time code' });
      await expect(otp).toBeVisible();
      // The demo picker stays for local demonstrations, above the traveller sign-up.
      await expect(page.getByLabel('Demonstration account')).toBeVisible();
      await expect(page.getByText('New to eTravel?')).toBeVisible();
      // With the flag on, the inactive registration form gives way to the real one.
      await expect(page.getByRole('region', { name: 'Create a traveller account' })).toHaveCount(0);
      expect(await axe(page)).toEqual([]);
      expect(await fitsWidth(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('signin-welcome.png'), fullPage: true });

      await otp
        .getByLabel('Email address')
        .fill(`browser-${randomUUID().slice(0, 8)}@example.test`);
      await otp.getByRole('button', { name: 'Send code' }).click();
      await expect(otp.getByText('Development code (synthetic, not sent)')).toBeVisible();
      // The 10-minute countdown starts at about 10:00.
      await expect(otp.getByText(/Code expires in (10:00|9:5\d) min/)).toBeVisible();
      const code = (await otp.getByTestId('otp-dev-code').textContent())!.trim();
      expect(code).toMatch(/^\d{6}$/);
      expect(await axe(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath('signin-code.png'), fullPage: true });
      // A wrong code is refused with the generic message.
      await otp.getByLabel('6-digit code').fill(code === '000000' ? '111111' : '000000');
      await otp.getByRole('button', { name: 'Sign in' }).click();
      await expect(otp.getByRole('alert')).toHaveText(/wrong or has expired/);
      await otp.getByLabel('6-digit code').fill(code);
      await otp.getByRole('button', { name: 'Sign in' }).click();

      const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
      await expect(nav).toBeVisible();
      await expect(page).toHaveURL(/\/app#overview$/);
      await expect(page.getByText('Hello, Traveller')).toBeVisible();

      // Me: the passport helper fills name and nationality for the user to confirm.
      await nav.getByRole('link', { name: 'Me', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
      await page.getByRole('button', { name: 'Scan passport' }).click();
      const scan = page.getByRole('region', { name: 'Scan passport' });
      const camera = scan.locator('input[type=file]');
      await expect(camera).toHaveAttribute('accept', 'image/*');
      await expect(camera).toHaveAttribute('capture', 'environment');
      const uploads: string[] = [];
      page.on('request', (r) => {
        if (r.method() !== 'GET') uploads.push(r.url());
      });
      await camera.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PHOTO });
      await expect(scan.getByText(/Automatic passport reading is not set up yet/)).toBeVisible();
      expect(uploads, 'the photo is never sent').toEqual([]);
      // A wrong check digit is caught before anything is filled.
      await enterMrz(scan, MRZ2.slice(0, 43) + '1');
      await expect(scan.getByRole('alert')).toContainText('final check digit');
      await enterMrz(scan);
      const found = scan.getByRole('group', { name: 'Details from the passport' });
      await expect(found.getByText('Anna Maria Eriksson')).toBeVisible();
      await expect(found.getByText(/not in the country list/)).toBeVisible();
      await expect(found.getByRole('button', { name: 'Use these details' })).toBeDisabled();
      await found.getByLabel('Nationality').selectOption('LA');
      expect(await axe(page)).toEqual([]);
      expect(await fitsWidth(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('signin-mrz-profile.png'), fullPage: true });
      await found.getByRole('button', { name: 'Use these details' }).click();
      await expect(page.getByLabel('Preferred name')).toHaveValue('Anna Maria Eriksson');
      await expect(page.getByLabel('Nationality', { exact: true })).toHaveValue('LA');
      expect(uploads).toEqual([]);
      await page.getByRole('button', { name: 'Save profile' }).click();
      await expect(page.getByText(/Version [1-9]/)).toBeVisible();

      // Add-traveller form: all four fields are pre-filled from the lines.
      await page.goto('/app#new');
      const places = await (await page.request.get('/reference/lao-places.json')).json();
      const province = places.provinces[0];
      const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
      const picker = page.locator('.new-form .place-picker');
      await picker.getByLabel('Province').selectOption(String(province.pid));
      await picker.getByLabel('District').selectOption(String(district.did));
      await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
      await page.getByRole('button', { name: 'Scan passport' }).click();
      const rowScan = page.getByRole('region', { name: 'Scan passport' });
      await enterMrz(rowScan);
      const rowFound = rowScan.getByRole('group', { name: 'Details from the passport' });
      await expect(rowFound.getByText('L898902C3')).toBeVisible();
      await rowFound.getByLabel('Nationality').selectOption('LA');
      await page.setViewportSize({ width: 320, height: 720 });
      expect(await fitsWidth(page)).toBe(true);
      expect(await axe(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath('signin-mrz-traveller.png'), fullPage: true });
      await rowFound.getByRole('button', { name: 'Use these details' }).click();
      await expect(page.getByLabel('Full name', { exact: true })).toHaveValue(
        'Anna Maria Eriksson',
      );
      await expect(page.getByLabel('Date of birth', { exact: true })).toHaveValue('1974-08-12');
      await expect(page.getByLabel('Travel document number')).toHaveValue('L898902C3');
      await expect(page.locator('#traveller-0-nationality')).toHaveValue('LA');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
    },
  );
});

test('without the flag the welcome screen keeps only the demonstration picker', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByLabel('Demonstration account')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sign in with a one-time code' })).toHaveCount(0);
  // The registration form still shows, inactive, until the flag is turned on in Settings.
  const register = page.getByRole('region', { name: 'Create a traveller account' });
  await expect(register.getByLabel('Email address')).toBeDisabled();
  await expect(register.getByRole('button', { name: 'Send code' })).toBeDisabled();
});
