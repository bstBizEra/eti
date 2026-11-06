# Local demonstration UI audit — 6 November 2026

Scope: existing insurance and TeleTour customer screens plus the officer review detail. This is a **new control/screen** check because the local exercise adds document actions, reviewer filters, and a clear-search action. The screenshots were captured from the final local build at desktop and mobile widths; the populated officer detail was also inspected in the running app.

## Result

| Severity | Finding                                                                                                     | Resolution                                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | None                                                                                                        | —                                                                                                                                                                                                                         |
| P1       | Completed demo status made sample documents and QR look more authoritative than the surrounding disclaimer. | Fixed: `SAMPLE · NO COVERAGE` and `SAMPLE · NO PERMIT` now sit beside the status and sample number; download controls and insurance QR name repeat the limit. The activity entry calls the insurance output a sample PDF. |
| P1       | The officer decision panel did not repeat that licence declarations were unverified.                        | Fixed: the decision panel now states the declaration status immediately above the decision form.                                                                                                                          |
| P2       | Long activity lists can push the insurance sample below the initial viewport.                               | Open: the header now flags `SAMPLE · NO COVERAGE`; consider progressive disclosure if activity grows further.                                                                                                             |
| P3       | A traveller search with zero matches lacked a recovery path.                                                | Fixed: the empty result now says no permitted travellers match and offers Clear search.                                                                                                                                   |

Two independent screenshot critiques informed the P1 findings. The clarification pass was applied, followed by a polish check of desktop and mobile screenshots. The sample documents remain visually distinct from authoritative policy or permit output. The project has no `PRODUCT.md`; its existing UX design and CSS governed this scoped work.

## Verification

- `npm run verify`: 75/75 API and domain tests, both TypeScript checks, production build passed.
- `npm run test:browser`: 40/40 desktop and phone journeys passed, including axe accessibility checks and 320 px reflow.
- Lighthouse accessibility: **100** in light and dark navigation and snapshot modes on the populated officer portal, and again on the welcome/registration screen after the session-only notice. The app currently serves its light palette under dark preference.
- `impeccable detect --json src`: one `overused-font` style warning, waived. Inter and Noto Sans Lao are the established project pairing for Latin and Lao text; this is a style preference, not a functional or contrast defect.
- Contrast spot checks for the changed controls: sample stamp 7.62:1, secondary button 8.00:1 and hover 7.42:1, clear-search link 6.07:1, success badge 5.79:1, primary button 6.45:1 and hover 8.81:1. Active and selected states use the same foreground/background tokens; dark preference currently leaves these tokens unchanged.
- Manual running-app inspection: officer status, date in ICT, licence warning and responsive layout visible. Final sample screenshots: `test-results/journeys-parallel-officer--f167e-ate-a-Telex-only-sample-PDF-desktop/joint-telex.png` and `test-results/journeys-individual-applic-94372-e-responsive-and-accessible-desktop/sample-policy.png` (local test artifacts).
- The joint Telex sample now appears after the second same-version endorsement; the applicant has no extra issuance action. PDF checks assert source snapshot/version, independent statuses and the login-scoped local reference.

Lighthouse non-accessibility diagnostics for this local SPA included missing crawler metadata; they did not affect the accessibility score. No live insurer, payment, or ministry authority was exercised.

New registrations use a local password for re-entry after sign-out or expiry. The password stays out of the seeded actor selector and is stored only as a salted verifier; the form states that no identity or licence is verified. Accounts registered before the credential migration have no recovery credential. The added re-entry controls are a new-control screen check; the existing design tokens and field controls are reused.

## Local account re-entry review

Two independent critiques of the registration and re-entry screen found that the phone layout initially put the form below the hero, registration lacked a Back action, and the heading and handle rules were unclear. The form now appears first on phone, both paths can return to the account chooser, and the heading and field help match the active path. Fresh desktop and 320 px screenshots of both forms showed the card starting about 90 px from the top, no horizontal overflow, and no remaining P0 or P1 finding (`test-results/assessment-a-final-{registration,reentry}-{desktop,mobile}.png`). The 320 px browser journey also asserts the card starts within 220 px of the top.

`npm run verify` passed 76/76 API and domain tests plus type checks and the production build. `npm run test:browser` passed 40/40 desktop and phone journeys, including the re-entry path. Lighthouse accessibility scored 100 in light and dark navigation and snapshot runs on the welcome screen. The active, hover and selected button colours reuse the existing light tokens under both preferences; the established contrast values above apply. Final form contrast: labels 7.82:1, hints 7.42:1, primary 6.45:1, secondary 8.00:1, notice 5.64:1. `impeccable detect --json src/App.tsx src/styles.css` reported only the established Inter font warning, waived for consistency with the existing Lao/Latin system. A request to the compiled API with `Host` and `X-Forwarded-Proto: https` returned 200 and a CSRF challenge.

## Officer review reads and decision check · 6 November 2026

Scope: new selected-case and roster interactions in the existing officer workspace, including a two-step synthetic decision review. Two independent assessments inspected the current source and live UI. The design assessment found that licence evidence and finality needed clearer treatment; the screen now states that no licence files or ministry validation results are available and shows case reference, version, ministry, outcome and reason before final confirmation. The technical assessment found 19–28 px officer controls at phone width; scoped controls now meet 44 px. Queue filters appear only in the queue, and a zero-match roster no longer claims page 1 of 1. The selected case retains a back path and refresh control.

| Dimension                |   Score / 4 | Current evidence                                                                                                                  |
| ------------------------ | ----------: | --------------------------------------------------------------------------------------------------------------------------------- |
| Accessibility            |           4 | Officer browser axe checks pass; Lighthouse accessibility 100 in light/dark navigation and populated-detail snapshot runs.        |
| Performance              |           3 | Compact queue 7,652 bytes and 40 ms median for 20 × 10,000 synthetic travellers; selected detail and search measured separately.  |
| Theming                  |           3 | Existing light tokens remain legible under both color preferences; a separate dark visual theme is not implemented.               |
| Responsive               |           4 | At 320 px, no horizontal overflow; officer selects, roster search, Back, Clear search and Refresh meet the 44 px target.          |
| Implementation integrity |           4 | `impeccable detect --json src/Reviews.tsx` returned `[]`; source and live officer detail retain the synthetic authority boundary. |
| **Total**                | **18 / 20** | **Excellent for the scoped local demonstration**                                                                                  |

No P0/P1 remains in this local UI scope. Open P2 product gaps: production officer evidence and validation flags await approved document rules and storage; long cases still require scrolling between itinerary and decision panel. P3 copy refinement: relative age and raw snapshot hash remain machine-oriented. This audit does not establish official ministry authority, insurance coverage, or production acceptance.

Final local checks: `npm run verify` **PASS** (77 API/domain tests, type checks and production build); `npm run test:browser` **PASS** (40 desktop/phone journeys, with the officer path also exercised at 320 px); `npm run db:restore-drill:synthetic` **PASS** (29 tables and encrypted payload continuity); `npm run bench:officer-queue` **PASS**. The final detector over `src/Reviews.tsx src/styles.css` reported only the established Inter font warning, waived to retain the incumbent Lao/Latin type pairing. The light and dark Lighthouse navigation and populated-detail snapshot accessibility scores were each **100**.
