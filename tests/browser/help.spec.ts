import { test, expect, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Phase 1 step 8 (ADR-031): help centre, contact form, public QR verify and offline state.

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function signInAsDao(page: Page) {
  await page.goto('/');
  await page
    .getByLabel('Demonstration account')
    .selectOption({ label: 'Dao · unrelated traveller' });
  await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
}

test('help centre: searchable FAQ with keyboard accordion, reached from Me and Home', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signInAsDao(page);
    await expect(page.getByRole('link', { name: /Help and support/ })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
    await nav.getByRole('link', { name: 'Me', exact: true }).click();
    await page.getByRole('link', { name: /Help and support/ }).click();
    await expect(page.getByRole('heading', { name: 'Help', level: 1 })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Me', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await axe(page)).toEqual([]);

    const search = page.getByLabel('Search help');
    await search.fill('monitored');
    await expect(page.getByRole('status').filter({ hasText: 'answers found' })).toHaveText(
      '1 answers found',
    );
    const question = page.getByRole('button', { name: 'Does someone watch SOS requests?' });
    await expect(question).toHaveAttribute('aria-expanded', 'false');
    // Keyboard only: Tab from the search field reaches the question; Enter and Space toggle it.
    await search.focus();
    await page.keyboard.press('Tab');
    await expect(question).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question).toHaveAttribute('aria-expanded', 'true');
    const answer = page.getByRole('region', { name: 'Does someone watch SOS requests?' });
    await expect(answer).toContainText('not monitored');
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press(' ');
    await expect(question).toHaveAttribute('aria-expanded', 'false');
    await expect(answer).toBeHidden();

    await search.fill('zzzz no such words');
    await expect(page.getByRole('heading', { name: 'No answers match your search' })).toBeVisible();
    await search.fill('');
    await page
      .getByRole('button', { name: 'Is a hospital in the app covered by my insurance?' })
      .click();
    await expect(page.getByText('not a coverage or network list')).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: info.outputPath('help-centre.png'), fullPage: true });

    // Lao draft content renders and wraps at 320px.
    await page.getByRole('button', { name: /Switch language/ }).click();
    await page.setViewportSize({ width: 320, height: 720 });
    await expect(page.getByRole('heading', { name: 'ຊ່ວຍເຫຼືອ', level: 1 })).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: info.outputPath('help-centre-lo-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
  });
});

test('contact form: honest pilot wording, no channels, submit and see own request', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signInAsDao(page);
    await page.goto('/app#help');
    await page.getByRole('link', { name: 'Contact us' }).last().click();
    await expect(page.getByRole('heading', { name: 'Contact us', level: 1 })).toBeVisible();
    await expect(
      page.getByText('There is no staffed support desk during the pilot').first(),
    ).toBeVisible();
    await expect(page.getByText('Phone and chat channels are not set up yet.')).toBeVisible();
    await expect(page.getByText(/we aim to reply/i)).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.getByLabel('Topic').selectOption({ label: 'Payment' });
    await page
      .getByLabel('Message')
      .fill('Synthetic question: what does payment simulated mean for my demo trip?');
    await page.getByLabel('Case reference (optional)').fill('ET-2026-ABCD1234');
    await page.getByLabel('Either').check();
    await page.screenshot({ path: info.outputPath('contact-form.png'), fullPage: true });
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByRole('heading', { name: 'Request received', level: 1 })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Send another request' }).click();
    await expect(
      page.getByRole('region', { name: 'Your requests' }).getByText('Payment').first(),
    ).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
  });
});

test('offline: a failed fetch shows the designed offline state, then recovers', async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signInAsDao(page);
    const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
    await nav.getByRole('link', { name: 'Trips', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Trips', level: 1 })).toBeVisible();
    await context.setOffline(true);
    await nav.getByRole('link', { name: 'Home', exact: true }).click();
    const offline = page.getByRole('alert').filter({ hasText: 'You are offline' });
    await expect(offline).toBeVisible();
    await expect(offline).toContainText('This page could not be loaded or saved.');
    await expect(page.getByText('Failed to fetch')).toHaveCount(0);
    await nav.getByRole('link', { name: 'Trips', exact: true }).click();
    await expect(offline).toContainText('Your trips could not be loaded.');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('offline.png'), fullPage: true });
    await context.setOffline(false);
    await expect(offline).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Trips', level: 1 })).toBeVisible();
  });
});

const base = 'http://127.0.0.1:5182';
const operatorTenant = '00000000-0000-4000-8000-000000000102';
const isoDay = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A paid synthetic group with prepared QR handles, created through the API as the operator. */
async function groupToken() {
  const api = await request.newContext({ baseURL: base });
  try {
    await api.post('/api/v1/auth/dev', {
      headers: { Origin: base },
      data: { userId: '00000000-0000-4000-8000-000000000002' },
    });
    const me = await (await api.get('/api/v1/me')).json();
    const headers = { Origin: base, 'X-CSRF-Token': me.csrf };
    const call = async (path: string, data: unknown) => {
      const res = await api.post('/api/v1' + path, { headers, data });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    const start = isoDay(20);
    const created = await call('/cases', {
      kind: 'group',
      destination: 'Luang Prabang',
      startDate: start,
      endDate: start,
      travellers: [
        {
          name: 'Specimen Public Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'SPECIMEN-QR-01',
        },
      ],
      itinerary: [
        {
          date: start,
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2099-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2099-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2099-01-01', capacity: 20 },
    });
    const submitted = await call(`/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: crypto.randomUUID(),
      attested: true,
    });
    const quote = (
      await call(`/cases/${submitted.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' })
    ).quotes[0];
    await call(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
    const payment = await call(`/quotes/${quote.id}/payment`, {
      idempotencyKey: crypto.randomUUID(),
      method: 'card',
    });
    await call(`/payments/${payment.id}/simulate`, { outcome: 'success' });
    const prepared = await call(`/cases/${submitted.id}/verification-handles`, {});
    return prepared.verification[0].token as string;
  } finally {
    await api.dispose();
  }
}

test('signed-out QR scan shows a masked public view under a demonstration banner', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const token = await groupToken();
  // Flag off for the operator's tenant: the page says the reference cannot be found.
  await page.goto('/#verify/' + token);
  await expect(page.getByRole('heading', { name: 'QR reference not found' })).toBeVisible();
  await withTenantFlag('traveller.public-verify', operatorTenant, async () => {
    await page.reload();
    await expect(page.getByText('Demonstration · not proof of coverage')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'QR matches the current trip' })).toBeVisible();
    await expect(page.getByText('S*** P*** T***')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Insurance status' })).toBeVisible();
    await expect(page.getByText('Insurance issuance pending')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'TeleTour status' })).toBeVisible();
    const text = await page.locator('body').innerText();
    for (const secret of ['Specimen', 'SPECIMEN-QR-01', '1990', 'Luang Prabang', 'ET-'])
      expect(text).not.toContain(secret);
    expect(await axe(page)).toEqual([]);
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: info.outputPath('public-verify.png'), fullPage: true });
    // Signing in from here still reaches the existing sign-in page.
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Demonstration account')).toBeVisible();
  });
});
