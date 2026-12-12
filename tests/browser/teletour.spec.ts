import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { withTenantFlag } from './flags.fixture.js';

// TeleTour contract upgrade (ADR-036, `teletour.v2`). Desktop: the tourism officer returns a
// version with a field comment, then security approves the next one. Phone: the agency sees
// the pinned comments, passes the readiness checklist, submits v2 and opens the printable
// demonstration contract. All data is synthetic; nothing here is a permit or coverage.
const agencyTenant = '00000000-0000-4000-8000-000000000102';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const origin = 'http://127.0.0.1:5182';
const catalog = JSON.parse(readFileSync('public/reference/border-access.json', 'utf8')) as {
  version: string;
  checkpoints: {
    id: number;
    name_lo: string;
    name_en: string;
    crossing_type: string;
    province_en: string;
  }[];
};
const boten = catalog.checkpoints.find((row) => row.id === 20)!;
const exitBorder = {
  catalogVersion: catalog.version,
  id: '20',
  lo: boten.name_lo,
  en: boten.name_en,
  crossingType: boten.crossing_type,
  province: boten.province_en,
};
const future = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const start = future(30),
  end = future(31);

type Api = { ctx: APIRequestContext; csrf: string };
async function signIn(userId: string): Promise<Api> {
  const ctx = await request.newContext({ baseURL: origin });
  const login = await ctx.post('/api/v1/auth/dev', {
    headers: { Origin: origin },
    data: { userId },
  });
  expect(login.ok(), await login.text()).toBe(true);
  const me = await (await ctx.get('/api/v1/me')).json();
  return { ctx, csrf: me.csrf };
}
async function call(a: Api, path: string, data: unknown) {
  const response = await a.ctx.post('/api/v1' + path, {
    headers: { Origin: origin, 'X-CSRF-Token': a.csrf },
    data,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
type Case = {
  id: string;
  reference: string;
  payload: { travellers: { membershipId: string }[] } & Record<string, unknown>;
  tour: { snapshotId: string; snapshotHash: string; version: number } | null;
};
const tourPayload = (c: Case) => ({
  ...c.payload,
  entryPoint: 'Wattay airport',
  exitPoint: boten.name_en,
  exitBorder,
  companyLicence: { number: 'TEST-COMPANY', expiresOn: future(400) },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: future(400) },
  vehicles: [
    {
      number: 'TEST-BUS',
      expiresOn: future(400),
      capacity: 10,
      travellerIds: c.payload.travellers.map((row) => row.membershipId),
    },
  ],
  itinerary: [start, end].map((date) => ({
    date,
    route: 'Vientiane to Luang Prabang',
    meals: 'Lunch',
    stay: 'Guesthouse',
    shopping: 'None',
  })),
});
async function submittedGroup(agency: Api, name: string): Promise<Case> {
  const created: Case = await call(agency, '/cases', {
    kind: 'group',
    destination: name,
    startDate: start,
    endDate: end,
    travellers: [
      {
        name: 'Specimen Group Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TT-' + randomUUID().slice(0, 8),
      },
    ],
    itinerary: [],
  });
  return call(agency, `/cases/${created.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    passportValidityDeclared: true,
    payload: tourPayload(created),
  });
}
async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

test('officer desk: SLA, field-level return and stage-ordered approval', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Officer desk journey runs at desktop width.');
  await withTenantFlag('teletour.v2', agencyTenant, async () => {
    const agency = await signIn(seeded(2));
    const c = await submittedGroup(agency, 'TeleTour officer journey');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Kham · security reviewer' });
    await expect(page.getByRole('heading', { name: 'Security review desk' })).toBeVisible();
    await page.getByLabel('Case reference').fill(c.reference);
    await page.getByRole('button', { name: 'Find assigned case' }).click();
    const row = page.getByRole('button').filter({ hasText: c.reference });
    await expect(row).toContainText('Waiting for the earlier stage');
    await row.click();
    await expect(
      page.getByText(
        'Waiting for the earlier stage to complete. You cannot decide this stage yet.',
      ),
    ).toBeVisible();

    await page
      .getByLabel('Switch demonstration account')
      .selectOption({ label: 'Noy · tourism reviewer' });
    await expect(page.getByRole('heading', { name: 'Tourism review desk' })).toBeVisible();
    await page.getByLabel('Case reference').fill(c.reference);
    await page.getByRole('button', { name: 'Find assigned case' }).click();
    await expect(page.getByRole('button').filter({ hasText: c.reference })).toContainText(/Due in/);
    await page.getByRole('button').filter({ hasText: c.reference }).click();
    await expect(page.locator('.decision-panel .teletour-sla')).toContainText(
      'Tourism · target 72 h',
    );
    await page.getByRole('radio', { name: /^Request correction/ }).check();
    await page.getByLabel('Reason', { exact: true }).fill('Synthetic correction: guide licence.');
    await expect(page.getByRole('button', { name: 'Review decision' })).toBeDisabled();
    await page.getByRole('button', { name: 'Add field comment' }).click();
    await page.getByLabel('Field 1').selectOption('guideLicence');
    await page.getByLabel('Comment 1').fill('Guide licence reference does not match the register.');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('officer-return.png'), fullPage: true });
    await page.getByRole('button', { name: 'Review decision' }).click();
    await expect(page.locator('.decision-confirm')).toContainText(
      'Guide licence reference does not match the register.',
    );
    await page.getByRole('button', { name: /^Record decision for version 1/ }).click();
    await expect(
      page.getByText('An immutable decision has been recorded for this stage.'),
    ).toBeVisible();
    await expect(page.locator('.teletour-comments')).toContainText('Guide licence');

    // The agency corrects and submits v2 (API); tourism approves; security records the last stage.
    const v2: Case = await call(agency, `/cases/${c.id}/teletour`, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      attested: true,
      passportValidityDeclared: true,
      payload: tourPayload(c),
    });
    const tourism = await signIn(seeded(3));
    await call(tourism, `/reviews/${v2.tour!.snapshotId}/decisions`, {
      snapshotHash: v2.tour!.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic tourism approval',
    });
    await page
      .getByLabel('Switch demonstration account')
      .selectOption({ label: 'Kham · security reviewer' });
    await page.getByLabel('Case reference').fill(c.reference);
    await page.getByRole('button', { name: 'Find assigned case' }).click();
    await page.getByRole('button').filter({ hasText: 'v2' }).click();
    await page.getByRole('radio', { name: /^Approve demonstration/ }).check();
    await page.getByLabel('Reason', { exact: true }).fill('Synthetic security approval.');
    await page.getByRole('button', { name: 'Review decision' }).click();
    await page.getByRole('button', { name: /^Record decision for version 2/ }).click();
    await expect(
      page.getByText('An immutable decision has been recorded for this stage.'),
    ).toBeVisible();
    await tourism.ctx.dispose();
    await agency.ctx.dispose();
  });
});

test('agency on a phone: pinned comments, readiness checklist, v2 and demo contract', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Agency correction journey runs at phone width.');
  await withTenantFlag('teletour.v2', agencyTenant, async () => {
    const agency = await signIn(seeded(2));
    const c = await submittedGroup(agency, 'TeleTour phone journey');
    const tourism = await signIn(seeded(3));
    await call(tourism, `/reviews/${c.tour!.snapshotId}/decisions`, {
      snapshotHash: c.tour!.snapshotHash,
      outcome: 'RETURNED',
      reason: 'Synthetic correction request',
      fieldComments: [
        { field: 'guideLicence', comment: 'Guide licence reference does not match the register.' },
      ],
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
    await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
    await page.goto('/#tour/' + c.id);
    const requested = page.getByRole('region', { name: 'Correction requested on these fields' });
    await expect(requested).toContainText('Guide licence');
    await expect(page.locator('.field-note')).toContainText(
      'Guide licence reference does not match the register.',
    );
    const history = page.getByRole('region', { name: 'Submitted versions' });
    await expect(history.getByRole('listitem').first()).toContainText('Version 1');
    await expect(history.getByRole('listitem').first()).toContainText('Correction requested');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('agency-returned.png'), fullPage: true });

    // L4 (7 Dec retest): an empty day field is listed in a summary with a jump to the field.
    const firstDay = page.locator('fieldset.itinerary-day').first();
    const route = firstDay.getByLabel('Route');
    const saved = await route.inputValue();
    await route.fill('');
    await page.getByRole('button', { name: 'Review TeleTour version' }).click();
    const summary = page.getByRole('alert').filter({ hasText: 'required field is empty' });
    await expect(summary).toBeVisible();
    await expect(summary.getByRole('button')).toHaveCount(1);
    await expect(summary.getByRole('button')).toContainText('Route');
    await summary.getByRole('button').click();
    await expect(route).toBeFocused();
    expect(await axe(page)).toEqual([]);
    await route.fill(saved || 'Vientiane city tour');
    await expect(summary).toHaveCount(0);
    await page.getByRole('button', { name: 'Review TeleTour version' }).click();
    const checklist = page.getByRole('list', { name: 'Readiness checklist' });
    await expect(
      checklist.getByRole('listitem').filter({ hasText: 'Passports valid' }),
    ).toContainText('Blocks submit');
    await expect(
      checklist.getByRole('listitem').filter({ hasText: 'Group insurance' }),
    ).toContainText('Advisory');
    const submit = page.getByRole('button', { name: /Confirm and submit version/ });
    await expect(submit).toBeDisabled();
    await page.getByLabel(/I confirm every traveller’s passport is valid/).check();
    await expect(
      checklist.getByRole('listitem').filter({ hasText: 'Passports valid' }),
    ).toContainText('Ready');
    await expect(submit).toBeEnabled();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('agency-readiness.png'), fullPage: true });
    await submit.click();
    await expect(history.getByRole('listitem').first()).toContainText('Version 2');
    await expect(history.getByRole('listitem').nth(1)).toContainText('Version 1');

    // Both stages approve v2 (API); the demonstration contract becomes available.
    const detail: Case = await (await agency.ctx.get(`/api/v1/cases/${c.id}`)).json();
    await call(tourism, `/reviews/${detail.tour!.snapshotId}/decisions`, {
      snapshotHash: detail.tour!.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic tourism approval',
    });
    const security = await signIn(seeded(4));
    await call(security, `/reviews/${detail.tour!.snapshotId}/decisions`, {
      snapshotHash: detail.tour!.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic security approval',
    });
    await page.reload();
    await page.getByRole('link', { name: /Open demonstration contract/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^DEMO-TT-.+-V2$/ })).toBeVisible();
    await expect(
      page.getByText('DEMONSTRATION · NOT A GOVERNMENT PERMIT · NO INSURANCE COVERAGE'),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Contract reference QR (demonstration)' }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Verification QR for Specimen Group Traveller' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('agency-contract.png'), fullPage: true });

    // The agency inbox has the demonstration notifications.
    const inbox = await (await agency.ctx.get('/api/v1/notifications?limit=50')).json();
    const kinds = inbox.items
      .filter((n: { params: { reference?: string } }) => n.params.reference === c.reference)
      .map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['teletour.returned', 'teletour.approved']));
    for (const a of [agency, tourism, security]) await a.ctx.dispose();
  });
});

test('N4: an empty daily plan keeps Review active and says to generate the days', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'One width is enough for this check.');
  const agency = await signIn(seeded(2));
  const created: Case = await call(agency, '/cases', {
    kind: 'group',
    destination: 'TeleTour empty plan',
    startDate: start,
    endDate: end,
    travellers: [
      {
        name: 'Specimen Group Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TT-' + randomUUID().slice(0, 8),
      },
    ],
    itinerary: [],
  });
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Sone · tour operator' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await page.goto('/#tour/' + created.id);
  const tour = page.locator('#teletour');
  const review = tour.getByRole('button', { name: 'Review TeleTour version' });
  const generate = tour.getByRole('button', { name: 'Generate days', exact: true });
  // Before: greyed out with no reason. Now: active, with the reason beside it.
  await expect(review).toBeEnabled();
  await expect(tour.locator('#tour-plan-hint')).toHaveText(
    'Daily travel plan: 0 / 2 days. Press Generate days to add one plan per travel day.',
  );
  await review.click();
  const summary = tour.getByRole('alert').filter({ hasText: 'required' });
  const planItem = summary.getByRole('button', {
    name: 'Daily travel plan · press Generate days',
  });
  await expect(planItem).toBeVisible();
  await expect(tour.getByRole('heading', { name: /^Review TeleTour version \d/ })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  await planItem.click();
  await expect(generate).toBeFocused();
  await generate.click();
  await expect(planItem).toHaveCount(0);
  await expect(tour.locator('#tour-plan-hint')).toHaveCount(0);
  await expect(tour.locator('fieldset.itinerary-day')).toHaveCount(2);
});
