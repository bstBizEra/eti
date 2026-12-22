import { test, expect, type Page } from '@playwright/test';
import { axe } from './page.fixture.js';
import { randomUUID } from 'node:crypto';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Replacing a paid ePolicy (ADR-103; scenario-test gap G2): a traveller fixes a name on a paid
// trip. The change opens from the trip page, the paid ePolicy stays in force while it is
// edited, and the new version is confirmed without a payment because the premium already
// paid covers it. Synthetic only: no payment provider, no real cover.

const origin = 'http://127.0.0.1:5182';

async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
  await expect.poll(async () => (await page.request.get('/api/v1/me')).ok()).toBe(true);
}
async function client(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  const send = async (method: 'post' | 'put' | 'get', path: string, data?: unknown) => {
    const response = await page.request[method]('/api/v1' + path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  return send;
}

test('traveller fixes a name on a paid trip: the ePolicy is replaced at no cost', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, () =>
    withTenantFlag('bind.delegated', travellerTenant, async () => {
      await signIn(page, 'Dao · unrelated traveller');
      const send = await client(page);
      const start = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const created = await send('post', '/cases', {
        kind: 'individual',
        destination: 'Luang Prabang',
        startDate: start,
        endDate: start,
        travellers: [
          {
            name: 'Specimen Misspelt Name',
            nationality: 'LA',
            birthDate: '1990-01-01',
            documentNumber: `TEST-CHG-${randomUUID().slice(0, 6)}`,
          },
        ],
        itinerary: [],
      });
      await send('post', `/cases/${created.id}/submit`, {
        expectedVersion: created.version,
        idempotencyKey: randomUUID(),
        attested: true,
      });
      const quote = (
        await send('post', `/cases/${created.id}/quotes`, {
          productId: 'gold-demo',
          insurerId: 'demo-a',
        })
      ).quotes[0];
      await send('post', `/quotes/${quote.id}/accept`, {
        termsVersion: quote.termsVersion,
        accepted: true,
      });
      const payment = await send('post', `/quotes/${quote.id}/payment`, {
        idempotencyKey: randomUUID(),
        method: 'lao_qr',
      });
      await send('post', `/payments/${payment.id}/simulate`, { outcome: 'success' });

      // The paid trip offers the change from its trip step.
      await page.goto(`/app#case/${created.id}`);
      await page.getByRole('button', { name: /Step 1 · Trip details/ }).click();
      await page.getByRole('button', { name: 'Change travellers or fix a name' }).click();
      await expect(page.getByText('You are changing a paid ePolicy')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Discard the change' })).toBeVisible();
      expect(await axe(page)).toEqual([]);

      // The name is corrected and the new version submitted and quoted (API, as the editor
      // and checkout are covered by their own journeys).
      const draft = await send('get', `/cases/${created.id}`);
      const saved = await send('put', `/cases/${created.id}`, {
        expectedVersion: draft.version,
        payload: {
          ...draft.payload,
          travellers: [{ ...draft.payload.travellers[0], name: 'Specimen Corrected Name' }],
        },
      });
      await send('post', `/cases/${created.id}/submit`, {
        expectedVersion: saved.version,
        idempotencyKey: randomUUID(),
        attested: true,
      });
      const quote2 = (
        await send('post', `/cases/${created.id}/quotes`, {
          productId: 'gold-demo',
          insurerId: 'demo-a',
        })
      ).quotes[0];
      await send('post', `/quotes/${quote2.id}/accept`, {
        termsVersion: quote2.termsVersion,
        accepted: true,
      });

      await page.reload();
      await expect(page.getByText('Already paid on the earlier version')).toBeVisible();
      await expect(page.getByText('To pay for this change').first()).toBeVisible();
      // The full premium is named once; the amount to pay now has its own name.
      await expect(page.getByText('Total illustrative premium')).toHaveCount(1);
      await page.getByRole('button', { name: 'Confirm the change', exact: true }).click();
      await expect(
        page.getByText(
          'This ePolicy replaced an earlier version. The earlier ePolicy is marked Replaced and its QR no longer confirms cover.',
        ),
      ).toBeVisible();
      await expect(page.getByText('You are changing a paid ePolicy')).toHaveCount(0);
      // The opened ePolicy step fades its badges in; check contrast once they settle.
      await page.waitForFunction(() =>
        document.getAnimations().every((a) => a.playState !== 'running'),
      );
      expect(await axe(page)).toEqual([]);

      // G9: buy again opens a new draft for the same traveller; the paid trip stays as it is.
      // The box fits its text: its line never becomes a tall empty column.
      expect((await page.locator('.buy-again').boundingBox())!.height).toBeLessThan(260);
      await page.getByRole('button', { name: 'Buy again', exact: true }).click();
      await expect(page).not.toHaveURL(new RegExp(created.id));
      await expect(page).toHaveURL(/#case\//);
      const copyId = new URL(page.url()).hash.slice('#case/'.length);
      const copy = await send('get', `/cases/${copyId}`);
      expect(copy.status).toBe('DRAFT');
      expect(copy.payload.travellers.map((p: { name: string }) => p.name)).toEqual([
        'Specimen Corrected Name',
      ]);
      await expect(page.getByRole('button', { name: 'Buy again', exact: true })).toHaveCount(0);
      if (info.project.name === 'mobile')
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
    }),
  );
});
