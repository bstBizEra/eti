# Original eTI documented-design verification — 7 November 2026

## Screen-reader follow-up — 7 November 2026

**PASS for announcements on focus.** Tested the original checkout at `f1647f7` in Microsoft Edge 156.0.4314.58 with Windows Narrator 10.0.26100.8972. The local Overview used the seeded synthetic traveller workspace. The table transcribes the relevant lines from Narrator's Speech Recap, with surrounding window and landmark context omitted. [Microsoft Narrator Speech Recap](https://support.microsoft.com/en-us/accessibility/windows/narrator/complete-guide-to-narrator)

| Focused control | Narrator Speech Recap |
| --- | --- |
| Brand | “link, eTravel Insurance home” |
| Toggle off, English navigation | “Toggle Lao navigation preview: ພາສາລາວ, toggle button, off, Lao navigation preview; forms remain in English” |
| Toggle on, Lao navigation preview | “Toggle Lao navigation preview: English, toggle button, on, Lao navigation preview; forms remain in English” |

Space switched the focused toggle in both directions. Narrator recapped the off state after native Space and the on state when focus returned. A separate native off-to-on attempt captured “Space” immediately and the full on announcement after refocus, so immediate on-state speech is unconfirmed. Speech Recap verifies the text sent to speech. Lao pronunciation and other browser or screen-reader combinations were outside this sample. Application source, styling and runtime configuration were untouched. The check used loopback services and seeded synthetic data.

## Current hardening acceptance — 7 November 2026

The two P1 accessible-name findings below are **resolved** in the current source. UI change size: **small tweak**, existing controls only. Brand now has `eTravel Insurance home` plus a real whitespace separator before its nested Insurance span. Toggle retains the preview wording and includes its current visible Lao/English label. Visible copy, CSS, layout, roles, title, pressed-state semantics and all synthetic authority boundaries are preserved.

Regression added to the existing language/workspace browser journey: direct accessible-name assertions and actual axe `label-content-name-mismatch` analysis in **both** toggle states. Parent RED: 2/2 desktop/mobile tests failed on unfixed `38c6950`; focused GREEN: 2/2 pass. Independent reviewer `/root/original_name_review` repeated RED in a detached temporary worktree with the new tests copied onto unfixed source: 2/2 failed, targeting both brand and language control; no findings on the fix. Reviewer's temporary worktree was removed and test ports freed. No active-checkout mutation was used for reviewer RED.

Final `npm run verify`: **58/58**, typecheck and production build PASS. Full `npm run test:browser`: **34/34 PASS**. Formatting and diff checks PASS. Four fresh Lighthouse overview runs (navigation/snapshot, light/dark) each score 100 **with zero failed accessibility audits**. Navigation runs measure the visible Lao label; snapshot runs measure the pressed English label after preparing that state. The broader baseline failures below are historical evidence, not current results.

Computed contrast on changed controls is unchanged: brand 11.69:1, language 11.87:1, in both preferences and toggle states; hover gives the same values, and no active/pressed color override exists. Detector retains one inherited Inter warning, waived for the user's preserved design; no ignore config changed. Polish was scoped to control-name clarity and preserving visual/interaction behavior. The before/after default desktop PNGs are **byte-for-byte identical** (`.local/original-desktop.png` and `.local/name-hardened-desktop.png`). Own-tab interaction and a fresh 320px English-state screenshot confirm the responsive appearance remains intact.

Evidence: `.local/name-hardening-{red,green,reviewer-red,verify,browser-full}.log`, `.local/name-hardening/lighthouse/{light,dark}-{navigation,snapshot}.{json,html}`, `.local/name-hardening/contrast.json`, `.local/name-hardened-{desktop,english-state,phone-320}.png`. Tests use disposable synthetic databases; manual rendering uses the existing synthetic fixture and seeded Mali. No real payment, insurer, ministry, identity-provider or production endpoint was invoked. Temporary servers are stopped at handoff.

Current scoped acceptance: no open P0/P1 from this audit. The two P2 hit-area/account-selector findings below remain unchanged and outside this fix. Full screen-reader certification, unsampled routes and production performance remain outside the demonstrated checks. Hosted PR/CI acceptance is not implied by local review.

## Historical pre-fix verification

## Verdict and scope

**Rendering matches the sampled DESIGN.md tokens; accessibility acceptance FAILS.** Two P1 accessible-name defects remain. No application code, visuals, profiles, cases, payments or policies were changed. This is verification of existing screens, not a component build or redesign; no critique/fix/polish cycle was performed.

Original checkout: `D:\bst_AgentsWorkspace\Projects\etravel_eti`, branch `codex/insurance-checkout-ux`, tested source `537b6f6`. Installed the pinned lockfile with `npm ci --no-audit --no-fund`. Original Nest/Vite source ran on loopback API 4191/web 5191. Runtime loaded the existing MVP `.env` through `DOTENV_CONFIG_PATH`; it was not copied into this checkout or printed. The database is the existing isolated synthetic PostgreSQL server on 55438, with the newer MVP schema. This proves original-source rendering against that fixture, **not** a clean original-schema migration run. Only synthetic sign-in/session state was changed; no purchase, profile save or bind was submitted. No real external identity, payment or insurer endpoint was used.

Controller inspected its own in-app browser tab, switched explicitly to seeded Mali, opened Settings, exercised both language-toggle states, inspected 320px layout and tab focus, then restored the normal viewport. Chrome DevTools used a separate isolated context with seeded synthetic sign-in for measurement. Overview was measured at 1440x1000 and 320x900; profile at 320x900. These are browser CSS-pixel checks, not a physical-device test.

## Audit health

| Dimension                | Score /4 | Evidence and limits                                                                                                                    |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Accessibility            | 2        | Associated profile labels and visible keyboard focus; sampled contrast passes; two confirmed WCAG 2.5.3 label-in-name failures.        |
| Performance              | NOT_RUN  | Production build passes; no load benchmark, throttled trace or production speed claim.                                                 |
| Responsive               | 3        | Sampled overview/profile have no page overflow at 320px; top navigation scrolls locally; some actions are below the house 44px target. |
| Theming                  | 3        | Light/dark preferences consistently retain the documented incumbent palette; no authored dark palette is claimed.                      |
| Implementation integrity | 4        | Rendered tokens match source/design record; one incumbent Inter detector warning retained with reason.                                 |

Measured dimensions: **12/16**, with performance unscored. This is not a complete 20-point performance audit or a release acceptance. Issues: P0 none; P1 two; P2 two; P3 none requiring scope expansion.

## Rendering and contrast evidence

| Sample                              | Measured value                                         | Result                               |
| ----------------------------------- | ------------------------------------------------------ | ------------------------------------ |
| Font stack                          | Inter Variable, Noto Sans Lao, system-ui; Inter loaded | Matches                              |
| Body                                | 14px, weight 400, line height 21.7px                   | Matches                              |
| Desktop page heading                | 32px, weight 650, line height 38.4px                   | Matches                              |
| Profile section heading             | 20px, weight 650, line height 28px                     | Matches                              |
| Phone page heading                  | 26px                                                   | Matches existing responsive override |
| Desktop main padding                | 37px 42px 32px                                         | Matches                              |
| Phone main padding                  | 28px 18px 22px                                         | Matches                              |
| Primary profile button              | 8px radius, 13px/600 type, approximately 44px high     | Matches                              |
| Profile inputs                      | 13px type, 227px wide and 44px high at 320px viewport  | Fit within the card                  |
| Reflow                              | document width 305px at 320px viewport; 15px scrollbar | No page overflow in sampled states   |
| Primary text contrast               | 6.45:1 rest, 8.81:1 hover                              | Pass sampled light/dark states       |
| Field label / input text            | 7.82:1 / 11.58:1                                       | Pass                                 |
| Muted on canvas / active navigation | 6.89:1 / 7.10:1                                        | Pass                                 |

Dark preference yields the same measured colors as light. Contrast helper self-check: black/white = 21:1. No authored primary active-color override; keyboard focus was visually checked on the workspace selector. This sampling is not exhaustive state/assistive-technology coverage.

## Findings

### [P1] Brand visible text and accessible name differ

Location: `src/components.tsx:46` and `:51`. Visible brand is eTravel Insurance; accessible name is `eTravel home`. Nested spans produce `eTravelINSURANCE` textContent without a whitespace node. Lighthouse reports `label-content-name-mismatch` on `.brand`, serious impact, WCAG 2.5.3 (A). Speech users cannot reliably target the visible complete name. Recommendation: include visible wording in the accessible name **and** preserve a real separator between brand words; verify the actual rule, rather than only comparing an aria-label string. Suggested command: `/impeccable harden`.

### [P1] Language toggle lacks its visible wording in either state

Location: `src/App.tsx:450`. Visible text is `ພາສາລາວ` when unpressed and `English` when pressed; accessible name remains `Toggle Lao navigation preview`. In-app interaction verified both states. Lighthouse reports the unpressed state under `label-content-name-mismatch`, WCAG 2.5.3 (A). Recommendation: keep the useful preview description while including the currently visible Lao/English wording in the name. Preserve the honest partial-translation description and existing visual text. Suggested command: `/impeccable harden`.

### [P2] Several controls fall below the house 44px target

Location: existing hero action and phone navigation in `src/styles.css`. Overview's Start an application action measured 37px high; phone navigation measured 40px. The Save profile button and sampled inputs are approximately 44px. This is a house usability/comfort gap, **not** a claimed failure of WCAG 2.5.8's 24px AA threshold from these measurements alone. Recommendation: review hit-area adjustments without changing the visual design. Suggested command: `/impeccable adapt`.

### [P2] Demonstration account selector can misstate an inherited session

Initial same-host visit reused a synthetic local cookie: sidebar/current account was Synthetic Retail Reviewer while the demonstration selector displayed Mali. Cookies are shared across localhost ports; the older original UI does not include newer registered actors among its seeded options. Explicitly selecting Mali restored agreement. This is a local demonstration identity-display issue, not evidence of authorization leakage. Recommendation: label the active actor accurately or identify an unlisted current actor, retaining backend authorization. Suggested command: `/impeccable clarify`.

## Lighthouse and detector

Eight Lighthouse accessibility runs: overview desktop and profile at 320px, each navigation/snapshot in light/dark. **All category scores are 100, but all eight reports fail `label-content-name-mismatch` on the same two nodes.** That rule has zero weight in the headline score. Under the project's no-failed-accessibility-audits gate these are FAIL, not clean reports.

Reports: `.local/design-verification/lighthouse/{overview-desktop,profile-320}-{light,dark}-{navigation,snapshot}.{json,html}`. Report URLs were checked against the intended overview/profile route. Profile snapshots retained loaded labels/fields; the run did not score a sign-in fallback. SEO/agentic diagnostics are outside this documented-design verification. Development-server CLS is not production performance evidence.

`impeccable detect --json src` found one warning: `overused-font`, Inter, `src/styles.css:6`. Waived **for this report** because the user explicitly requested preservation of the existing design. No ignore config, fonts or UI code were changed. Detector silence would not resolve the two accessible-name defects.

## Evidence, limits and follow-up

Computed samples: `.local/design-verification/rendered-measurements.json`. Build log: `.local/design-verification-build.log`. Screenshots: `.local/original-desktop.png`, `.local/original-profile-320.png`, `.local/original-keyboard-focus-320.png`. Source/config diff was checked against the tested commit; prior untracked docs/tmp were preserved. Temporary API/web servers were stopped after verification; the existing database was retained.

Verify traps step 2.7 applied: actual synthetic PostgreSQL records supplied the profile state; interactive navigation/toggle and focus prove hydration. No CMS, iframe, Next, build-time UI environment or CSS-token change. No focus/performance claim was inferred from a hidden pane; screenshots show focus and DevTools performed measurements. Runtime speed, proxy deployment, complete translation, screen-reader sampling and every app route/state are NOT_RUN.

Recommended next steps: `/impeccable harden` for the two P1 names, `/impeccable adapt` for target-size review, `/impeccable clarify` for the local account selector; retain existing visuals. After any authorized fixes, finish with `/impeccable polish` and rerun the actual failed rule plus light/dark navigation/snapshot checks. No fixes were made during this verification.
