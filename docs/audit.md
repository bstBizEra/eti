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

New registrations are deliberately session-only in this local exercise; the registration form and README state that the account cannot be reopened after sign-out or expiry. Seeded demo actors remain available for repeat visits. This keeps account switching from impersonating another registered person.
