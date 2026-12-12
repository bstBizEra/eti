import { test, expect, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

const origin = 'http://127.0.0.1:5182';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

/** A synthetic individual purchase through the API, as the signed-in page's own session. */
async function seedPurchase(page: Page, documentNumber: string, bind = true) {
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1' + path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  const start = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const created = await post('/cases', {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: start,
    endDate: start,
    travellers: [
      {
        name: 'Synthetic Wallet Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber,
      },
    ],
    itinerary: [],
  });
  await post(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: randomUUID(),
    attested: true,
  });
  const quote = (
    await post(`/cases/${created.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-b' })
  ).quotes[0];
  await post(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
  const payment = await post(`/quotes/${quote.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'lao_qr',
  });
  await post(`/payments/${payment.id}/simulate`, { outcome: 'success' });
  if (bind)
    await post(`/cases/${created.id}/simulate-bind`, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
      outcome: 'confirm',
    });
  return created as { id: string; reference: string };
}

/**
 * Browser tests run against the Vite dev server, where the production service worker is not
 * registered. This stands in for its cache: every static file the page fetched online is
 * replayed while the context is offline; API requests always fail. The worker's own caching
 * is covered by tests/pwa.test.ts.
 */
function recordStatic(page: Page) {
  const files = new Map<
    string,
    { status: number; headers: Record<string, string>; body: Buffer }
  >();
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (url.origin !== origin || url.pathname.startsWith('/api/')) return;
    if (response.request().method() !== 'GET' || response.status() !== 200) return;
    try {
      files.set(url.pathname + url.search, {
        status: 200,
        headers: { 'content-type': response.headers()['content-type'] ?? 'text/plain' },
        body: await response.body(),
      });
    } catch {
      // Navigated away before the body arrived; a later load records it.
    }
  });
  return async (route: Route) => {
    const url = new URL(route.request().url());
    // Like the worker, every portal navigation is answered with the one cached app shell.
    const file = url.pathname.startsWith('/api/')
      ? undefined
      : (files.get(url.pathname + url.search) ??
        (route.request().resourceType() === 'document' ? files.get('/') : undefined));
    if (file) await route.fulfill(file);
    else await route.abort('internetdisconnected');
  };
}

test('offline wallet: a paid trip opens with QR and emergency numbers offline; sign-out clears it', async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const replay = recordStatic(page);
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    const documentNumber = 'TEST-WALLET-' + randomUUID().slice(0, 8);
    const trip = await seedPurchase(page, documentNumber);

    await page.goto('/app#home');
    await page.reload();
    await page.getByRole('link', { name: 'My policies' }).click();
    await expect(page).toHaveURL(/#wallet$/);
    await expect(page.getByRole('heading', { name: 'My policies', level: 1 })).toBeVisible();
    const card = page.getByRole('article', { name: 'Luang Prabang' }).filter({
      hasText: trip.reference,
    });
    await expect(card).toBeVisible();
    await expect(card.getByText('Demonstration · no coverage')).toBeVisible();
    await expect(card.getByRole('img', { name: /Demonstration verification QR/ })).toBeVisible();
    await expect(card.getByText('Insurer hotline: not yet provided')).toBeVisible();
    await expect(card.getByText('Insurer confirmed (demo)')).toBeVisible();
    await expect(card.getByText('Payment simulated')).toBeVisible();
    await expect(card.getByText('Not issued')).toBeVisible();
    await expect(card.getByText(documentNumber)).toHaveCount(0);
    const emergency = page.getByRole('region', { name: 'Emergency numbers in Laos' });
    for (const [name, number] of [
      ['Police', '1191'],
      ['Fire', '1190'],
      ['Ambulance', '1195'],
    ])
      await expect(emergency.getByRole('link', { name: `${name} ${number}` })).toHaveAttribute(
        'href',
        'tel:' + number,
      );
    await expect(emergency.getByText('Pending Ministry confirmation')).toHaveCount(3);
    expect(await axe(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('wallet-online.png'), fullPage: true });

    // Pull-to-refresh (ADR-069) always has a button too: it reloads the wallet from the API.
    await expect(page.getByRole('status').filter({ hasText: /^Updated \d\d:\d\d$/ })).toBeVisible();
    const reloaded = page.waitForResponse((r) => r.url().endsWith('/api/v1/wallet') && r.ok());
    await page.getByRole('button', { name: 'Refresh' }).click();
    await reloaded;
    await expect(page.getByRole('status').filter({ hasText: /^Updated \d\d:\d\d$/ })).toBeVisible();
    await expect(card).toBeVisible();

    // Each paid trip links to its wallet card.
    await page.goto(`/app#case/${trip.id}`);
    await page.getByRole('link', { name: 'Open in My policies' }).click();
    await expect(page).toHaveURL(new RegExp(`#wallet/${trip.id}$`));

    // The stored copy holds names and references, never the document number or birth date.
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored).toContain(trip.reference);
    expect(stored).toContain('Synthetic Wallet Traveller');
    expect(stored).not.toContain(documentNumber);
    expect(stored).not.toContain('1990-01-01');

    // Offline start: /me cannot be reached, so the saved wallet renders without a session.
    await context.setOffline(true);
    await page.route('**/*', replay);
    await page.reload();
    await expect(page.getByText(/^Offline · saved /)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toHaveCount(0);
    const offlineCard = page.getByRole('article').filter({ hasText: trip.reference });
    await expect(offlineCard.getByText('Demonstration · no coverage')).toBeVisible();
    await expect(
      offlineCard.getByRole('img', { name: /Demonstration verification QR/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Emergency numbers in Laos' }).getByRole('link'),
    ).toHaveCount(3);
    // Offline there is nothing to refresh from, so no refresh control is offered.
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    // Offline mode offers no signed-in navigation.
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('wallet-offline.png'), fullPage: true });

    // Back online, signing out removes the wallet from this phone.
    await page.unroute('**/*');
    await context.setOffline(false);
    await page.goto('/app#home');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('wallet'))),
    ).toEqual([]);
    await context.setOffline(true);
    await page.route('**/*', replay);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
    await expect(page.getByText(trip.reference)).toHaveCount(0);
    await page.unroute('**/*');
    await context.setOffline(false);
  });
});

test('a delegated issue reads "insurer review pending" in the wallet, never "Insurer confirmed"', async ({
  page,
}) => {
  // D1 (12 Dec 2026 UX test N1/N2): `bind.delegated` issues the demo ePolicy at payment and
  // the insurer reviews afterwards. An individual trip has no insurer task, so it stays pending.
  await page.setViewportSize({ width: 390, height: 844 });
  await withTenantFlag('traveller.app', travellerTenant, () =>
    withTenantFlag('bind.delegated', travellerTenant, async () => {
      await page.goto('/');
      await page
        .getByLabel('Demonstration account')
        .selectOption({ label: 'Dao · unrelated traveller' });
      await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
      const trip = await seedPurchase(page, 'TEST-DELEG-' + randomUUID().slice(0, 8), false);

      await page.goto('/app#wallet');
      await page.reload();
      const card = page.getByRole('article', { name: 'Luang Prabang' }).filter({
        hasText: trip.reference,
      });
      await expect(card).toBeVisible();
      await expect(card.getByText('Issued (demo) · insurer review pending')).toBeVisible();
      await expect(card.getByText('Issued (demo)', { exact: true })).toBeVisible();
      await expect(card.getByText('Insurer confirmed (demo)')).toHaveCount(0);
      await expect(card.getByText('Not issued')).toHaveCount(0);
      await expect(card.getByText('Demonstration · no coverage')).toBeVisible();
      expect(await axe(page)).toEqual([]);
    }),
  );
});
