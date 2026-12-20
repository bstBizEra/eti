import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Insurer workspace (ADR-034) on the desktop and phone projects. Cases, payments and
// decisions are synthetic; the insurer is the seeded demonstration Insurer A.
const flag = 'insurer.workspace';
const insurerTenantA = '00000000-0000-4000-8000-000000000201';
const operatorTenant = '00000000-0000-4000-8000-000000000102';
const origin = 'http://127.0.0.1:5182';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

async function api(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  return async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1' + path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
}

const specimen = (n: number) => ({
  name: `Specimen Insurer Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-INSWS-${n}-${Math.random().toString(16).slice(2, 8)}`,
});

/** Creates, submits and pays (synthetic) a case for insurer A as the signed-in account. */
async function paidCase(page: Page, kind: 'group' | 'individual') {
  const post = await api(page);
  const created = await post('/cases', {
    kind,
    destination: 'Synthetic insurer workspace trip',
    startDate: '2027-06-20',
    endDate: '2027-06-21',
    travellers: [specimen(1)],
    itinerary: [],
  });
  const submitted = await post(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: crypto.randomUUID(),
    attested: true,
  });
  const quote = (
    await post(`/cases/${created.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    })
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

test('with the flag off the insurer screen is the unchanged pre-review list', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Insurer A · demo portal' });
  await expect(page.getByRole('heading', { name: 'Insurer pre-review queue' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Insurer work queue' })).toHaveCount(0);
  const response = await page.request.get('/api/v1/insurer/workspace');
  expect(response.status()).toBe(404);
});

test('work queue: SLA, filters, split view, checked bind and endorsement decisions', async ({
  page,
}, info) => {
  await withTenantFlag(flag, insurerTenantA, () =>
    withTenantFlag(flag, operatorTenant, async () => {
      await page.goto('/');
      await page
        .getByLabel('Demonstration account')
        .selectOption({ label: 'Sone · tour operator' });
      await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
      const group = await paidCase(page, 'group');
      // A second case nobody answers, for the overdue check at the end.
      const waiting = await paidCase(page, 'group');

      await switchTo(page, 'Insurer A · demo portal');
      await expect(page.getByRole('heading', { name: 'Insurer work queue' })).toBeVisible();
      await expect(page.getByText(/Synthetic response target: 4 h/)).toBeVisible();
      // Audit G7: portfolio KPIs above the queue, aggregates only.
      const portfolio = page.getByTestId('insurer-portfolio');
      await expect(portfolio.getByRole('region', { name: 'Accepted policies' })).toBeVisible();
      await expect(portfolio.getByRole('region', { name: 'Loss ratio' })).toBeVisible();
      await expect(portfolio).toContainText('Waiting for a decision');
      const row = page.getByRole('button', { name: new RegExp(group.reference) });
      await expect(row).toBeVisible();
      // No TeleTour approval yet: the response clock has not started (UX test finding 4).
      await expect(row).toContainText('Waiting for TeleTour');
      await expect(row).toContainText('Starts when TeleTour approves the trip');
      await expect(page.locator('#main-content')).not.toContainText('Specimen Insurer Traveller');

      // Split view: the detail opens beside the list (desktop) or below it (phone).
      await row.click();
      const detail = page.getByRole('region', { name: 'Case detail' });
      await expect(detail.getByRole('heading', { name: group.reference })).toBeFocused();
      await expect(detail.getByText('Demonstration only.', { exact: false })).toBeVisible();
      // Trip facts the underwriter needs, without names or birth dates.
      const facts = detail.locator('.insurer-facts').first();
      await expect(facts).toContainText('Trip dates');
      await expect(facts).toContainText('Destination');
      await expect(facts).toContainText(/1 18 to 64/);
      await expect(facts).toContainText('Not submitted yet');
      const listBox = await page.getByRole('region', { name: 'Cases' }).boundingBox();
      const detailBox = await detail.boundingBox();
      if (info.project.name === 'desktop') expect(detailBox!.x).toBeGreaterThan(listBox!.x + 200);
      else expect(detailBox!.y).toBeGreaterThan(listBox!.y);
      expect(await axe(page)).toEqual([]);

      // Decline needs a reason before the check step.
      await detail.getByRole('radio', { name: 'Decline' }).check();
      await expect(detail.getByRole('button', { name: 'Review decision' })).toBeDisabled();
      await detail.getByRole('radio', { name: 'Accept' }).check();
      await detail.getByRole('button', { name: 'Review decision' }).click();
      const confirm = detail.getByRole('region', { name: 'Check before you submit' });
      await expect(confirm.getByText(group.reference)).toBeVisible();
      await expect(confirm.getByText('Bind · ePolicy version 1')).toBeVisible();
      await expect(confirm.locator('code.insurer-hash')).toHaveText(/^[0-9a-f]{64}$/);
      await expect(
        confirm.getByText('It is not a real bind and creates no coverage.', { exact: false }),
      ).toBeVisible();
      expect(await axe(page)).toEqual([]);
      if (info.project.name === 'mobile')
        await page.screenshot({
          path: info.outputPath('insurer-confirm-phone.png'),
          fullPage: true,
        });
      // A double click still records one decision (same request key).
      await confirm.getByRole('button', { name: 'Submit demonstration decision' }).dblclick();
      await expect(
        detail.getByText('Demonstration decision recorded: Accepted (demo)'),
      ).toBeVisible();
      await expect(detail.getByText('No cover is bound and no policy is issued.')).toBeVisible();

      // Decided cases leave the default Open filter and appear under Decided.
      await expect(
        page
          .getByRole('region', { name: 'Cases' })
          .getByRole('button', { name: new RegExp(group.reference) }),
      ).toHaveCount(0);
      await page.getByLabel('Show').selectOption('decided');
      await expect(
        page.getByRole('button', { name: new RegExp(`${group.reference}.*Accepted \\(demo\\)`) }),
      ).toBeVisible();

      // Endorsements: the agency asks twice; version 2 is superseded by version 3.
      await switchTo(page, 'Sone · tour operator');
      await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
      const post = await api(page);
      await post(`/cases/${group.id}/endorsements`, {
        travellers: [specimen(1), specimen(2)],
        idempotencyKey: crypto.randomUUID(),
      });
      await post(`/cases/${group.id}/endorsements`, {
        travellers: [specimen(1), specimen(2), specimen(3)],
        idempotencyKey: crypto.randomUUID(),
      });
      await switchTo(page, 'Insurer A · demo portal');
      await expect(page.getByRole('heading', { name: 'Insurer work queue' })).toBeVisible();
      await page.getByLabel('Request type').selectOption('endorse');
      await page.getByLabel('Show').selectOption('superseded');
      await page.getByLabel('Case reference').fill(group.reference);
      await page.getByRole('button', { name: new RegExp(`${group.reference}.*version 2`) }).click();
      await expect(detail.getByText('A newer version is in the queue')).toBeVisible();
      await expect(detail.getByRole('radio')).toHaveCount(0);
      await detail.getByRole('button', { name: 'Open version 3' }).click();
      await expect(detail.getByText('Endorsement · version 3')).toBeVisible();
      await expect(detail.getByText('Roster change: 1 → 3 travellers')).toBeVisible();
      await detail.getByRole('radio', { name: 'Refer · needs information' }).check();
      await detail.getByLabel('Reason (required)').fill('Synthetic: confirm the added guide');
      await detail.getByRole('button', { name: 'Review decision' }).click();
      await expect(
        detail.getByText('Endorsement · version 3', { exact: false }).last(),
      ).toBeVisible();
      await detail.getByRole('button', { name: 'Submit demonstration decision' }).click();
      await expect(
        detail.getByText('Demonstration decision recorded: Needs information (demo)'),
      ).toBeVisible();
      // A referral keeps the version open for a final decision.
      await expect(detail.getByRole('radio', { name: 'Accept' })).toBeVisible();

      // SLA: with a 1-minute synthetic target the open referral is answered late, and an
      // unanswered case is highlighted as overdue.
      await page.route('**/api/v1/insurer/workspace', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.slaMinutes = 1;
        // The clock starts once TeleTour approved the trip; pretend that was 3 hours ago.
        const ago = new Date(Date.now() - 3 * 3600_000).toISOString();
        body.items = body.items.map((item: { history: unknown[] }) =>
          item.history.length ? item : { ...item, receivedAt: ago, clockStartsAt: ago },
        );
        await route.fulfill({ response, json: body });
      });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Insurer work queue' })).toBeVisible();
      await page.getByLabel('Show').selectOption('overdue');
      const overdue = page.locator('.insurer-row.overdue', { hasText: waiting.reference });
      await expect(overdue).toBeVisible();
      await expect(overdue).toContainText('Overdue by');
      await expect(page.locator('.insurer-summary .overdue')).toBeVisible();
      expect(await axe(page)).toEqual([]);
      if (info.project.name === 'mobile')
        await page.screenshot({ path: info.outputPath('insurer-queue-phone.png'), fullPage: true });
      await page.unroute('**/api/v1/insurer/workspace');
    }),
  );
});

test('hospital network marks show as a demo label in the trip insurer’s finder', async ({
  page,
}, info) => {
  const facility = 'Synthetic Capital Hospital (sample)';
  const facilityName = new RegExp(facility.replace(/[()]/g, '\\$&'));
  await withTenantFlag(flag, insurerTenantA, () =>
    withTenantFlag(flag, travellerTenant, () =>
      withTenantFlag('traveller.app', travellerTenant, async (pool) => {
        await page.goto('/');
        await page
          .getByLabel('Demonstration account')
          .selectOption({ label: 'Insurer A · demo portal' });
        await page.getByRole('button', { name: 'Hospital network' }).click();
        await expect(
          page.getByRole('heading', { name: 'Demonstration hospital network' }),
        ).toBeVisible();
        const mark = page.getByRole('checkbox', { name: facilityName });
        if (await mark.isChecked()) await mark.uncheck();
        await mark.check();
        await expect(mark).toBeChecked();
        await page.getByLabel('Only facilities in the network').check();
        await expect(page.getByRole('checkbox', { name: facilityName })).toBeVisible();
        expect(await axe(page)).toEqual([]);
        if (info.project.name === 'mobile')
          await page.screenshot({
            path: info.outputPath('insurer-network-phone.png'),
            fullPage: true,
          });

        // The traveller with a paid trip insured by A sees the demo label, never "covered".
        await switchTo(page, 'Dao · unrelated traveller');
        await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
        await paidCase(page, 'individual');
        await page.goto('/app#hospitals');
        const card = page
          .getByRole('list', { name: 'Facilities' })
          .getByRole('listitem')
          .filter({ hasText: facility });
        await expect(card.getByText('In network (demo) · Placeholder insurer A')).toBeVisible();
        await expect(card.getByText('Confirm cover with your insurer')).toBeVisible();
        await expect(page.getByText(/^(covered|in network|insurer network)$/i)).toHaveCount(0);
        expect(await axe(page)).toEqual([]);

        // Unmark again so other journeys see the Phase 1 finder.
        await pool.query('DELETE FROM insurer_network_facilities WHERE insurer_tenant_id=$1', [
          insurerTenantA,
        ]);
      }),
    ),
  );
});
