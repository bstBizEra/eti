import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Agency workspace (ADR-035) on the desktop and phone projects. Cases, payments, insurer
// answers and commission figures are synthetic; the agency is the seeded operator (Sone)
// and the insurer is the seeded demonstration Insurer A.
const flag = 'agency.workspace';
const insurerTenantA = '00000000-0000-4000-8000-000000000201';
const operatorTenant = '00000000-0000-4000-8000-000000000102';
const origin = 'http://127.0.0.1:5182';

async function axe(page: Page) {
  // Let finite animations finish so contrast is measured on the settled screen.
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

async function api(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  return {
    post: async (path: string, data: unknown) => {
      const response = await page.request.post('/api/v1' + path, { headers, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    },
    get: async (path: string) => {
      const response = await page.request.get('/api/v1' + path, { headers });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    },
  };
}

const specimen = (n: number) => ({
  name: `Specimen Agency Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-AGYWS-${n}-${Math.random().toString(16).slice(2, 8)}`,
});

/** Creates, submits and pays (synthetic) a group case for insurer A as the signed-in agency. */
async function paidGroup(page: Page) {
  const { post } = await api(page);
  const created = await post('/cases', {
    kind: 'group',
    destination: 'Synthetic agency workspace trip',
    startDate: '2027-06-20',
    endDate: '2027-06-21',
    travellers: [specimen(1), specimen(2)],
    itinerary: [],
    companyLicence: { number: 'TEST-AGENCY-LIC', expiresOn: '2027-06-30' },
  });
  const submitted = await post(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: crypto.randomUUID(),
    attested: true,
  });
  const quote = (
    await post(`/cases/${created.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' })
  ).quotes[0];
  await post(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
  const payment = await post(`/quotes/${quote.id}/payment`, {
    idempotencyKey: crypto.randomUUID(),
    method: 'card',
  });
  await post(`/payments/${payment.id}/simulate`, { outcome: 'success' });
  return submitted as { id: string; reference: string };
}

async function switchTo(page: Page, label: string) {
  await page.getByLabel('Switch demonstration account').selectOption({ label });
}

/** As insurer A, accepts the newest open version of a case (synthetic decision). */
async function insurerAccepts(page: Page, reference: string) {
  await switchTo(page, 'Insurer A · demo portal');
  await expect(page.getByRole('heading', { name: 'Insurer work queue' })).toBeVisible();
  const { get, post } = await api(page);
  const queue = await get('/insurer/workspace');
  const item = queue.items
    .filter(
      (i: { caseReference: string; current: boolean }) =>
        i.caseReference === reference && i.current,
    )
    .sort((a: { setVersion: number }, b: { setVersion: number }) => b.setVersion - a.setVersion)[0];
  await post('/insurer/workspace/decisions', {
    taskId: item.taskId,
    setVersion: item.setVersion,
    insuredHash: item.insuredHash,
    outcome: 'accept',
    reason: '',
    idempotencyKey: crypto.randomUUID(),
  });
  await switchTo(page, 'Sone · tour operator');
  await expect(page.getByRole('heading', { name: 'Agency home' })).toBeVisible();
}

test('with the flag off the agency keeps the unchanged travel desk', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Agency home' })).toHaveCount(0);
  expect((await page.request.get('/api/v1/agency/workspace')).status()).toBe(404);
});

test('agency home, roster change request and applying an accepted change', async ({
  page,
}, info) => {
  await withTenantFlag('insurer.workspace', insurerTenantA, () =>
    withTenantFlag(flag, operatorTenant, async () => {
      await page.goto('/');
      await page
        .getByLabel('Demonstration account')
        .selectOption({ label: 'Sone · tour operator' });
      await expect(page.getByRole('heading', { name: 'Agency home' })).toBeVisible();
      const group = await paidGroup(page);
      await insurerAccepts(page, group.reference);

      // Home: stage counts, the case with its stage and roster state, licence and commission.
      await expect(page.getByRole('heading', { name: 'Agency home' })).toBeVisible();
      const row = page.locator('.agency-case', { hasText: group.reference });
      await expect(row).toContainText('Insurer decision (demo)');
      await expect(row).toContainText('Roster locked with the submitted version');
      await expect(
        page.getByRole('button', { name: /Insurer decision \(demo\)/, pressed: false }),
      ).toBeVisible();
      await expect(page.getByText('Demonstration · no money moves · rates PENDING')).toBeVisible();
      await expect(page.getByText('Recorded · not verified')).toBeVisible();
      await expect(page.getByText(/^(verified|licence verified|commission paid)$/i)).toHaveCount(0);
      // Stage filter.
      await page.getByRole('button', { name: /Draft/ }).first().click();
      await expect(page.locator('.agency-case', { hasText: group.reference })).toHaveCount(0);
      await page.getByRole('button', { name: /Insurer decision \(demo\)/ }).click();
      await expect(row).toBeVisible();
      expect(await axe(page)).toEqual([]);
      if (info.project.name === 'mobile')
        await page.screenshot({ path: info.outputPath('agency-home-phone.png'), fullPage: true });

      // Ask for a roster change: keep both travellers and add one in the shared roster
      // editor (M1), which says what an added row still needs (M2).
      await row
        .getByRole('link', { name: new RegExp(`Roster changes ${group.reference}`) })
        .click();
      await expect(page.getByRole('heading', { name: 'Roster changes' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Ask for a roster change' })).toBeVisible();
      const added = specimen(3);
      const send = page.getByRole('button', { name: 'Send change to the insurer' });
      await page.getByRole('button', { name: 'Add traveller' }).click();
      await expect(page.getByLabel('Full name 1')).toBeFocused();
      await page.getByLabel('Full name 1').fill(added.name);
      await expect(
        page.getByText('Date of birth: Use a valid date in YYYY-MM-DD format.'),
      ).toBeVisible();
      await expect(page.getByLabel('Date of birth 1')).toHaveAttribute('aria-invalid', 'true');
      await expect(send).toBeDisabled();
      await page.getByLabel('Date of birth 1').fill(added.birthDate);
      await page.getByLabel('Travel document number 1').fill(added.documentNumber);
      await expect(page.getByText('Date of birth: Use a valid date')).toHaveCount(0);
      await expect(page.getByText('Proposed roster: 3 travellers (now 2)')).toBeVisible();
      await send.click();
      await expect(page.getByText('Change sent to the insurer (demonstration).')).toBeVisible();
      const request = page.locator('.agency-request', { hasText: 'Change version 2' });
      await expect(request).toContainText('Awaiting insurer');
      await expect(request).toContainText(`Added: ${added.name}`);
      expect(await axe(page)).toEqual([]);

      // The insurer accepts it (synthetic); the agency applies it after a check step.
      await insurerAccepts(page, group.reference);
      await page.evaluate((id) => (location.hash = 'agency/' + id), group.id);
      await expect(request).toContainText('Accepted (demo)');
      await request.getByRole('button', { name: 'Apply accepted change' }).click();
      const check = page.getByRole('region', { name: 'Check before you apply' });
      await expect(check.getByRole('heading', { name: 'Check before you apply' })).toBeFocused();
      await expect(check.locator('code.agency-hash')).toHaveText(/^[0-9a-f]{64}$/);
      await expect(check).toContainText('are not reused');
      expect(await axe(page)).toEqual([]);
      await check.getByRole('button', { name: 'Apply as new version' }).dblclick();
      await expect(
        page.getByText(/Change applied \(demonstration\) as case version \d+/),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Next steps for the new version' }),
      ).toBeVisible();
      await expect(request).toContainText('Applied');
      await expect(
        page.getByText('This roster was changed by an applied endorsement.', { exact: false }),
      ).toBeVisible();
      expect(await axe(page)).toEqual([]);
      if (info.project.name === 'mobile')
        await page.screenshot({
          path: info.outputPath('agency-applied-phone.png'),
          fullPage: true,
        });

      // Home shows the new version needs a TeleTour review; the case left the paid stages.
      await page.getByRole('link', { name: 'Agency home' }).first().click();
      const amended = page.locator('.agency-case', { hasText: group.reference });
      await expect(amended).toContainText('Roster changed · new TeleTour review needed');
      await expect(amended).toContainText('Submitted');
      await expect(amended).toContainText('3 travellers');

      // Lao at 320px: no sideways scrolling, Lao body text, still axe clean.
      await page.setViewportSize({ width: 320, height: 800 });
      await page.getByRole('button', { name: /Switch language/ }).click();
      await expect(page.getByRole('heading', { name: 'ໜ້າຫຼັກບໍລິສັດທ່ອງທ່ຽວ' })).toBeVisible();
      await expect(page.getByText('ສາທິດ · ບໍ່ມີການໂອນເງິນ · ອັດຕາລໍຖ້າຕັດສິນ')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(await axe(page)).toEqual([]);
      if (info.project.name === 'mobile')
        await page.screenshot({ path: info.outputPath('agency-home-lao-320.png'), fullPage: true });
      await page.getByRole('button', { name: /Switch language/ }).click();
    }),
  );
});
