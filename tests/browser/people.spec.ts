import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// My people (ADR-026) at phone width: save two people, open a claim link, then copy both
// into an insurance draft. Document numbers are synthetic specimens, never real.
async function axe(page: Page) {
  // Reduced motion still fades status rows and sheets in (opacity is kept on purpose);
  // let finite animations finish so contrast is measured on the settled screen.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

test('my people: add two people, share a claim link, add both to a draft', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first screen; covered at phone width.');
  await withTenantFlag('traveller.app', travellerTenant, async (pool) => {
    await pool.query('DELETE FROM saved_people WHERE tenant_id=$1', [travellerTenant]);
    // Sheets fade in; axe would measure contrast mid-animation.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
    await nav.getByRole('link', { name: 'Me', exact: true }).click();
    await page.getByRole('link', { name: 'My people' }).click();
    await expect(page.getByRole('heading', { name: 'My people', level: 1 })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Me', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { name: 'No people saved yet' })).toBeVisible();
    expect(await axe(page)).toEqual([]);

    // First person: an adult spouse.
    await page.getByRole('button', { name: 'Add your first person' }).click();
    await page.getByLabel('Full name').fill('Anna Specimen');
    await page.getByLabel('Relationship to you').selectOption('spouse_partner');
    await page.getByLabel('Date of birth').fill(yearsAgo(34));
    await page.getByLabel('Nationality', { exact: true }).selectOption('LA');
    await page.getByLabel('Travel document number').fill('L898902C3');
    // Typing scrolls the phone viewport so the back button sits under the sticky header;
    // audit the filled form from the top, as a person returning to it would see it.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Add person' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Anna Specimen was added.' }),
    ).toBeVisible();

    // Second person: a child.
    await page.getByRole('button', { name: 'Add person' }).click();
    await page.getByLabel('Full name').fill('Kid Specimen');
    await page.getByLabel('Relationship to you').selectOption('child');
    await page.getByLabel('Date of birth').fill(yearsAgo(8));
    await page.getByLabel('Nationality', { exact: true }).selectOption('LA');
    await page.getByLabel('Travel document number').fill('X00000777');
    await page.getByRole('button', { name: 'Add person' }).click();

    const list = page.getByRole('list', { name: 'Saved people' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    const anna = list.getByRole('listitem').filter({ hasText: 'Anna Specimen' });
    await expect(anna).toContainText('Spouse or partner · 34 years');
    await expect(anna).toContainText('Document ending 2C3');
    await expect(page.getByText('L898902C3')).toHaveCount(0);
    const kid = list.getByRole('listitem').filter({ hasText: 'Kid Specimen' });
    await expect(kid).toContainText('Child · 8 years');
    await expect(kid).toContainText('Under 18: no claim link.');
    await expect(kid.getByRole('button', { name: /Claim link/ })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('people-list.png'), fullPage: true });

    // A claim link for the adult: QR and link, and a plain statement that no access is granted.
    await anna.getByRole('button', { name: 'Share claim link with Anna Specimen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim link for Anna Specimen' });
    await expect(sheet.getByRole('img', { name: 'QR code for the claim link' })).toBeVisible();
    await expect(sheet.getByLabel('Claim link')).toHaveValue(/#claim-policy\/[A-Za-z0-9_-]{43}$/);
    await expect(sheet).toContainText('does not give access to the policy yet');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('people-claim-link.png') });
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(anna).toContainText('Claim link open until');

    // Delete asks first; cancelling keeps the person.
    await kid.getByRole('button', { name: 'Delete Kid Specimen' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete Kid Specimen?' });
    await expect(confirm).toContainText('keep their own copy');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);

    // 320px: Lao-safe wrapping, no sideways scroll.
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize({ width: 390, height: 844 });

    // Add both to an insurance draft. The draft is made through the API to keep the test on
    // the people step; the copy happens in the form.
    const me = await (await page.request.get('/api/v1/me')).json();
    const created = await page.request.post('/api/v1/cases', {
      headers: {
        Origin: 'http://127.0.0.1:5182',
        'X-CSRF-Token': me.csrf,
        'X-Tenant-ID': me.tenantId,
      },
      data: {
        kind: 'individual',
        destination: 'Luang Prabang',
        startDate: '2027-02-01',
        endDate: '2027-02-05',
        travellers: [],
        itinerary: [],
      },
    });
    expect(created.status()).toBe(201);
    const caseId = (await created.json()).id;
    await page.goto(`/app#case/${caseId}`);
    await page.getByRole('button', { name: 'Add from my people' }).click();
    const picker = page.getByRole('dialog', { name: 'Add from my people' });
    await expect(picker).toContainText('You stay the purchaser');
    await picker.getByRole('checkbox', { name: /Anna Specimen/ }).check();
    await picker.getByRole('checkbox', { name: /Kid Specimen/ }).check();
    expect(await axe(page)).toEqual([]);
    await picker.getByRole('button', { name: 'Add 2 to this trip' }).click();
    await expect(page.locator('.roster-table tbody tr:not(.roster-reason-row)')).toHaveCount(2);
    await expect(page.getByLabel('Full name 1')).toHaveValue('Anna Specimen');
    await expect(page.getByLabel('Full name 2')).toHaveValue('Kid Specimen');
    await expect(page.getByLabel('Travel document number 1')).toHaveValue('L898902C3');
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(`/api/v1/cases/${caseId}`) && r.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Save draft' }).click();
    expect((await saved).status()).toBe(200);
    // The saved draft re-renders the case (cover step arrives with a fade); audit that screen.
    await expect(page.getByText('Your saved draft passes the application checks.')).toBeVisible();
    const payload = (await (await page.request.get(`/api/v1/cases/${caseId}`)).json()).payload;
    expect(payload.travellers.map((t: { name: string }) => t.name)).toEqual([
      'Anna Specimen',
      'Kid Specimen',
    ]);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('draft-from-people.png'), fullPage: true });
  });
});

test('M6: "Me" fills a new trip; a paid trip offers to save its other travellers', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first screen; covered at phone width.');
  await withTenantFlag('traveller.app', travellerTenant, async (pool) => {
    await pool.query('DELETE FROM saved_people WHERE tenant_id=$1', [travellerTenant]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    const me = await (await page.request.get('/api/v1/me')).json();
    const headers = {
      Origin: 'http://127.0.0.1:5182',
      'X-CSRF-Token': me.csrf,
      'X-Tenant-ID': me.tenantId,
    };
    const post = async (path: string, data: unknown) => {
      const response = await page.request.post('/api/v1' + path, { headers, data });
      expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
      return response.json();
    };
    await post('/people', {
      relationship: 'self',
      name: 'Dao Specimen',
      nationality: 'LA',
      birthDate: yearsAgo(30),
      documentNumber: 'P1234567',
      gender: 'F',
    });
    const start = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const trip = { kind: 'individual', destination: 'Luang Prabang', startDate: start };

    // A new trip: traveller 1 is "Me", copied, and nothing is saved until the person saves.
    const draft = await post('/cases', { ...trip, endDate: start, travellers: [], itinerary: [] });
    await page.goto(`/app#case/${draft.id}`);
    const row = page.locator('fieldset.traveller-form');
    await expect(row.getByLabel('Full name')).toHaveValue('Dao Specimen');
    await expect(row.getByLabel('Travel document number')).toHaveValue('P1234567');
    await expect(page.getByRole('status').filter({ hasText: 'saved details (Me)' })).toBeVisible();
    expect(
      (await (await page.request.get(`/api/v1/cases/${draft.id}`)).json()).payload.travellers,
    ).toEqual([]);
    expect(await axe(page)).toEqual([]);

    // A paid trip with Dao and a companion: only the companion is offered.
    const paid = await post('/cases', {
      ...trip,
      endDate: start,
      travellers: [
        {
          name: 'Dao Specimen',
          nationality: 'LA',
          birthDate: yearsAgo(30),
          documentNumber: 'P1234567',
        },
        {
          name: 'Noy Companion',
          nationality: 'TH',
          birthDate: yearsAgo(28),
          documentNumber: 'TEST-' + randomUUID().slice(0, 8),
        },
      ],
      itinerary: [],
    });
    await post(`/cases/${paid.id}/submit`, {
      expectedVersion: paid.version,
      idempotencyKey: randomUUID(),
      attested: true,
    });
    const quote = (
      await post(`/cases/${paid.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-b' })
    ).quotes[0];
    await post(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
    const payment = await post(`/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    });
    await post(`/payments/${payment.id}/simulate`, { outcome: 'success' });
    await page.goto(`/app#case/${paid.id}`);
    const offer = page.getByRole('region', { name: 'Save these travellers for next time' });
    await expect(offer).toBeVisible();
    await expect(offer.getByRole('checkbox')).toHaveCount(1);
    await offer.getByRole('checkbox', { name: 'Noy Companion' }).check();
    await offer.getByLabel('Relationship · Noy Companion').selectOption('friend');
    expect(await axe(page)).toEqual([]);
    await offer.getByRole('button', { name: 'Save to My people' }).click();
    await expect(offer.getByRole('status')).toHaveText('1 saved to My people.');
    await expect(offer.getByRole('checkbox')).toHaveCount(0);
    const people = (await (await page.request.get('/api/v1/people')).json()).items;
    expect(
      people.map((p: { name: string; relationship: string }) => [p.name, p.relationship]),
    ).toEqual([
      ['Dao Specimen', 'self'],
      ['Noy Companion', 'friend'],
    ]);
    await offer.getByRole('button', { name: 'Close' }).click();
    await expect(offer).toHaveCount(0);
  });
});
