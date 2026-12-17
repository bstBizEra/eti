import { test, expect, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Claims (ADR-041): guided traveller claim with an offline draft, and the insurer claim
// queue with the medical reviewer / claims handler split. Synthetic throughout.

const base = 'http://127.0.0.1:5182';
const insurerA = '00000000-0000-4000-8000-000000000201';
const dao = '00000000-0000-4000-8000-000000000006';
// 1x1 PNG (synthetic "photo"); the app re-encodes it as a JPEG before it is kept.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
// Vientiane calendar day, offset in days. Cover may start today but never in the past (H1),
// so a trip that is already running starts today and the incident happens today.
// The claim screen uses the browser's calendar day; the trips below are dated in Vientiane, so
// the browser runs there too, or the test fails from 17:00 to 24:00 UTC (trip "not started").
test.use({ timezoneId: 'Asia/Vientiane' });
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Dao's API session: a paid (synthetic) individual trip with insurer A, and optionally a claim. */
async function daoApi() {
  const api = await request.newContext({ baseURL: base });
  await api.post('/api/v1/auth/dev', { headers: { Origin: base }, data: { userId: dao } });
  const me = await (await api.get('/api/v1/me')).json();
  const headers = { Origin: base, 'X-CSRF-Token': me.csrf };
  const post = async (path: string, data: unknown) => {
    const res = await api.post('/api/v1' + path, { headers, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  return { api, post };
}
async function paidTrip(post: (path: string, data: unknown) => Promise<any>) {
  const created = await post('/cases', {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: day(0),
    endDate: day(3),
    travellers: [
      {
        name: 'Specimen Claim Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'SPECIMEN-CLM-1',
      },
    ],
    itinerary: [],
  });
  const c = await post(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: crypto.randomUUID(),
    attested: true,
  });
  const q = (await post(`/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' }))
    .quotes[0];
  await post(`/quotes/${q.id}/accept`, { termsVersion: q.termsVersion, accepted: true });
  const p = await post(`/quotes/${q.id}/payment`, {
    idempotencyKey: crypto.randomUUID(),
    method: 'card',
  });
  await post(`/payments/${p.id}/simulate`, { outcome: 'success' });
  return c as { id: string; reference: string };
}

test('Traveller claim: guided by type, offline draft on the phone, submitted online', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first traveller screen.');
  await withTenantFlag('traveller.app', travellerTenant, () =>
    withTenantFlag('platform.uploads', travellerTenant, () =>
      withTenantFlag('claims', travellerTenant, async () => {
        const { api, post } = await daoApi();
        const trip = await paidTrip(post);
        await api.dispose();

        await page.goto('/');
        await page
          .getByLabel('Demonstration account')
          .selectOption({ label: 'Dao · unrelated traveller' });
        const tabs = page.getByRole('navigation', { name: 'Traveller navigation' });
        await tabs.getByRole('link', { name: 'Claims' }).click();
        await expect(page.getByRole('heading', { name: 'Claims', level: 1 })).toBeVisible();
        await expect(page.getByRole('note').first()).toContainText(
          'Synthetic, no real payment or cover.',
        );
        await page.getByRole('link', { name: 'Start a claim' }).click();
        await expect(page.getByRole('heading', { name: 'Start a claim', level: 1 })).toBeVisible();
        await page.getByLabel('Trip', { exact: true }).selectOption({ value: trip.id });
        await page.getByRole('radio', { name: 'Medical treatment' }).check();
        const needed = page.getByRole('heading', { name: 'Documents you need' });
        await expect(needed).toBeVisible();
        await expect(page.locator('.claim-required li')).toHaveCount(4);
        await page.getByLabel('Date of the incident').fill(day(0));
        // L6: the province comes from the place list; the claim keeps the official name.
        await page
          .getByLabel('Province where it happened')
          .selectOption({ label: 'Louangphabang (Luang Prabang)' });
        // Whole kip with separators is accepted, and the stored figure shows under it (H6).
        await page.getByLabel('Amount claimed (LAK)').fill('1,500,000');
        await expect(page.locator('.amount-echo')).toContainText('LAK 1,500,000');
        await page
          .getByLabel('Medical details (optional)')
          .fill('Synthetic sample: sprained ankle');
        expect(await axe(page)).toEqual([]);

        // Offline: photos are compressed and kept with the draft on this phone.
        await context.setOffline(true);
        await expect(page.getByText('You are offline.')).toBeVisible();
        const inputs = page.locator('input[type=file]');
        for (let i = 0; i < 4; i++)
          await inputs
            .nth(i)
            .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
        await expect(page.locator('.claim-docs li.held')).toHaveCount(4);
        // L4: the bank comes from the Settings list; "Other bank" opens a text field.
        await page.getByLabel('Bank name').selectOption({ label: 'Other bank' });
        await page.getByLabel('Other bank name').fill('Sample Bank (synthetic)');
        await page.getByLabel('Last four digits of the account').fill('4321');
        await expect(page.getByRole('button', { name: 'Submit claim' })).toBeDisabled();
        await page.getByRole('button', { name: 'Save draft on this phone' }).click();
        await expect(page.getByText('Draft saved on this phone.')).toBeVisible();
        const stored = await page.evaluate(() =>
          Object.keys(localStorage)
            .filter((k) => k.startsWith('etravel.claims.v1:'))
            .map((k) => localStorage.getItem(k) ?? '')
            .join(''),
        );
        expect(stored).toContain('4321');
        expect(stored).toContain('image/jpeg');
        expect(stored).not.toContain('SPECIMEN');
        expect(stored).not.toContain('1990-01-01');
        expect(await noSideScroll(page)).toBe(true);
        expect(await axe(page)).toEqual([]);
        await page.screenshot({
          path: info.outputPath('claims-offline-draft-phone.png'),
          fullPage: true,
        });

        // Back online: resume and submit.
        await context.setOffline(false);
        await expect(page.getByRole('button', { name: 'Submit claim' })).toBeEnabled();
        await page.getByRole('button', { name: 'Submit claim' }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^CLM-[0-9A-F]{8}$/);
        const tracks = page.locator('.claim-tracks').first();
        await expect(tracks).toContainText('Sent to insurer');
        await expect(tracks).toContainText('Awaiting decision');
        await expect(tracks).toContainText('Not started');
        await expect(page.getByRole('list').filter({ hasText: 'Document added' })).toBeVisible();
        await expect(page.getByText('Synthetic sample: sprained ankle')).toBeVisible();
        // With the ADR-023 boundary on, the compressed photos were uploaded, not just described.
        await expect(page.locator('.claim-docs li', { hasText: 'File sent' })).toHaveCount(4);
        expect(await noSideScroll(page)).toBe(true);
        expect(await axe(page)).toEqual([]);
        await page.screenshot({ path: info.outputPath('claims-detail-phone.png'), fullPage: true });

        // The draft left the phone once it was sent.
        const left = await page.evaluate(() =>
          Object.keys(localStorage).filter((k) => k.startsWith('etravel.claims.v1:')),
        );
        expect(left).toEqual([]);
      }),
    ),
  );
});

test('Insurer claims: medical reviewer decides; claims handler sees no medical detail; appeal', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Insurer workspace on desktop; phone checked inside.');
  // insurer.workspace is on so the medical reviewer's landing (finding 10) is a real choice.
  await withTenantFlag('insurer.workspace', insurerA, () =>
    withTenantFlag('claims', insurerA, () =>
      withTenantFlag('claims', travellerTenant, () =>
        withTenantFlag('traveller.app', travellerTenant, async () => {
          const { api, post } = await daoApi();
          const trip = await paidTrip(post);
          let claim = await post('/claims', {
            caseId: trip.id,
            travellerIndex: 0,
            claimType: 'medical',
            incidentDate: day(0),
            incidentPlace: 'Luang Prabang',
            amountClaimed: 2_500_000,
            payoutBank: 'Sample Bank (synthetic)',
            payoutLast4: '9876',
            medicalSummary: 'Synthetic sample: sprained wrist',
          });
          for (const document of claim.requiredDocuments)
            claim = await post(`/claims/${claim.id}/documents`, {
              document,
              mediaType: 'image/jpeg',
              byteSize: 120_000,
            });
          await post(`/claims/${claim.id}/submit`, {});
          await api.dispose();

          await page.goto('/');
          await page
            .getByLabel('Demonstration account')
            .selectOption({ label: 'Pim · Insurer A medical reviewer' });
          await expect(page.getByRole('heading', { name: 'Claims', level: 1 })).toBeVisible();
          await expect(page.getByText('You are a medical reviewer')).toBeVisible();
          // Finding 10: a medical reviewer lands on claims without the bind queue or refunds.
          await expect(page.getByRole('button', { name: 'Work queue' })).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Refunds' })).toHaveCount(0);
          await page.getByRole('button', { name: new RegExp(claim.reference) }).click();
          const detail = page.getByRole('region', { name: 'Claim detail' });
          await expect(detail.getByRole('heading', { name: claim.reference })).toBeVisible();
          await expect(detail).toContainText('Synthetic sample: sprained wrist');
          await expect(detail).toContainText('···· 9876');
          expect(await axe(page)).toEqual([]);
          await detail.getByRole('radio', { name: 'Decline' }).check();
          // L8: a reason from Settings fills the text in English then Lao; still editable.
          await detail
            .getByLabel('Common reason')
            .selectOption({ label: 'This loss is not covered by the policy.' });
          await expect(detail.getByLabel('Reason for the traveller')).toHaveValue(
            /^This loss is not covered by the policy\.\n\S/,
          );
          await detail.getByRole('button', { name: 'Record decision' }).click();
          await expect(detail.getByText('Decision recorded (demonstration).')).toBeVisible();
          await expect(detail.locator('.claim-tracks')).toContainText('Declined (demo)');
          await page.screenshot({
            path: info.outputPath('claims-insurer-desktop.png'),
            fullPage: true,
          });

          // Claims handler: same claim, no medical text.
          await page
            .getByLabel('Switch demonstration account')
            .selectOption({ label: 'Insurer A · demo portal' });
          await expect(page.getByRole('button', { name: 'Work queue' })).toBeVisible();
          await page.getByRole('button', { name: 'Claims', exact: true }).click();
          await page.getByLabel('Queue').selectOption('all');
          await page.getByRole('button', { name: new RegExp(claim.reference) }).click();
          await expect(detail).toContainText('Visible to medical reviewers only.');
          await expect(page.getByText('sprained wrist')).toHaveCount(0);
          expect(await axe(page)).toEqual([]);

          // Traveller on a phone appeals; the claim reopens for a different reviewer.
          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .getByLabel('Switch demonstration account')
            .selectOption({ label: 'Dao · unrelated traveller' });
          await page.goto(`/#claims/${claim.id}`);
          await expect(
            page.getByRole('heading', { name: claim.reference, level: 1 }),
          ).toBeVisible();
          await expect(page.getByText('This loss is not covered by the policy.')).toBeVisible();
          await page
            .getByLabel('Why should the insurer look again?')
            .fill('My invoice shows the treatment was covered');
          await page.getByRole('button', { name: 'Send appeal' }).click();
          await expect(page.locator('.claim-tracks').first()).toContainText('Awaiting decision');
          await expect(page.getByRole('button', { name: 'Send appeal' })).toHaveCount(0);
          expect(await noSideScroll(page)).toBe(true);
          expect(await axe(page)).toEqual([]);
          await page.screenshot({
            path: info.outputPath('claims-appeal-phone.png'),
            fullPage: true,
          });

          // The first reviewer sees the appeal but is told another reviewer must decide.
          await page.setViewportSize({ width: 1440, height: 1000 });
          await page.request.post('/api/v1/auth/dev', {
            headers: { Origin: base },
            data: { userId: '00000000-0000-4000-8000-000000003502' },
          });
          await page.goto('/');
          await page.getByLabel('Queue').selectOption('appeals');
          await page.getByRole('button', { name: new RegExp(claim.reference) }).click();
          await expect(detail).toContainText('A different reviewer must decide the appeal.');
          await expect(detail.getByRole('button', { name: 'Record decision' })).toHaveCount(0);
        }),
      ),
    ),
  );
});
