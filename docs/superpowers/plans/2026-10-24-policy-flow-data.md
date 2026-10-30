# Policy Flow Data Mapping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Goal:** Align the local four-step insurance intake and quote with the settled policy-flow fields, show an auditable proposed premium breakdown, and keep all payment and issuance outcomes synthetic.

**Architecture:** Extend the existing application snapshot, product band and quote, not parallel records or a second pricing engine. Require a planned entry declaration only when an insurance version is submitted, while allowing a group to start TeleTour first. Freeze the workbook's proposed net premium, VAT and registration fee with each new quote so a later product edit cannot rewrite accepted prices. Keep historical quotes readable with an explicit unavailable breakdown; never generate a policy number or ePolicy from checkout data.

**Tech Stack:** React/TypeScript, NestJS, PostgreSQL 17, Node.js 24, existing API and Playwright checks.

**Spec:** User's 24 October policy-flow audit and supplied policy-schedule field list; `docs/Document_Register.md`, `docs/UX_Flow_Design_System.md`, ADR-006/011/013 in `docs/Decision_Register.md`, and `docs/ENGINEERING.md`. The 11 June 2026 package workbook is a _proposal_, not approved pricing.

## Global Constraints

- This branch starts at draft PR #5 head `a44746d438e827faf08f2c716ba201ad2e56b4de`; PR #5 must remain draft. Keep this work in its separate branch and draft PR until reviewed.
- Existing quote `amount_minor` remains the payment amount. New components are additive; old quotes show `breakdown unavailable` rather than fabricated zeros.
- Workbook values are per traveller in LAK: Gold net/VAT/registration/total by 1, 2–3, 4–7, 8–14, 15–30 and 31–60 days: 45,000/4,500/20,000/69,500; 100,000/10,000/20,000/130,000; 150,000/15,000/20,000/185,000; 220,000/22,000/20,000/262,000; 399,000/39,900/20,000/458,900; 599,000/59,900/20,000/678,900. Platinum by 4–7, 8–14, 15–30 and 31–60 days: 175,000/17,500/20,000/212,500; 300,000/30,000/20,000/350,000; 450,000/45,000/20,000/515,000; 660,000/66,000/20,000/746,000.
- The workbook calls the 10% amount **VAT**. Do not relabel it as the template's `Duty_Rate`/`Duty_Amount` until the finance owner confirms they are the same charge.
- Gold defaults, Platinum begins at four inclusive days, placeholder insurers A–E share only proposed local prices and benefits.
- Do not change the 1,000-row/512,000-byte import cap, existing traveller identity schema, active RLS, payment provider wiring, bind guard or issuance guard.
- No real KYC, policy number, ePolicy, payable QR, insurer notification or government permit is produced by this plan. Use fictional travellers in tests.

## Review Focus

- A quote created before the migration must still render and pay its original amount without invented components; Task 2 adds an upgrade API check.
- A later product edit must not change an accepted quote's components; Task 2 checks the stored quote after product data changes in a test fixture.
- A cross-tenant caller must not read another tenant's breakdown; Task 2 extends the existing quote/detail negative check under the runtime role.
- A 1–3 day trip must not offer Platinum, while 60 days remains eligible; Task 1 tests the boundaries.
- A missing planned entry must stop insurance submission without blocking an initial TeleTour-first draft; Task 3 covers both routes.
- A failed or pending synthetic payment must never display a policy number or ePolicy link; Task 4 covers both desktop and phone statuses.

---

## File Structure

- `shared/products.ts`: proposed per-person component values on existing bands; one calculation function.
- `shared/contracts.ts`: optional insurance stay name, blank allowed shared destination, and nullable quote breakdown contract for historical rows.
- `server/migrations/015_quote_breakdown.sql`: nullable immutable component columns, compatible with existing quotes and RLS.
- `server/platform.ts`: require an entry on insurance submission; freeze and read components alongside the existing quote amount.
- `src/Applications.tsx`: capture planned entry and optional destination/stay name; show the breakdown, exact insured count and honest schedule/document status in existing screens.
- `tests/domain.test.ts`, `tests/api.test.ts`, `tests/browser/journeys.spec.ts`: price boundaries, persistence/isolation/upgrade, desktop and phone flow.
- `docs/UX_Flow_Design_System.md`, `docs/ENGINEERING.md`, `docs/Decision_Register.md`: reconcile the updated intake labels, trace the proposed source and retain unresolved schedule/KYC/duty decisions without creating another maintained specification.

### Task 1: Calculate proposed per-person components

**Files:** Modify `shared/products.ts`; test `tests/domain.test.ts`.

**Interfaces:** Produce `priceBreakdownFor(productId, startDate, endDate, travellerCount)` returning `{ netMinor, vatMinor, registrationMinor, totalMinor, currency, insuredCount } | null`. All amounts are integer minor units and totals cover the complete roster.

- [ ] Add a domain test for Gold 1 day/2 people: `netMinor=9000000`, `vatMinor=900000`, `registrationMinor=4000000`, `totalMinor=13900000` (100 minor units per LAK); Platinum at 3 days returns `null`, at 4 and 60 days returns the workbook totals; invalid dates and zero count return `null`.
- [ ] Run `npx tsx --test tests/domain.test.ts`. Expected: new breakdown test **FAILS** because the function or components are absent.
- [ ] Extend only the existing duration bands with proposed net/VAT/registration values and implement the calculation. Preserve `priceFor`'s existing total behavior/callers.
- [ ] Run `npx tsx --test tests/domain.test.ts`. Expected: **PASS**. Run `npm run verify`. Expected: all existing checks, type checks and build **PASS**.
- [ ] Commit the product and test change. Record the exact commit in the ledger.

### Task 2: Freeze the breakdown with the quote

**Files:** Create `server/migrations/015_quote_breakdown.sql`; modify `shared/contracts.ts`, `server/platform.ts`; test `tests/api.test.ts`.

**Interfaces:** Consume Task 1's `priceBreakdownFor`; expose nullable `breakdown` on the existing `Quote` response. Keep `amountMinor` the authority for the synthetic payment intent. Components and insured count are stored on quote creation, not recalculated on read.

- [ ] Add API checks for a two-person Gold quote's exact breakdown and `amountMinor` equality; an older quote with null component columns returning `breakdown: null`; a foreign tenant being unable to read it; and the saved breakdown staying fixed after an in-test product-data change. Include migration-upgrade coverage using the existing migration harness.
- [ ] Run `npm test`. Expected: the new breakdown/upgrade assertions **FAIL** on the current schema/response in the disposable local database.
- [ ] Add nullable columns in migration 015 without backfilling historical rows or weakening RLS; write the Task 1 values at quote creation and map complete component rows into the existing quote view. Reject a new quote if component sum differs from its total.
- [ ] Run `npm test`. Expected: **PASS**. Run `npm run verify` and `npm run db:restore-drill:synthetic`. Expected: **PASS** on a disposable synthetic database.
- [ ] Commit the migration, server, contract and test change. Record the exact commit in the ledger.

### Task 3: Capture planned entry and optional trip information

**Files:** Modify `shared/contracts.ts`, `server/platform.ts`, `src/Applications.tsx` and only necessary `src/styles.css`; test `tests/domain.test.ts`, `tests/api.test.ts`, `tests/browser/journeys.spec.ts`.

**Interfaces:** Add `stayName?: string` (trimmed, maximum 160 characters) to `Application`. Keep `destination` a string but permit empty text in an insurance draft; TeleTour submission still requires its complete trip/itinerary. Require a nonblank `entryPoint` or matching selected `entryBorder` on **insurance submission**, not on initial case creation or TeleTour-first start. Empty optional values remain absent/blank, not invented place names.

- [ ] Add domain/API checks for blank insurance destination with a saved stay name, missing insurance entry rejected at submission, manual or catalogue entry accepted, and TeleTour-first submission not blocked by the insurance-only rule. Add a browser journey for optional destination/stay and a required planned-entry prompt on phone and desktop.
- [ ] Run `npm test` and focused `npm run test:browser -- --grep "insurance trip intake"`. Expected: the new checks **FAIL** because the current schema rejects blank destination, does not store stay name, and permits missing entry. The browser check runner forwards `--grep` through `scripts/check.ts`.
- [ ] Extend the existing application schema and draft editor; enforce the insurance submission condition on the server, validate selected border against the current catalogue, and display blank destination as “Not provided” in summaries. Do not copy stay name into TeleTour's daily stay list or use it for pricing.
- [ ] Run `npm test`, focused browser, `npm run test:browser`, `npm run verify`, `npm run format:check` and `git diff --check`. Expected: **PASS**, including current tenant/role and immutable-snapshot negatives.
- [ ] Commit the intake/schema/UI/tests change. Record the exact commit in the ledger.

### Task 4: Present the exact quote and truthful post-payment status

**Files:** Modify `src/Applications.tsx` and only necessary `src/styles.css`; test `tests/browser/journeys.spec.ts`.

**Interfaces:** Consume Task 2's `Quote.breakdown` and Task 3's trip fields; show per-person proposed net, VAT, registration, insured count, exact quote total and currency. For an older quote, show its stored total and “Breakdown unavailable for this earlier quote.” Keep the group QR as two separate statuses and keep policy number, issued-at and ePolicy download unavailable.

- [ ] Add desktop and phone browser assertions for a two-person Gold quote, after simulated success and after a failed or pending payment. Check that no policy number or ePolicy link appears. Use the browser test's database pool to null the new columns on one synthetic quote and assert “Breakdown unavailable for this earlier quote.”
- [ ] Run the focused Playwright check through `npm run test:browser -- --grep "quote breakdown"`. Expected: new assertions **FAIL** before the UI change. If the check runner does not forward `--grep`, use the project's documented focused Playwright command and ledger that ruling.
- [ ] Add the smallest display inside the existing quote and Step 04 status panels. Use “Proposed VAT (10%)” rather than “Duty”; label the template's departure/effective coverage/issue fields as pending rather than deriving them from payment.
- [ ] Run the focused browser check, then `npm run test:browser`, `npm run verify`, `npm run format:check` and `git diff --check`. Expected: **PASS**, including desktop and phone.
- [ ] Commit the UI and browser change. Record the exact commit in the ledger.

### Task 5: Trace field meanings and remaining decisions

**Files:** Modify `docs/UX_Flow_Design_System.md`, `docs/ENGINEERING.md`, `docs/Decision_Register.md`.

**Interfaces:** Consume Tasks 1–4 and produce a source-of-truth mapping for Policy Information, Insured List, Cover Schedule, Premium, and Benefits/Status. Keep the pending gates explicit.

- [ ] Record which existing case/quote/snapshot fields populate the proposed schedule and which fields remain unavailable: legal insurer identity, travel-agent identity for group only, gender permitted values/use, KYC evidence, separate departure/effective coverage dates, duty versus VAT, approved benefits, policy number, issue time and ePolicy URL. Preserve the earlier decision history; record the new planned-entry requirement as a proposed local change, not an official border event.
- [ ] Update the insurance intake description in `docs/UX_Flow_Design_System.md`: planned entry is required at insurance submission with a manual fallback; destination and initial stay name are optional information; TeleTour daily stays remain independent. Keep policy issue and effective-cover wording behind ADR-011.
- [ ] Add the exact code/test commits and local command results to `docs/ENGINEERING.md`; hosted CI, independent review and owner acceptance stay `NOT_RUN`/`PENDING` until evidenced.
- [ ] Run `npx prettier --check docs/UX_Flow_Design_System.md docs/ENGINEERING.md docs/Decision_Register.md` and `git diff --check`. Expected: **PASS**.
- [ ] Run `graphify update .` after the code changes. Expected: the local graph updates; record any extraction warnings and do not stage generated `graphify-out/` files.
- [ ] Commit the document change. Record the exact commit in the ledger.

## Gated follow-on work, outside this executable local slice

1. Define the permitted gender values and necessity for the insurer policy; then add manual/import/schema validation and privacy checks. Do not infer gender from passport or name.
2. Define activity checkbox categories and whether they affect eligibility; approve a lodging-name autocomplete source, its use/retention and any sharing with TeleTour. This plan stores only an optional manually entered stay name.
3. Approve separate departure, requested coverage and legally effective coverage semantics; do not equate them by default.
4. Obtain approved central rates, VAT/duty/fee treatment, package wording, insurer participation/bind, verified KYC rules, payment settlement/refund and eTravel issuance delegation under ADR-006/007/011 before any real policy or payment integration. The 10,000-row/2 MB import remains governed by ADR-008/009.

## Plan Self-Review

- The local tasks produce a testable calculation, immutable quote data, planned-entry/optional-stay intake, a visible four-step summary and a maintained field map; every task has a RED→GREEN check and a commit.
- Existing payment and issuance guards stay in place. Unknown legal field meanings and personal-data categories are named as gates rather than filled with guesses.
- Task 2 consumes Task 1's function, Task 4 consumes Task 2's response and Task 3's trip fields; the field names and units are identical across the tasks.
- The six Review Focus cases are covered by Tasks 1–4. Historical quote and migration compatibility receive direct checks.
- A branch-wide independent review follows the skill's final review step. This plan does not authorize merge, deployment or a real integration.
