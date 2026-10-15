# eTravel engineering plan

Standalone responsive web is the confirmed first channel. React + TypeScript, NestJS and PostgreSQL implement one modular application; external adapters remain disconnected until partner contracts exist. Product Word documents and ERD are reference requirements. Source, migrations and tests describe implemented behavior.

## Execution

1. **Foundation:** server-side identity/session context, active memberships, PostgreSQL RLS, encrypted case data, append-only audit, CSRF and validation. Prove QA-02/21/22/25/26 before business scope.
2. **Applications:** individual and group drafts, traveller validation/import preview, itinerary and licence metadata, optimistic versions and immutable submission snapshots. Cover QA-05/08/09/10/12/23.
3. **Review and purchase:** purpose-scoped officer grants, separate stages, quote terms/expiry, idempotent demonstration payment and bind. Never turn synthetic results into coverage. Cover QA-11/13/14/16/18/24.
4. **Experience and delivery:** responsive customer/officer screens, keyboard and mobile browser checks, CI, production build, deployment and restore instructions. Cover executable QA-20/32/33.
5. **Production:** connect approved OIDC, private storage and malware scanning; certify signed payment/insurer callbacks and authority contracts; complete retention/privacy, penetration testing, load, restore, monitoring and release acceptance. These require a selected hosting environment and partners.

Each stage records implemented tests and remaining gaps here or in the test output, rather than another process document. No production launch is claimed while stage 5 is open.

## Current implementation and verification

Implemented locally: isolated development accounts; OIDC BFF code/PKCE flow awaiting provider verification; server-side active memberships and sessions; CSRF/origin checks; encrypted case payloads and versioned personal/company declarations; PostgreSQL tenant and owner RLS; drafts; 1,000-row CSV/XLSX preview with declared source format and keyed digest of normalized CSV rows; searchable, paginated customer applications; licence declarations and itinerary validation; frozen hashed snapshots with profile version references; assigned, projected officer views; immutable decisions; quote expiry and terms; idempotent synthetic payment/bind; append-only audit and transactional outbox records; customer/officer desktop and phone screens.

`npm run verify` passes strict type checks, 19 domain/API/script tests against freshly migrated disposable PostgreSQL databases, and the production build. `npm run test:browser` passes three scenarios at desktop and phone sizes (six checks), including automated accessibility, bounded XLSX archive expansion and worksheet coordinates, and an import journey. `npm run db:restore-drill` compares 11 tables after a local isolated PostgreSQL dump/restore and verifies the runtime role. These are partial traces to the reference QA IDs; they do not pass entire partner or production QA cases. Dependency audit found zero vulnerabilities on the official npm registry. Browser reports and screenshots are generated under ignored `playwright-report/` and `test-results/`.

Independent source review of `6dbf4ad2a563df5f5762e54778dc82442fbd5a26` requested changes for officer workspace isolation, an older quote's payment disappearing from the UI, and seed guards running after migrations. The corrections bind grants to an active reviewer membership, prefer the payment-linked quote and reject unsafe seed/unknown commands before opening a connection. Regression tests cover API and runtime-role RLS negatives for changed roles and multiple agencies, the two-quote browser journey and a connection trap for refused scripts. Minor findings also led to membership-independent sign-out, a workspace selector and language attributes on partial Lao fragments. Independent re-review of `ad7bd64344fb8c9ee660079b050a2a87042dd60f` closed all three Important findings; its remaining expired-session sign-out finding is corrected with browser coverage for a missing cookie. Final candidate review and hosted CI are recorded against their exact commits in [PR #1](https://github.com/bstBizEra/eti/pull/1); accountable project acceptance remains pending.

The maintained documentation is now this plan, README, project instructions, decision/register/UX files and the original product references. Redundant agent-team designs, skill-pilot plans and installation companions were removed. Their committed history remains in Git; the unfinished pilot patch was preserved in ignored `.local/history/`.

## Remaining production requirements

| Area                    | Remaining requirement / state                                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity                | Configured OIDC provider, provisioning and privilege-change audit, MFA/revocation/provider-link tests. Real provider verification `NOT_RUN`.                                                                                                        |
| Evidence and profiles   | Versioned personal/company declarations are implemented. Private file storage, quarantine/scanning, controlled downloads and approved document policy remain. Current licences are declarations, not verified documents.                            |
| Imports and scale       | CSV/XLSX preview and keyed import lineage support up to 1,000 rows / 512 KB locally. Asynchronous 10,000-row import and workload benchmarks remain. Customer lists paginate/filter up to 10,000; officer queue remains limited to 100 recent items. |
| Government review       | Named authorities, jurisdiction, assigned grant administration, routing policy, legal decision semantics and certified integration. Local stages are demonstration decisions only.                                                                  |
| Insurance and money     | Contracted products/rates, eligibility, signed callbacks/inbox, real settlement/bind/certificates, refund/amendment and reconciliation operations. Live endpoints are unconnected.                                                                  |
| Background operations   | Outbox delivery worker, inbox/deduplication, notification channels, retry/dead-letter handling and operational reconciliation screens remain. Current outbox records are durable but undelivered.                                                   |
| Security and privacy    | Retention/consent/residency decisions, managed keys and rotation, distributed ingress/rate controls, threat review and independent penetration testing.                                                                                             |
| Deployment and recovery | Isolated local dump/restore drill passed. Select hosting and production accounts; execute container, TLS/OIDC, hosted backup/restore, failover, load, alerts, rollback and on-call drills. Docker execution `NOT_RUN` on this machine.              |
| UX acceptance           | Full reviewed Lao/English translations, keyboard/zoom/screen-reader sampling and physical-device UAT. Automated browser checks do not establish WCAG conformance. Mini-app hosts are deferred.                                                      |

Production startup fails closed for development login, insecure OIDC/callback configuration, unverified database TLS and privileged database identities. This does not replace the remaining launch requirements above.

## Task-local learning

Contrast corrections initially checked foregrounds on white but missed inherited text on tinted inactive states. After three corrective attempts, editing paused for read-only review of [W3C contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) and actual color-pair calculations. Secondary text now uses one darker token with margin across the known surfaces; browser checks cover both overview and form states. Keep this lesson in the source/test workflow rather than installing another skill.

## Data and rollback

Use synthetic fixtures locally. Encrypt case payloads with an environment key; keep sensitive values out of audit and logs. Application connections assume a non-bypass PostgreSQL role and transaction-local actor/tenant context. Submitted payloads and decisions cannot be updated or deleted through the runtime role. Roll back application images independently; take a verified backup before a schema change and prefer forward fixes for migrations containing data.
