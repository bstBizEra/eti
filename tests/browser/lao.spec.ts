// Phase 0 quality gate: Lao rendering. Platform-independent checks (no pixel baselines,
// because font rasterisation differs between machines and CI runners). With Lao selected,
// each main screen is checked at the project's width (desktop 1440px, phone 390px) and at a
// 320px reflow width for:
//   1. untranslated English left on screen (text nodes, accessible names, placeholders);
//   2. Lao text rendered by the bundled Noto Sans Lao web font, not a fallback (no tofu);
//   3. no clipped text, no horizontal page scroll, the 12px Lao size floor outside the heroes
//      and lang="lo" around Lao text (the minimum Lao line height is reported: no token exists);
// plus focused ARIA snapshots of three Lao screens so wording changes are reviewed.
// Lao wording in src/i18n.ts is a draft pending review by a Lao speaker; this gate checks
// that Lao is shown and rendered, not that the wording is correct.
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { withTenantFlag } from './flags.fixture.js';

const LAO = /[\u0e80-\u0eff]/; // Lao Unicode block

// Text that may stay in Latin script in Lao mode. Keep this list small and explained.
const ALLOWED: RegExp[] = [
  /^(?:Anousone · eTravel admin|eTravel operations)$/g, // seeded admin account and tenant (data)
  /\beTravel(?: Insurance)?\b/g, // product brand
  /\bET-\d{4}-[0-9A-FX]{8}\b/g, // case reference codes (server/platform.ts) and their placeholder
  /\bET-LEGACY-(?:DESKTOP|MOBILE)\b/g, // references seeded by tests/browser/legacy.fixture.ts
  /\b[0-9a-f]{64}\b/g, // SHA-256 snapshot digests shown for verification
  /\bproposed-\d{4}-\d{2}-\d{2}\b/g, // terms/rate version identifier
  /\b(?:LAK|USD|THB|CNY)\b/g, // ISO 4217 currency codes beside amounts (indicative ones: ADR-071)
  /\bSOS\b/g, // international emergency term used as the menu label
  /\bTeleTour\b/g, // product name of the tour contract service, kept in i18n.ts Lao wording
  /\bQR\b/g, // QR code, written in Latin in Lao usage
  /\b(?:CSV|XLSX)\b/g, // file format names
  /\bTEST-\d+\b/g, // example synthetic document number in a hint
  /^@placeholder: name,nationality,birthDate,documentNumber$/g, // literal CSV header format
  /^LA$/g, // ISO country code of the synthetic traveller's nationality
  / \([A-Z]{2}\)$/g, // ISO code after a country name, e.g. ລາວ (LA) (finding 12)
];

// Records and labels the API returns (case destinations, names, references, tenants) are
// data, not interface text, so they are collected from /api/v1 responses and ignored. Keys
// that carry codes the interface should translate stay checked.
const CODE_KEYS = new Set([
  'role',
  'status',
  'kind',
  'state',
  'outcome',
  'action',
  'code',
  'message',
]);
const apiData = new WeakMap<Page, { strings: Set<string>; pending: Promise<void>[] }>();

function collectStrings(value: unknown, into: Set<string>, key = '') {
  if (typeof value === 'string') {
    if (!CODE_KEYS.has(key) && /[A-Za-z]{2,}/.test(value) && value.length < 200)
      into.add(value.trim());
  } else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, into, key));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) collectStrings(v, into, k);
}

// Synthetic data that the seed or this test writes; it is data, not interface text.
const SYNTHETIC_DATA = [
  'Mali · traveller',
  'Sone · tour operator',
  'Noy · tourism reviewer',
  'Bounmy · province officer',
  'Phonsavanh · district officer',
  'Anousone',
  'Individual workspace', // tenant names from the seed
  'Mekong Journeys',
  'Tourism review workspace',
  'Louangphabang (Luang Prabang)',
  'Mali',
  'Sone',
  'Noy',
  'Bounmy',
  'Lao Gate Synthetic Traveller',
  'Lao gate synthetic trip',
  'Vientiane to Luang Prabang',
  'Wattay airport',
  'Friendship Bridge',
  'Guesthouse',
  'Lunch',
  'None', // itinerary shopping value written by this test
  'Legacy upgrade desktop', // tests/browser/legacy.fixture.ts
  'Legacy upgrade mobile',
];

// KNOWN GAPS, PENDING a Lao speaker (3 December 2026). These English strings are still shown
// in Lao mode. They are listed, not translated, so a reviewer can supply approved wording;
// remove an entry once src/i18n.ts covers it. A new untranslated string fails the gate.
const KNOWN_GAPS: RegExp[] = [
  /\bBorder of Access\b/g, // "Planned entry · Border of Access" label suffix (references.tsx)
  /\bcheckpoint detail\b/g, // "Planned entry checkpoint detail" label suffix (references.tsx)
  /\b(?:Gold|Platinum)\b/g, // package tier names; Lao naming not decided
  /^@aria-label: Switch language: (?:English|EN \(English\))$/g, // language toggle accessible name
  /^@title: Lao wording is a draft pending review by a Lao speaker$/g, // toggle tooltip
  /^English$/g, // toggle label names the other language in that language, by design
  /^EN$/g, // gov portal toggle: short label for the other language, by design
  /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}\b/g, // en-GB dates (lib.ts)
  / · (?:customer|preparer|submitter|tourism|security|insurer)$/g, // role code in workspace picker
  /^@aria-label: Remove traveller \d+$/g, // Applications.tsx builds it without t()
  /^· Estimated total\b/g, // Applications.tsx builds it without t(); i18n.ts has a key
  /^No insurer is pre-selected\. A–E are placeholders .*approved\.$/g, // no i18n.ts entry
  /^(?:Approve demonstration|Request correction|Reject submission)$/g, // Reviews.tsx, no t()
  /^(?:Moves|Completes|Returns|Ends) this version\b.*\.$/g, // Reviews.tsx consequences, no t()
  /^(?:Government|Phase \d)$/g, // planned portal name and phase (PlannedPortal.tsx)
  /^(?:National|Province|District|Checkpoint)$/g, // planned portal scope labels, no i18n.ts entry
];

// KNOWN GAP (3 December 2026): these screens render Lao inside the document's lang="en"
// (no lang="lo" on their root), so assistive technology may read Lao with an English voice
// (WCAG 3.1.2). The signed-in shell sets lang and is held to it; remove an entry once fixed.
const LANG_GAP_SCREENS = new Set(['welcome', 'planned portal']);

type Finding = { screen: string; text: string };

async function setLao(page: Page) {
  const data = { strings: new Set<string>(), pending: [] as Promise<void>[] };
  apiData.set(page, data);
  page.on('response', (response) => {
    if (!response.url().includes('/api/v1/')) return;
    if (!response.headers()['content-type']?.includes('json')) return;
    data.pending.push(
      response
        .json()
        .then((body) => collectStrings(body, data.strings))
        .catch(() => undefined),
    );
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('etravel.lang', 'lo');
    } catch {
      // Storage blocked: the gate then fails on the first untranslated screen.
    }
  });
}

/** Visible text nodes, accessible names and placeholders on the page. */
const collectText = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && el.getClientRects().length > 0;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n: Node | null; (n = walker.nextNode());) {
      const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      const el = n.parentElement;
      if (!text || !el || el.closest('script,style,option,noscript') || !shown(el)) continue;
      out.push(text);
    }
    for (const el of document.querySelectorAll('[aria-label],[placeholder],[title],img[alt]')) {
      if (!shown(el)) continue;
      for (const name of ['aria-label', 'placeholder', 'title', 'alt']) {
        const value = el.getAttribute(name)?.replace(/\s+/g, ' ').trim();
        if (value) out.push(`@${name}: ${value}`);
      }
    }
    for (const select of document.querySelectorAll('select'))
      if (shown(select) && select.selectedOptions[0])
        out.push((select.selectedOptions[0].textContent ?? '').trim());
    return out;
  });

function untranslated(texts: string[], fromApi: Set<string>) {
  // Whole-word matches of data values of three or more characters, longest first.
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const values = new Set([...SYNTHETIC_DATA, ...fromApi]);
  const data = [...values]
    .filter((value) => value.length >= 3)
    .sort((a, b) => b.length - a.length)
    .map((value) => new RegExp(`(?<![A-Za-z])${escape(value)}(?![A-Za-z])`, 'g'));
  const left: string[] = [];
  for (const original of texts) {
    // A text that is exactly one data value, such as a trip named "Full-size QR paging". The
    // allowed words below would otherwise cut "QR" out and leave the rest unmatched.
    if (values.has(original)) continue;
    let text = original;
    // Allowed and known-gap patterns first, so a data value cannot hide part of a gap.
    for (const pattern of [...ALLOWED, ...KNOWN_GAPS]) text = text.replace(pattern, ' ');
    for (const pattern of data) text = text.replace(pattern, ' ');
    // Latin words of two or more letters remain: interface English that was not translated.
    if (/[A-Za-z]{2,}/.test(text.replace(/^@[a-z-]+: /, ''))) left.push(original);
  }
  return [...new Set(left)];
}

/** Lao fonts actually used by the renderer, per Lao text element (Chromium DevTools protocol). */
async function laoPlatformFonts(page: Page) {
  const count = await page.evaluate((pattern) => {
    const lao = new RegExp(pattern);
    let index = 0;
    for (const el of document.querySelectorAll('body *')) {
      const own = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent)
        .join('');
      // checkVisibility: content of a closed <details> keeps boxes but paints no glyphs.
      if (lao.test(own) && el.getClientRects().length && el.checkVisibility() && index < 60)
        el.setAttribute('data-lao-probe', String(index++));
    }
    return index;
  }, LAO.source);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
    nodeId: root.nodeId,
    selector: '[data-lao-probe]',
  });
  const result: { text: string; fonts: { familyName: string; isCustomFont: boolean }[] }[] = [];
  for (const nodeId of nodeIds) {
    try {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId });
      result.push({ text: outerHTML.replace(/<[^>]+>/g, '').slice(0, 60), fonts });
    } catch {
      // The element re-rendered after it was marked; the remaining elements are still checked.
    }
  }
  await cdp.detach();
  await page.evaluate(() =>
    document
      .querySelectorAll('[data-lao-probe]')
      .forEach((el) => el.removeAttribute('data-lao-probe')),
  );
  return { count, result };
}

// DESIGN.md 12px Floor Rule: the journey hero and welcome hero keep their original sizes at
// the user's request (a recorded open item), so their text is reported, not failed.
const HERO = '.journey-hero, .welcome-top, .welcome-grid:not(.single) > section:first-child';

/** Clipped text, horizontal page scroll, Lao size floor; line height and lang are reported. */
const layoutProblems = (page: Page) =>
  page.evaluate(
    ({ pattern, hero }) => {
      const lao = new RegExp(pattern);
      const problems: string[] = [];
      const notes: string[] = [];
      const missingLang: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth)
        problems.push(
          `page scrolls horizontally: ${document.documentElement.scrollWidth} > ${innerWidth}`,
        );
      const label = (el: Element) =>
        `${el.tagName.toLowerCase()}${el.classList[0] ? '.' + el.classList[0] : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
      let minRatio = Infinity;
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (!el.getClientRects().length) continue;
        const s = getComputedStyle(el);
        if (s.visibility === 'hidden' || s.display === 'none') continue;
        const own = [...el.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join('')
          .trim();
        if (!own) continue;
        // Visually hidden text (1px clip pattern) is for screen readers and clipped on purpose.
        if (el.clientWidth <= 1 || el.clientHeight <= 1) continue;
        const clipsX = ['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis';
        const clipsY = ['hidden', 'clip'].includes(s.overflowY);
        if (clipsX && el.scrollWidth > el.clientWidth + 1)
          problems.push(`clipped horizontally: ${label(el)} ${el.scrollWidth}>${el.clientWidth}`);
        if (clipsY && el.scrollHeight > el.clientHeight + 1)
          problems.push(`clipped vertically: ${label(el)} ${el.scrollHeight}>${el.clientHeight}`);
        if (!lao.test(own)) continue;
        const size = parseFloat(s.fontSize);
        const ratio = (s.lineHeight === 'normal' ? size * 1.2 : parseFloat(s.lineHeight)) / size;
        // No line-height token exists (tokens.css); the minimum is reported for review.
        if (ratio < minRatio) minRatio = ratio;
        if (size < 12) {
          const message = `Lao text ${size}px < 12px: ${label(el)}`;
          if (el.closest(hero)) notes.push('hero ' + message);
          else problems.push(message);
        }
        if (el.closest('[lang]')?.getAttribute('lang') !== 'lo')
          missingLang.push(`Lao text without lang="lo": ${label(el)}`);
      }
      return { problems, notes, missingLang, minRatio };
    },
    { pattern: LAO.source, hero: HERO },
  );

async function checkLaoScreen(page: Page, screen: string, info: TestInfo, gaps: Finding[]) {
  await page.evaluate(() => document.fonts.ready);
  const texts = await collectText(page);
  expect(
    texts.some((text) => LAO.test(text)),
    `${screen}: no Lao text shown`,
  ).toBe(true);
  const data = apiData.get(page);
  await Promise.all(data?.pending ?? []);
  const left = untranslated(texts, data?.strings ?? new Set());
  gaps.push(...left.map((text) => ({ screen, text })));
  expect.soft(left, `${screen}: untranslated interface text in Lao mode`).toEqual([]);

  expect(
    await page.evaluate(() => document.fonts.check('16px "Noto Sans Lao"', 'ພາສາລາວ')),
    `${screen}: Noto Sans Lao is not loaded`,
  ).toBe(true);
  const { count, result } = await laoPlatformFonts(page);
  expect(count, `${screen}: no Lao text elements found`).toBeGreaterThan(0);
  expect(result.length, `${screen}: no Lao element fonts could be read`).toBeGreaterThan(0);
  // Each Lao text element must use the bundled Noto Sans Lao web font. Other fonts may appear
  // for Latin digits or code in the same element (for example a monospace hash).
  const fallback = result.filter(
    (r) =>
      !r.fonts.some(
        (f) => /Noto Sans Lao/.test(f.familyName) && f.isCustomFont && f.glyphCount > 0,
      ),
  );
  expect.soft(fallback, `${screen}: Lao text rendered with a fallback font`).toEqual([]);

  for (const width of [page.viewportSize()!.width, 320]) {
    const original = page.viewportSize()!;
    if (width !== original.width) await page.setViewportSize({ width, height: original.height });
    const { problems, notes, missingLang, minRatio } = await layoutProblems(page);
    const langGap = LANG_GAP_SCREENS.has(screen);
    info.annotations.push({
      type: 'lao-layout',
      description: `${screen} @${width}px: min Lao line-height ${minRatio.toFixed(2)}; ${missingLang.length} Lao elements without lang="lo"${langGap ? ' (known gap)' : ''}; ${[...new Set(notes)].join('; ') || 'no notes'}`,
    });
    expect.soft(problems, `${screen} at ${width}px: clipped or overflowing Lao layout`).toEqual([]);
    if (!langGap) expect.soft(missingLang, `${screen}: Lao text outside lang="lo"`).toEqual([]);
    else
      expect
        .soft(missingLang.length, `${screen}: lang gap fixed? update LANG_GAP_SCREENS`)
        .toBeGreaterThan(0);
    if (width !== original.width) await page.setViewportSize(original);
  }
}

async function signIn(page: Page, account: string) {
  await page.locator('.sign-in-card select').selectOption({ label: account });
  await expect(page.locator('.shell, .welcome-grid.single')).toBeVisible();
}

function report(info: TestInfo, gaps: Finding[]) {
  return info.attach('untranslated-lao.json', {
    body: JSON.stringify(gaps, null, 2),
    contentType: 'application/json',
  });
}

test('Lao rendering: public, traveller and planned-portal screens', async ({ page }, info) => {
  const gaps: Finding[] = [];
  await setLao(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ຍິນດີຕ້ອນຮັບສູ່ eTravel' })).toBeVisible();
  await checkLaoScreen(page, 'welcome', info, gaps);
  await expect(page.locator('.welcome-grid')).toMatchAriaSnapshot({ name: 'welcome.aria.yml' });

  await signIn(page, 'Mali · traveller');
  await expect(page).toHaveURL(/\/app#overview$/);
  await expect(page.locator('.page-heading h1')).toHaveAttribute('lang', 'lo');
  await checkLaoScreen(page, 'customer overview', info, gaps);
  await expect(page.locator('.page-heading')).toMatchAriaSnapshot({
    name: 'customer-overview.aria.yml',
  });

  await page.goto('/app#new');
  await expect(page.locator('.new-form')).toBeVisible();
  await checkLaoScreen(page, 'new application', info, gaps);
  await page.getByRole('button', { name: 'ອອກຈາກລະບົບ', exact: true }).first().click();

  await signIn(page, 'Bounmy · province officer');
  await expect(page).toHaveURL(/\/gov#overview$/);
  await checkLaoScreen(page, 'planned portal', info, gaps);
  await expect(page.locator('.welcome-grid.single')).toMatchAriaSnapshot({
    name: 'planned-portal.aria.yml',
  });
  await report(info, gaps);
});

test('Lao rendering: agency overview, application detail and review workspace', async ({
  page,
}, info) => {
  const gaps: Finding[] = [];
  await setLao(page);
  await page.goto('/');
  await signIn(page, 'Sone · tour operator');
  await page.goto('/agency#overview');
  await expect(page.locator('.page-heading h1')).toHaveAttribute('lang', 'lo');
  await checkLaoScreen(page, 'agency overview', info, gaps);

  const me = await (await page.request.get('/api/v1/me')).json(),
    headers = { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf };
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'group',
      destination: 'Lao gate synthetic trip',
      startDate: '2027-06-01',
      endDate: '2027-06-01',
      travellers: [
        {
          name: 'Lao Gate Synthetic Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-LAO-GATE',
        },
      ],
      itinerary: [
        {
          date: '2027-06-01',
          route: 'Vientiane to Luang Prabang',
          meals: 'Lunch',
          stay: 'Guesthouse',
          shopping: 'None',
        },
      ],
      companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
      guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2028-01-01', capacity: 10 },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const c = await created.json();
  await page.goto('/agency#case/' + c.id);
  await expect(page.locator('.page-heading h1')).toBeVisible();
  await checkLaoScreen(page, 'application detail', info, gaps);

  const submitted = await page.request.post(`/api/v1/cases/${c.id}/teletour`, {
    headers,
    data: {
      expectedVersion: 0,
      idempotencyKey: crypto.randomUUID(),
      attested: true,
      payload: {
        ...c.payload,
        entryPoint: 'Wattay airport',
        exitPoint: 'Friendship Bridge',
        vehicleLicence: undefined,
        vehicles: [
          {
            ...c.payload.vehicleLicence,
            travellerIds: c.payload.travellers.map(
              (row: { membershipId: string }) => row.membershipId,
            ),
          },
        ],
      },
    },
  });
  expect(submitted.ok(), await submitted.text()).toBe(true);
  await page.getByLabel('ປ່ຽນບັນຊີສາທິດ').selectOption({ label: 'Noy · tourism reviewer' });
  await expect(page).toHaveURL(/\/gov#/);
  await expect(page.getByRole('button').filter({ hasText: c.reference })).toBeVisible();
  await checkLaoScreen(page, 'review queue', info, gaps);
  await page.getByRole('button').filter({ hasText: c.reference }).click();
  await expect(page.getByText('Lao Gate Synthetic Traveller', { exact: true })).toBeVisible();
  await checkLaoScreen(page, 'review workspace', info, gaps);
  await report(info, gaps);
});

// L1 (7 Dec retest): screens the gate did not cover, where Lao coverage was 63 to 74%.
test('Lao rendering: government dashboard, group trip rate card and admin products', async ({
  page,
}, info) => {
  const gaps: Finding[] = [];
  await setLao(page);
  await withTenantFlag('gov.dashboard', '00000000-0000-4000-8000-000000005812', async () => {
    await page.goto('/');
    await page
      .locator('.sign-in-card select')
      .selectOption({ label: 'Phonsavanh · district officer' });
    await expect(page.locator('.gov-app')).toBeVisible();
    await expect(page.getByRole('region', { name: 'ຍອດລວມ' })).toBeVisible();
    await checkLaoScreen(page, 'district dashboard', info, gaps);
    await page.getByRole('button', { name: 'ອອກຈາກລະບົບ', exact: true }).first().click();
  });
  await signIn(page, 'Sone · tour operator');
  await page.goto('/agency#new/tour');
  await expect(page.locator('.new-form .rate-card')).toBeVisible();
  await checkLaoScreen(page, 'create a group trip', info, gaps);
  await page.getByRole('button', { name: 'ອອກຈາກລະບົບ', exact: true }).first().click();
  await withTenantFlag('admin.console', '00000000-0000-4000-8000-000000002900', async () => {
    await signIn(page, 'Anousone · eTravel admin');
    await page.goto('/admin#products');
    await expect(page.locator('#products-heading')).toBeVisible();
    await checkLaoScreen(page, 'admin products', info, gaps);
  });
  await report(info, gaps);
});

test('offline page keeps its Lao line readable', async ({ page }, info) => {
  await page.goto('/offline.html');
  const lao = page.locator('p[lang="lo"]');
  await expect(lao).toHaveText(LAO);
  const { problems } = await layoutProblems(page);
  expect(problems).toEqual([]);
  const { result } = await laoPlatformFonts(page);
  info.annotations.push({ type: 'offline-lao-fonts', description: JSON.stringify(result) });
});
