import { test, expect, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Hospital/clinic portal v1 (ADR-038) at phone width: dark by default (planned placeholder),
// and with `portal.hospital` on for the sample hospital's tenant, a keyboard-only cover check,
// a visit notice and the Lao layout at 320px. Synthetic data only.

const base = 'http://127.0.0.1:5182';
const hospitalTenant = '00000000-0000-4000-8000-000000003200';
const LAO = /[຀-໿]/;
const BODY = 'p, li, dd, td, blockquote, [role="status"]';
const CHROME = 'h1, h2, h3, h4, h5, h6, nav, button, label, .button, .badge, .eyebrow, header';

async function axe(page: Page) {
  // Let finite animations finish so contrast is measured on settled colours.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Visible own-text elements with size, Lao script and body-text flags (as pilot.spec.ts). */
const measure = (page: Page) =>
  page.evaluate(
    ({ lao, body, chrome }) => {
      const pattern = new RegExp(lao);
      const out: { text: string; size: number; lao: boolean; body: boolean }[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (!el.getClientRects().length) continue;
        const s = getComputedStyle(el);
        if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
        if (el.clientWidth <= 1 || el.clientHeight <= 1) continue;
        const own = [...el.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join('')
          .trim();
        if (!own) continue;
        out.push({
          text: own.slice(0, 50),
          size: parseFloat(s.fontSize),
          lao: pattern.test(own),
          body: !!el.closest(body) && !el.closest(chrome),
        });
      }
      return out;
    },
    { lao: LAO.source, body: BODY, chrome: CHROME },
  );

/** A paid synthetic group trip starting today (or `daysAhead` later), with a prepared QR. */
async function groupToken(daysAhead = 0) {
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
    const start = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(
      new Date(Date.now() + daysAhead * 86_400_000),
    );
    const created = await call('/cases', {
      kind: 'group',
      destination: 'Luang Prabang',
      startDate: start,
      endDate: start,
      travellers: [
        {
          name: 'Specimen Hospital Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'SPECIMEN-HOSP-01',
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
    return {
      token: prepared.verification[0].token as string,
      reference: submitted.reference as string,
    };
  } finally {
    await api.dispose();
  }
}

async function signInAsHospital(page: Page) {
  await page.goto('/');
  await page.getByRole('combobox').selectOption({ label: 'Keo · hospital desk (sample)' });
}

test('a trip that has not started says when cover starts and offers no guarantee form', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { token } = await groupToken(3);
  await withTenantFlag('portal.hospital', hospitalTenant, () =>
    withTenantFlag('gop', hospitalTenant, async () => {
      await signInAsHospital(page);
      await page.getByLabel('Traveller QR reference').fill(token);
      await page.getByLabel('Purpose of this check').selectOption('admission');
      await page.getByRole('button', { name: 'Check status' }).click();
      await expect(
        page.getByRole('heading', { name: /^Cover has not started · starts / }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Traveller found' })).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Request a guarantee of payment' }),
      ).toHaveCount(0);
      expect(await axe(page)).toEqual([]);
      expect(await fitsWidth(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('hospital-not-started.png'), fullPage: true });
    }),
  );
});

test('flag off: hospital staff keep the planned placeholder and make no hospital requests', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls: string[] = [];
  page.on('request', (r) => {
    if (/\/api\/v1\/(hospital|cases|reviews|insurer)/.test(r.url())) calls.push(r.url());
  });
  await signInAsHospital(page);
  await expect(page.getByRole('heading', { name: 'This workspace is not open yet' })).toBeVisible();
  await expect(page).toHaveURL(/\/hospital#overview$/);
  await expect(page.getByRole('heading', { name: 'Check a traveller' })).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
  expect(await axe(page)).toEqual([]);
  expect(calls).toEqual([]);
});

test('flag on: keyboard cover check shows a masked card, then a visit notice; Lao at 320px', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { token, reference } = await groupToken();
  await withTenantFlag('portal.hospital', hospitalTenant, async () => {
    await signInAsHospital(page);
    await expect(page).toHaveURL(/\/hospital#overview$/);
    await expect(page.getByRole('heading', { name: 'Check a traveller', level: 1 })).toBeVisible();
    await expect(page.getByText('Demonstration · not proof of coverage')).toBeVisible();
    await expect(
      page.getByText('Synthetic Capital Hospital (sample)', { exact: true }),
    ).toBeVisible();
    // Phase 3 items are absent: plain text only, no action that implies them.
    await expect(
      page.getByText('Guarantee of payment, claims and invoices come later.', { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /guarantee|claim|invoice|bill|pay/i }),
    ).toHaveCount(0);
    expect(await axe(page)).toEqual([]);

    // Keyboard only: type the link a camera app reads from the QR, choose a purpose, submit.
    await page.getByLabel('Traveller QR reference').focus();
    await page.keyboard.type(`${base}/#verify/${token}`);
    // The camera button is always offered (finding 7), so it is the next stop.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Scan QR with camera' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Purpose of this check')).toBeFocused();
    await page.getByLabel('Purpose of this check').selectOption('emergency_attendance');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Check status' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: 'Result' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Traveller found' })).toBeVisible();
    await expect(page.getByText('S*** H*** T***')).toBeVisible();
    const statuses = page.locator('.hospital-statuses');
    await expect(statuses.getByText('Insurer outcome')).toBeVisible();
    await expect(statuses.getByText('Awaiting insurer')).toBeVisible();
    await expect(statuses.getByText('Payment simulated')).toBeVisible();
    await expect(statuses.getByText('Not issued')).toBeVisible();
    await expect(statuses.getByText('Demonstration · not coverage')).toHaveCount(3);
    const text = await page.locator('body').innerText();
    for (const secret of ['Specimen', 'SPECIMEN-HOSP-01', '1990', 'Luang Prabang', reference])
      expect(text, `page shows ${secret}`).not.toContain(secret);
    expect(await axe(page)).toEqual([]);
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: info.outputPath('hospital-card.png'), fullPage: true });

    // A note with identity or medical detail is refused before it is sent.
    const note = page.getByLabel('Short note (optional)');
    await note.fill('Passport P1234567');
    await expect(page.getByText('Remove names, document numbers')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record notice' })).toBeDisabled();
    await note.fill('Suspected fracture');
    await expect(page.getByText('Remove medical details from the note.')).toBeVisible();
    await note.fill('Arrived with tour guide');
    await expect(page.getByRole('button', { name: 'Record notice' })).toBeEnabled();
    await expect(page.getByLabel('Reason')).toHaveValue('emergency_attendance');
    await note.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Record notice' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Visit notice recorded' })).toBeVisible();
    const recent = page.getByRole('region', { name: 'Recent visit notices' });
    // Earlier runs (the other project) may have left notices too; the newest is first.
    await expect(recent.getByRole('listitem').first()).toContainText('Emergency attendance');
    await expect(recent.getByRole('listitem').first()).toContainText('Arrived with tour guide');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('hospital-notice.png'), fullPage: true });

    // Lao at 320px: wraps without sideways scroll, no text under 12px, Lao body text >= 15px.
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(page.locator('.hospital-portal')).toHaveAttribute('lang', 'lo');
    await expect(page.getByRole('heading', { name: 'ກວດນັກທ່ອງທ່ຽວ' })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    await page.evaluate(() => document.fonts.ready);
    expect(await fitsWidth(page)).toBe(true);
    const texts = await measure(page);
    expect(texts.filter((t) => t.lao && t.body).length).toBeGreaterThan(3);
    expect(texts.filter((t) => t.size < 12).map((t) => `${t.size}px "${t.text}"`)).toEqual([]);
    expect(
      texts.filter((t) => t.lao && t.body && t.size < 15).map((t) => `${t.size}px "${t.text}"`),
    ).toEqual([]);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('hospital-lao-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    // An unknown reference says so and shows no card.
    await page.getByLabel('Traveller QR reference').fill('B'.repeat(43));
    await page.getByRole('button', { name: 'Check status' }).click();
    await expect(page.getByRole('heading', { name: 'QR reference not found' })).toBeVisible();
    await expect(page.locator('.hospital-statuses')).toHaveCount(0);
  });
});
