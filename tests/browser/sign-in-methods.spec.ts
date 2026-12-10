import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// ADR-055. Account > Sign-in methods for a traveller. The browser server has no traveller
// broker and its development customer has no identity row (the API answers 403 for it), so the
// method list and the link/unlink answers are stubbed with page.route to check the screen; the
// API and database side is covered by tests/traveller-broker.test.ts and tests/signin.test.ts.
async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const customer = '00000000-0000-4000-8000-000000000006';
type Body = {
  methods: {
    id: string;
    provider: string;
    channel?: string;
    linkedAt: string;
    lastUsedAt: string | null;
  }[];
  providers: string[];
  otp: boolean;
  fresh: boolean;
};
const two: Body = {
  methods: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'google',
      linkedAt: '2026-12-01T08:00:00.000Z',
      lastUsedAt: '2026-12-06T08:00:00.000Z',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      provider: 'otp',
      channel: 'email',
      linkedAt: '2026-12-02T08:00:00.000Z',
      lastUsedAt: null,
    },
  ],
  providers: ['google', 'line'],
  otp: false,
  fresh: true,
};
async function signIn(page: Page) {
  await page.goto('/');
  const res = await page.request.post('/api/v1/auth/dev', {
    headers: { Origin: new URL(page.url()).origin },
    data: { userId: customer },
  });
  expect(res.ok()).toBe(true);
  // Leave the page so the next goto is a full load that reads the new session.
  await page.goto('about:blank');
}
async function stubList(page: Page, body: () => Body) {
  // Present the development customer as a traveller account so the section renders (L3).
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), signInMethods: true } });
  });
  await page.route('**/api/v1/account/sign-in-methods', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: body() }) : route.fallback(),
  );
}
const section = (page: Page) => page.getByRole('region', { name: 'Sign-in methods' });

test('the real API hides the section for a development customer (not a traveller account)', async ({
  page,
}) => {
  await signIn(page);
  // L3 (7 Dec retest): an account that cannot have sign-in methods never asks for them, so no
  // 403 lands in the console.
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/account/sign-in-methods')) calls.push(r.url());
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { name: 'Profile details' })).toBeVisible();
  await expect(section(page)).toHaveCount(0);
  expect(calls).toEqual([]);
  expect(errors.filter((e) => e.includes('403'))).toEqual([]);
});

test('fresh session: list, connect a provider and remove a method', async ({ page }, info) => {
  let body = structuredClone(two);
  await signIn(page);
  await stubList(page, () => body);
  const linkRequests: unknown[] = [];
  await page.route('**/api/v1/account/sign-in-methods/link', async (route) => {
    linkRequests.push({
      body: route.request().postDataJSON(),
      csrf: Boolean(await route.request().headerValue('x-csrf-token')),
    });
    await route.fulfill({
      json: { authorizeUrl: new URL('/#broker-stand-in', page.url()).href },
    });
  });
  await page.route('**/api/v1/account/sign-in-methods/*', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    body = { ...body, methods: body.methods.slice(0, 1) };
    return route.fulfill({ json: { status: 'UNLINKED' } });
  });
  await page.goto('/#settings');
  const methods = section(page);
  await expect(methods).toBeVisible();
  const items = methods.getByRole('list').first().getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Google');
  await expect(items.nth(0)).toContainText('Last used');
  await expect(items.nth(1)).toContainText('Email code');
  await expect(items.nth(1)).not.toContainText('Last used');
  // No subject, issuer or destination is ever shown.
  await expect(methods).not.toContainText('@');
  await expect(methods.getByRole('button', { name: 'Connect Google' })).toBeVisible();
  await expect(methods.getByRole('button', { name: 'Connect LINE' })).toBeVisible();
  await expect(methods.getByRole('button', { name: 'Connect Facebook' })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  expect(await fitsWidth(page)).toBe(true);
  await page.screenshot({ path: info.outputPath('sign-in-methods.png'), fullPage: true });
  // Keyboard: the remove buttons have their own names and are reachable.
  const removeEmail = methods.getByRole('button', { name: 'Remove Email code' });
  await removeEmail.focus();
  await page.keyboard.press('Enter');
  await expect(methods.getByRole('status')).toContainText('Sign-in method removed.');
  await expect(items).toHaveCount(1);
  // The last method cannot be removed.
  await expect(methods.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await expect(methods).toContainText('Your only sign-in method cannot be removed.');
  // Connect posts with CSRF and then opens the broker URL.
  await methods.getByRole('button', { name: 'Connect LINE' }).click();
  await expect(page).toHaveURL(/#broker-stand-in$/);
  expect(linkRequests).toEqual([{ body: { provider: 'line' }, csrf: true }]);
});

test('stale session: no change buttons, a prompt to sign in again', async ({ page }) => {
  await signIn(page);
  await stubList(page, () => ({ ...two, fresh: false, otp: true }));
  await page.goto('/#settings');
  const methods = section(page);
  await expect(methods.getByRole('note')).toContainText(
    'For your security, sign in again before you add or remove a sign-in method.',
  );
  await expect(methods.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await expect(methods.getByRole('button', { name: /^Connect / })).toHaveCount(0);
  await expect(methods.getByRole('button', { name: 'Add a phone or email code' })).toHaveCount(0);
  await methods.getByRole('button', { name: 'Sign out and sign in again' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
});

test('a link result lands on Account once: collision points to support', async ({ page }) => {
  await signIn(page);
  await stubList(page, () => two);
  await page
    .context()
    .addCookies([
      { name: 'etravel_link_result', value: 'collision', url: 'http://127.0.0.1:5182' },
    ]);
  await page.goto('/');
  await expect(page).toHaveURL(/#settings$/);
  const methods = section(page);
  // The list may still be loading, which is a second status region: read the notice itself.
  await expect(
    methods.getByRole('status').filter({
      hasText: 'That account already signs in to another eTravel account, so it was not connected.',
    }),
  ).toBeVisible();
  await expect(methods.getByRole('link', { name: 'Help and support' })).toHaveAttribute(
    'href',
    '#help',
  );
  expect(await axe(page)).toEqual([]);
  // One use: the cookie is gone after it was shown.
  expect((await page.context().cookies()).some((c) => c.name === 'etravel_link_result')).toBe(
    false,
  );
});

test('sign-in methods in Lao (draft wording) fit the screen', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('etravel.lang', 'lo'));
  await signIn(page);
  await stubList(page, () => ({ ...two, otp: true }));
  await page.goto('/#settings');
  const methods = page.getByRole('region', { name: 'ວິທີເຂົ້າສູ່ລະບົບ' });
  await expect(methods).toBeVisible();
  await expect(methods.getByRole('button', { name: 'ເຊື່ອມຕໍ່ Google' })).toBeVisible();
  await expect(
    methods.getByRole('button', { name: 'ເພີ່ມລະຫັດທາງໂທລະສັບ ຫຼື ອີເມວ' }),
  ).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});
