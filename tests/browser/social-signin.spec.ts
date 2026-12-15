import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// ADR-054. The browser server runs without a traveller broker (TRAVELLER_OIDC_* unset), so the
// real /auth/methods lists no provider. Provider lists and the pending consent record are
// stubbed with page.route to check the screens; the API side (broker, flags, consent records)
// is covered by tests/traveller-broker.test.ts against a mocked issuer. Synthetic names only.
async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// The providers sit behind "Sign-in options"; open it first.
async function providersNav(page: Page) {
  const toggle = page.getByRole('button', { name: 'Sign-in options' });
  await toggle.click();
  await expect(page.getByRole('button', { name: 'Hide sign-in options' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  return page.getByRole('navigation', { name: 'Sign in with a social account' });
}

async function stubProviders(page: Page, providers: string[]) {
  await page.route('**/api/v1/auth/methods', async (route) => {
    const real = await route.fetch();
    await route.fulfill({ response: real, json: { ...(await real.json()), providers } });
  });
}

test('without a broker or provider flags, the planned providers show but stay inactive', async ({
  page,
}) => {
  const methods = page.waitForResponse('**/api/v1/auth/methods');
  await page.goto('/');
  expect((await (await methods).json()).providers).toEqual([]);
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
  const nav = await providersNav(page);
  await expect(
    page.getByRole('link', { name: /^Continue with (Google|Facebook|LINE|WeChat)/ }),
  ).toHaveCount(0);
  for (const name of ['Google', 'Facebook', 'LINE', 'WeChat'])
    await expect(nav.getByRole('button', { name: `Continue with ${name}` })).toBeDisabled();
  await expect(nav.getByText('open once an administrator sets them up in Settings')).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('one button per enabled provider, each a link to the traveller login', async ({
  page,
}, info) => {
  await stubProviders(page, ['google', 'line', 'unknown']);
  await page.goto('/');
  const nav = await providersNav(page);
  await expect(nav).toBeVisible();
  const links = nav.getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(nav.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
    'href',
    '/api/v1/auth/traveller/login?provider=google',
  );
  await expect(nav.getByRole('link', { name: 'Continue with LINE' })).toHaveAttribute(
    'href',
    '/api/v1/auth/traveller/login?provider=line',
  );
  await expect(nav.getByRole('link', { name: 'Continue with Facebook' })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Continue with Facebook' })).toBeDisabled();
  // Buttons are reachable by keyboard.
  await nav.getByRole('link', { name: 'Continue with Google' }).focus();
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('link', { name: 'Continue with LINE' })).toBeFocused();
  expect(await axe(page)).toEqual([]);
  expect(await fitsWidth(page)).toBe(true);
  await page.screenshot({ path: info.outputPath('social-buttons.png'), fullPage: true });
});

test('consent screen: decline stores nothing, accept signs in', async ({ page }, info) => {
  const pending = { provider: 'line', name: 'Synthetic Line Traveller', expiresAt: '' };
  const decisions: string[] = [];
  await page.route('**/api/v1/auth/traveller/consent', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: pending });
    const { decision } = route.request().postDataJSON() as { decision: string };
    decisions.push(decision);
    if (decision === 'decline') return route.fulfill({ status: 201, json: { status: 'DECLINED' } });
    // Accept: stand in for the account the server would create with a synthetic dev session.
    const signIn = await page.request.post('/api/v1/auth/dev', {
      headers: { Origin: new URL(page.url()).origin },
      data: { userId: '00000000-0000-4000-8000-000000000006' },
    });
    expect(signIn.ok()).toBe(true);
    return route.fulfill({ status: 201, json: { status: 'SIGNED_IN', created: true } });
  });
  await page.goto('/#traveller-consent');
  const consent = page.getByRole('region', { name: 'Create your eTravel account' });
  await expect(consent).toBeVisible();
  await expect(consent).toContainText('You signed in with LINE as Synthetic Line Traveller.');
  await expect(consent).toContainText('If you decline, nothing is saved.');
  await expect(consent.getByRole('alert')).toHaveCount(0);
  // The usual sign-in options are not shown beside the consent question.
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  expect(await fitsWidth(page)).toBe(true);
  await page.screenshot({ path: info.outputPath('social-consent.png'), fullPage: true });

  await consent.getByRole('button', { name: 'Decline' }).click();
  await expect(consent.getByText('You declined. Nothing was saved.')).toBeVisible();
  await consent.getByRole('button', { name: 'Back to sign-in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();

  await page.goto('/#traveller-consent');
  await page
    .getByRole('region', { name: 'Create your eTravel account' })
    .getByRole('button', { name: 'Create account and continue' })
    .click();
  await expect(page.getByRole('region', { name: 'Create your eTravel account' })).toHaveCount(0);
  await expect(page).toHaveURL(/#overview$/);
  expect(decisions).toEqual(['decline', 'accept']);
});

test('consent screen: an expired record offers a fresh start', async ({ page }) => {
  await page.route('**/api/v1/auth/traveller/consent', (route) =>
    route.fulfill({
      status: 410,
      json: {
        error: {
          code: 'CONSENT_EXPIRED',
          message: 'This sign-in has expired or was already used. Start again.',
        },
      },
    }),
  );
  await page.goto('/#traveller-consent');
  const consent = page.getByRole('region', { name: 'Create your eTravel account' });
  await expect(
    consent.getByText('This sign-in has expired or was already used. Start again.'),
  ).toBeVisible();
  await expect(consent.getByRole('button', { name: 'Create account and continue' })).toHaveCount(0);
});

test('consent screen and provider buttons in Lao (draft wording)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('etravel.lang', 'lo'));
  await stubProviders(page, ['wechat']);
  await page.route('**/api/v1/auth/traveller/consent', (route) =>
    route.fulfill({ json: { provider: 'wechat', name: 'Synthetic Traveller', expiresAt: '' } }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'ທາງເລືອກການເຂົ້າສູ່ລະບົບ' }).click();
  await expect(page.getByRole('link', { name: 'ສືບຕໍ່ດ້ວຍ WeChat' })).toBeVisible();
  await page.goto('/#traveller-consent');
  const consent = page.getByRole('region', { name: 'ສ້າງບັນຊີ eTravel ຂອງທ່ານ' });
  await expect(consent).toBeVisible();
  await expect(consent.getByRole('button', { name: 'ສ້າງບັນຊີ ແລະ ສືບຕໍ່' })).toBeVisible();
  await expect(consent.getByRole('button', { name: 'ປະຕິເສດ' })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});

test('after the broker logout lands on /, the one-use cookie opens consent or a refusal', async ({
  page,
  context,
  baseURL,
}) => {
  await page.route('**/api/v1/auth/traveller/consent', (route) =>
    route.fulfill({ json: { provider: 'google', name: 'Synthetic Traveller', expiresAt: '' } }),
  );
  const next = async (value: string) =>
    context.addCookies([{ name: 'etravel_traveller_next', value, url: baseURL! }]);
  const remaining = async () =>
    (await context.cookies()).filter((c) => c.name === 'etravel_traveller_next');

  await next('consent');
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Create your eTravel account' })).toBeVisible();
  await expect(page).toHaveURL(/#traveller-consent$/);
  expect(await remaining()).toEqual([]);

  await next('refused');
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(
    'That sign-in did not come from the provider you chose, so nothing was saved. Start again.',
  );
  await expect(page.getByRole('region', { name: 'Create your eTravel account' })).toHaveCount(0);
  expect(await remaining()).toEqual([]);
});

// Test finding N1 (15 Dec 2026): with sign-up off, the card neither invites sign-up nor points
// to a Settings switch that does not exist; with it on, the invitation and form are back.
test('sign-up text follows the traveller sign-in switch', async ({ page }) => {
  for (const otp of [false, true]) {
    await page.unroute('**/api/v1/auth/methods');
    await page.route('**/api/v1/auth/methods', async (route) => {
      const real = await route.fetch();
      await route.fulfill({ response: real, json: { ...(await real.json()), otp } });
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
    await expect(
      page.getByText('Traveller sign-up is not open yet.', { exact: false }),
    ).toHaveCount(otp ? 0 : 1);
    await expect(page.getByRole('textbox', { name: 'Email address' })).toBeEnabled({
      enabled: otp,
    });
    await expect(page.getByText(/turns it on in Settings/)).toHaveCount(0);
  }
});

// Test finding N7: with the demo picker and the options open, the card still fits common
// laptop screens without a vertical scroll.
test('open sign-in options fit 1440×900 and 1280×720 with the demo picker', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'mobile', 'laptop screen sizes');
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByLabel('Demonstration account')).toBeVisible();
    await providersNav(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      `${viewport.width}×${viewport.height}`,
    ).toBe(true);
  }
});
