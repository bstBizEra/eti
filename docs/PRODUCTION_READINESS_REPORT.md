# eTravel Production Readiness Report

**Status date:** 30 October 2026 | **Repository:** `bstBizEra/eti`

**Application-source baseline:** `17624ac38f60c19c20a4475834fb32884cdcda3c` on `codex/requirements-reconciliation`; application source is unchanged relative to `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`.

**Prior local runtime evidence checkpoint:** `083a4583a982aa98e45593777e6fa069b0a8dabe` (documentation-only; hosted verification for this candidate is **NOT_RUN**).

**Production status:** **NOT READY — synthetic local demonstration; authority and production gates remain open**

**Latest reviewed source candidate:** `6712aa427e7f7856cab14f831ce7a50f9eaeda37`; the whole-branch review found two documentation findings being addressed below, with re-review **PENDING**.

## Executive summary

The project has a substantial, locally verified responsive web implementation for individual insurance applications and group insurance/TeleTour journeys. Core tenant isolation, review, import lineage, audit, encryption, synthetic quote/payment/bind, QR status separation, and responsive customer/officer flows are implemented. These results establish engineering progress for the local demonstration; they do not establish real ministry decisions, payment settlement, insurer bind, insurance coverage, eTravel issuance authority, or a deployed production service.

PR #4 is **MERGED** into `main` at `6739168eaa101dc177cb1aafa9d6f8e9ad82109a` without a recorded review decision; its hosted `Verify eTravel` success applies only to its old head `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`. Since 29 October 2026 every hosted run for the account fails to start (see the 30 October checkpoint), so hosted verification for `main` and this documentation candidate is **NOT_RUN**. No production deployment or accountable production acceptance is evidenced.

**Planning estimate:** allow **6–12+ months for a small team**, starting only after **G0 closes with the sponsor, named owners and accepted pilot scope**. External approval time is unbounded. This is a conditional planning range, not a committed production date; reforecast when accepted contracts and evidence define the work.

## Progress by gate

| Area                           | Status                                                 | Evidence / remaining work                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product journeys               | **Implemented locally**                                | Individual purchase and two group entry paths are documented and demonstrated. TeleTour and insurance statuses stay separate; payment and bind are synthetic.                                                                                                                                                                                                                                                         |
| Core API and data controls     | **Implemented locally**                                | PostgreSQL RLS, tenant context, encrypted case data, immutable snapshots, audit, and authorization checks are covered by local verification. Production IAM, key management, data retention, and external integration remain open.                                                                                                                                                                                    |
| Import                         | **Implemented with current cap**                       | Selected valid rows can be applied atomically from an errorful preview with lineage. Current cap remains 1,000 rows / 512,000 bytes. The proposed 10,000-traveller asynchronous job is blocked on staging, retention, residency, deletion, and workload decisions.                                                                                                                                                    |
| Customer/officer UI            | **Implemented locally; acceptance incomplete**         | Responsive web, keyboard behavior, and automated browser checks exist. Reviewed translations, human screen-reader/zoom review, physical-device UAT, and accountable UX acceptance remain open.                                                                                                                                                                                                                        |
| Local verification             | **PASS at documented checkpoints**                     | Latest engineering checkpoint records `npm run verify` (58 checks plus type checks/build), browser suite (34/34), formatting, and diff checks as passing. These were recorded on the documented candidate checkpoints; they are not a fresh run for this report.                                                                                                                                                      |
| Hosted verification            | **PASS on PR #4 head only; current candidate NOT_RUN** | [PR #4](https://github.com/bstBizEra/eti/pull/4) merged into `main` at `6739168eaa101dc177cb1aafa9d6f8e9ad82109a`. GitHub reports `Verify eTravel` **SUCCESS** only for its older head `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`: [run 39322850425](https://github.com/bstBizEra/eti/actions/runs/39322850425). Hosted runs have failed to start since 29 October 2026; `main` and later candidates are **NOT_RUN**. |
| Independent review             | **Partial / not a release approval**                   | Earlier scoped reviews apply to their original checkpoints. Whole-branch review of `6712aa427e7f7856cab14f831ce7a50f9eaeda37` found two documentation findings being addressed; re-review **PENDING**. PR #4 has no formal review decision.                                                                                                                                                                           |
| Authority and contracts        | **PENDING**                                            | ADR-004/006/007/011 require governing instruments, named decision owners, approved common package/terms/rates, ministry review authority, insurer bind and eTravel issuance delegation, payment/refund contracts, and notification rules.                                                                                                                                                                             |
| Privacy, scale, and operations | **PENDING / NOT_RUN**                                  | ADR-002/008/009, private storage and scanning, managed key operations, asynchronous import, accepted SLO/RPO/RTO, penetration testing, production backup/restore, failover, monitoring, on-call and rollback drills remain.                                                                                                                                                                                           |
| Production deployment          | **NOT_RUN**                                            | No selected production hosting/account, production environment, deployment rehearsal, or production acceptance is recorded. Production startup guards fail closed while critical configuration is absent.                                                                                                                                                                                                             |

## Critical path and next steps

1. **Assign accountable decision owners and collect authority evidence.** Obtain ministry instruments for scope, jurisdiction, review order, and decision semantics; approved central package, common terms/rates, ePolicy wording, and eTravel issuance delegation; insurer bind/product/reconciliation contracts; and payment settlement/refund/callback contracts. Keep real issuance disabled until applicable authority is evidenced.
2. **Close hosting and data-governance decisions.** Select cloud/region and production accounts; approve residency, retention, consent, deletion, audit export, processor obligations, backup region, and key custody/rotation. These decisions gate private evidence storage and the 10,000-row import design.
3. **Freeze a production contract and acceptance baseline.** Resolve SLO, RPO/RTO, workload, QA thresholds, and production operating ownership. Reconcile the proposed Word baselines with later decisions before using them as implementation requirements.
4. **Build and certify production integrations.** Configure OIDC/MFA and provisioning; private file storage/quarantine/scanning; signed payment and insurer callbacks/inbox; government review routing; ePolicy issuance under verified delegation; durable outbox delivery, retries, dead-letter handling, notifications, and reconciliation. Keep each authority state separate and idempotent.
5. **Complete security, scale, and recovery evidence.** Run cross-tenant and authorization negatives with production-like roles; independent threat/penetration review; accepted load and queue-age tests; production backup/restore with key continuity; failover, alerting, rollback, and on-call drills.
6. **Complete human acceptance and release rehearsal.** Review Lao/English translations, screen-reader and zoom behavior, real phone/tablet flows, officer workflows, and operational runbooks. Rehearse deployment and rollback in the selected environment, then obtain named business, legal, ministry, insurer, payment, privacy, security, and operations acceptances as applicable.
7. **Make a separate launch decision.** Only after exact-candidate CI, independent review, signed contracts/authority, production recovery evidence, and owner acceptance should deployment/activation be scheduled. A passing CI run alone is not a launch gate.

## Time estimate

The **6–12+ month small-team estimate starts only after G0 closes with the sponsor, named owners and accepted pilot scope**. It assumes parallel engineering work and no major redesign after contracts arrive. External approval time remains unbounded; no calendar start or production date is committed.

| Workstream                                                           |                     Planning allowance | Main dependency                                                                                  |
| -------------------------------------------------------------------- | -------------------------------------: | ------------------------------------------------------------------------------------------------ |
| Authority, product, insurer, payment, privacy, and hosting decisions | **External elapsed time is unbounded** | Named owners, instruments, contracts, and approvals. This is the schedule's largest uncertainty. |
| Production environment, identity, storage, and data controls         |                          **3–6 weeks** | Hosting, region, residency, retention, key-management choices.                                   |
| Government/payment/insurer integrations and operations               |                         **6–10 weeks** | Signed interfaces, sandbox access, certification, and escalation owners.                         |
| Import scale, security, workload, recovery, and monitoring           |         **4–8 weeks**, partly parallel | Privacy/storage approvals and accepted workload/SLO/RPO/RTO.                                     |
| Human UAT, deployment rehearsal, and launch decision                 |                          **2–4 weeks** | Stable integrated candidate and available accountable reviewers.                                 |

Some engineering work can overlap, so the workstream allowances are not additive and do not bound external waiting. Use **6–12+ months for a small team after G0 closes**, with external approval time unbounded. Reforecast after accepted contracts and hosting evidence define the implementation scope; earlier calendar windows and alternate staffing scenarios are superseded.

## Immediate actions for the next 30 days

- Name a project sponsor and accountable owner for each pending ADR; book decision sessions with ministry, insurer, payment, privacy, and infrastructure stakeholders.
- Request or locate the actual governing instruments, approved package/rates, insurer delegation/bind terms, payment contract, and privacy/retention approval. Record document IDs and signatories in `docs/Decision_Register.md`.
- Choose hosting and data residency candidates and obtain written cost, region, backup, key-custody, and support details.
- Obtain formal review decisions for open PRs separately from any passing CI result; PR #4 merged without one.
- Do not raise import limits, enable live callbacks, issue policies, or deploy to production while their authority and environment gates remain open.

## Evidence boundaries and source of truth

- `docs/ENGINEERING.md` records implementation and verification history; current source, migrations, and tests establish what the candidate implements.
- `docs/Decision_Register.md` records selected product direction and pending authority decisions. Project description alone is not legal authority or a contract.
- `docs/Document_Register.md` lists proposed Word baselines and maintained supporting documents. Proposed baselines do not prove implementation or approval.
- Synthetic insurer brands, rates, decisions, payments, binds, and ePolicy states provide no real coverage.
- Statuses in this report: **PASS** means the exact cited check completed successfully; **PENDING** means a person/authority decision or evidence is outstanding; **NOT_RUN** means no result is claimed; **Implemented locally** is not production acceptance.

## Report maintenance

Refresh this report when a pending ADR is resolved with evidence, the candidate head or PR review state changes, a hosted check changes, or a production gate completes. Record the exact artifact, revision, date, and owner; do not replace `PENDING` or `NOT_RUN` with optimistic estimates.

## Requirements reconciliation checkpoint · 20 October 2026

The isolated documentation candidate is branch `codex/requirements-reconciliation` at `17624ac38f60c19c20a4475834fb32884cdcda3c`, based on `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`. It updates only `docs/Document_Register.md`, `docs/Decision_Register.md`, and `docs/ENGINEERING.md`: all six baseline labels map to existing sources; decision precedence is explicit; authority-dependent owners and evidence remain `PENDING`; and one selected-valid-row import trace points to the current API, migrations, QA and browser journey. The active preview remains capped at 1,000 rows / 512,000 bytes; 10,000-row asynchronous import remains pending ADR-008/009. The local behavior is synthetic-only and establishes neither production acceptance nor insurance coverage.

- Local documentation checks on the exact candidate: `git diff --check 8291163...17624ac` and Prettier checks for all three changed documents **PASS**.
- Application/database checks on this candidate: **NOT_RUN**. `npm run verify` had passed typecheck but could not connect to the isolated local database; `npm run db:setup` could not bind 127.0.0.1:55438 because Laragon PostgreSQL owned the port. A read-only connection with the worktree's isolated credentials failed authentication. No database writes were attempted; the Laragon listener was left untouched.
- Hosted CI on this candidate: **NOT_RUN**. The earlier hosted pass remains specific to `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1` and does not transfer to this branch.
- Independent review on this candidate: **PASS with one non-blocking documentation note**. Review found no Critical or Important issues. The reviewer asked that the exact revision and review result be retained in this report; this checkpoint records both. The Task 3 synthetic-only wording finding was fixed and focused re-review passed.
- Accountable owner acceptance and all live authority/contracts: **PENDING**. Production remains **NOT READY**; no deployment, merge, push, partner integration, or production action occurred.

This checkpoint records engineering/documentation progress only. Recalculate the production schedule after named decision owners provide evidence and target dates; the planning ranges above remain estimates, not commitments.

## Local verification follow-up · 21 October 2026

The documentation candidate's code revision remains `17624ac38f60c19c20a4475834fb32884cdcda3c`; this follow-up changes this report only.

- `npm run verify` **PASS** on the exact candidate: typecheck, all 58 API/domain/script checks, and production build. The first full run had one timeout-sensitive child-process assertion fail; the focused case passed alone and a full rerun passed. Record the initial failure as a possible test timing flake rather than hiding it.
- `npm run test:browser` **PASS**, 34/34 desktop and mobile browser journeys, including selected-valid-row import.
- `npm run db:restore-drill:synthetic` **PASS**: isolated dump/restore matched 23 tables, retained the non-bypass runtime role, decrypted one synthetic owner-scoped payload, and denied foreign-owner and foreign-tenant reads. The check used disposable databases on the isolated local cluster; this does not establish production backup/key custody or recovery.
- `npm run format:check`, Prettier checks for the three maintained docs and this report, and `git diff --check 8291163...17624ac` **PASS**.
- The default `npm run db:setup` remains blocked because Laragon owns port 55438. For these checks only, the already initialized synthetic `.local/postgres` cluster ran on free loopback port 55439 with a process-scoped `DATABASE_URL` override. The cluster was stopped after verification; Laragon was not stopped or written to. No project config or application code changed.
- Live read-only GitHub status on 21 October: PR #4 remains **OPEN / DRAFT**, mergeable, with no review decision. Run `39322850425` succeeded on old head `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`; readback confirmed the production container build, synthetic-container readiness, production-mode TLS/startup smoke, restore drill, dependency audit and 34-browser-test steps all succeeded. This is hosted evidence for the old exact head; no hosted run exists for the reconciliation candidate.

Production remains **NOT READY**. Authority, named accountable owners, approved package/rates, insurer bind and issuance delegation, payment/privacy/hosting contracts, human acceptance, production rehearsal, and launch approval remain **PENDING** or **NOT_RUN**. The current planning estimate is **6–12+ months for a small team after G0 closes with the sponsor, named owners and accepted pilot scope**, with external approval time unbounded. No production target date is committed.

## Authority resolution proposal · 21 October 2026

The project team cannot create the missing authority or sign contracts on behalf of ministries, insurers, payment providers, or the accountable data controller. The practical solution is to make one named project sponsor responsible for convening the decision owners and collecting evidence, while each competent organization makes and signs its own decision. The request for external evidence and target dates has not been issued or acknowledged; sponsor and all authority owners remain **PENDING**.

An official-source check found an [unofficial English translation of the amended Lao Insurance Law on the Lao Official Gazette](https://laoofficialgazette.gov.la/kcfinder/upload/files/Insurance%20Law%20%28%20Amended%20%29.pdf). It describes the Ministry of Finance as the insurance management authority and assigns it insurance-management duties. This is a lead for ADR-006: ask the Ministry's competent insurance office and legal office to identify the current decision owner and the required legal instrument. The translation alone does not prove current consolidated law, approval of this travel scheme, common package/rates, eTravel's legal issuing entity or delegation, or an insurer's bind. Lao counsel and the competent offices must verify the current official Lao text and any later instruments before decisions are treated as authority.

Use this closeout sequence, with parallel evidence collection where independent:

1. **Sponsor and ownership (entry gate):** appoint a named sponsor with written mandate to coordinate; obtain accepted, named decision owners and authorized signatories for ADR-002/004/006/007/008/009/011. If nobody can accept sponsorship, production planning remains unscheduled.
2. **Authority and legal model:** competent government offices provide the current instruments for travel/permit review and insurance administration; Ministry of Finance and legal counsel confirm package/rates, policy wording, eTravel issuer identity and whether/how issuance can be delegated. Record jurisdiction, stage order, effective date, conditions and required amendments.
3. **Commercial and data contracts (parallel):** each selected insurer signs risk, product, bind, delegated issuance and notification/reconciliation terms; the selected payment provider signs settlement/refund/callback terms; the accountable privacy owner approves data use, retention, deletion, transfer and audit; infrastructure owner selects region, processors, keys and backup arrangements.
4. **Rebaseline and implement:** update the existing requirements and decision sources after signed evidence is accepted; trace each changed requirement through current UX, API/data behavior, migration, QA and exact candidate revision. Estimate scope only after interface and contract details are known. Keep synthetic-only behavior until the relevant gate is closed.
5. **Operational acceptance and launch:** named owners accept staging UAT, security review, load/SLO, backup/restore with key continuity, failover, rollback and support. Run a separate authorized production rehearsal and obtain written launch acceptance. Hosting/production access and external endpoints remain out of scope until separately authorized and contracted.

No reliable calendar commitment follows from the evidence currently available. Use **6–12+ months for a small team after G0 closes with the sponsor, named owners and accepted pilot scope**, with external approval time unbounded. Reforecast when owners provide accepted artifact references and evidence commitments. Current owner decision state: **PENDING**; hosted candidate checks, production rehearsal and launch decision: **NOT_RUN**.

## Local candidate verification · 21 October 2026

Application-source baseline: `17624ac38f60c19c20a4475834fb32884cdcda3c` on `codex/requirements-reconciliation`; only documentation files differ in the current worktree. The configured Laragon target `127.0.0.1:55438/etravel` accepted a TCP connection but rejected the configured local test account. No writes were attempted against it. Verification therefore used the existing isolated synthetic PostgreSQL 17 data directory on free loopback port 55439 and stopped that cluster after checks.

- `npm run verify`: first full run **FAIL**, 57/58; one benchmark invalid-parameter child-process timeout assertion. The focused assertion then **PASS** in 1.8 seconds; the unchanged full rerun **PASS**, 58/58, type checks and production build.
- `npm run test:browser`: **PASS**, 34/34 desktop and phone journeys.
- `npm run db:restore-drill:synthetic`: **PASS**, 23 tables, non-bypass runtime role, one synthetic payload decrypted, foreign-owner and foreign-tenant reads denied.
- Podman 6.1.4 production image build and artifact inspection: **PASS**. The default OCI format omitted Docker `HEALTHCHECK`; building with `--format docker` retained it.
- Disposable Podman production-mode smoke: **PASS** for synthetic PostgreSQL 17, verified TLS and hostname rejection, non-privileged runtime role, production health/readiness, no-coverage response, empty non-synthetic catalogue and packaged web/reference assets. Temporary containers, network, TLS volume and image were removed. This is a local synthetic smoke, not hosted or production evidence.
- `npm run format:check`, Prettier on this report and the other two changed maintained documents, and `git diff --check`: **PASS**. Scoped independent read-only review of the final documentation checkpoint: **PASS; no residual issue found**. Hosted verification on this candidate, application-source/runtime review, owner acceptance, partner endpoints and production deployment: **NOT_RUN / PENDING**.

The timeout-sensitive test did pass on the unchanged full rerun, but its first failure is retained as a timing-flake risk. Production remains **NOT READY**; authority and owner gates remain **PENDING**.

## Local synthetic verification checkpoint · 21 October 2026

Application source checkpoint: `17624ac38f60c19c20a4475834fb32884cdcda3c`. This verification was first recorded from documentation HEAD `0d7f73a1f988f1f9d43a43186284b247939a8f75` and subsequently reviewed in documentation checkpoint `083a4583a982aa98e45593777e6fa069b0a8dabe` on `codex/requirements-reconciliation`; the application source tree has no changes from the code checkpoint, and intervening commits changed documentation only. The supplied verification used the isolated synthetic PostgreSQL 17 data directory on loopback port 55439 with a process-scoped database override. The temporary server was stopped after use; Laragon's port 55438 listener was not touched.

- `npm run verify`: initial run **FAIL**, 57/58. `invalid benchmark parameters are refused before opening a database connection` failed its timeout-sensitive child-process assertion after about 10.75 seconds. Focused rerun **PASS**, 1/1 in about 1.9 seconds. The unchanged full rerun **PASS**, 58/58, with type checks and production build. The build emitted the existing advisory that a client chunk exceeds 500 kB.
- `npm run test:browser`: **PASS**, 34/34 desktop/mobile journeys. The browser harness warned that `NO_COLOR` is ignored when `FORCE_COLOR` is set; the journeys passed.
- `npm run db:restore-drill:synthetic`: **PASS**; 23 tables matched, the runtime role remained non-bypass, one synthetic case decrypted, and foreign-owner and foreign-tenant reads were denied.
- `npm run format:check`, Prettier checks for `docs/Decision_Register.md`, `docs/ENGINEERING.md`, and `docs/PRODUCTION_READINESS_REPORT.md`, and `git diff --check`: **PASS** as supplied for this checkpoint.

Hosted verification for this prior checkpoint: **NOT_RUN**. Accountable sponsor/owner acceptance and authority/partner evidence: **PENDING**. Independent source/runtime review, production rehearsal, deployment and launch: **NOT_RUN**. Production remains **NOT READY**. The current planning estimate is 6–12+ months for a small team after G0 closes with the sponsor, named owners and accepted pilot scope, with external approval time unbounded. Preserve the initial timeout failure as a possible timing-flake risk; it is distinct from the passing focused and unchanged full reruns.

## Reviewed documentation candidate and findings fix · 21 October 2026

The whole-branch review examined source candidate `6712aa427e7f7856cab14f831ce7a50f9eaeda37` on `codex/requirements-reconciliation`. Relative to `8291163bfba81ec2db6ef31d90ac4a3c7d63d7e1`, its scope is documentation only: `docs/Decision_Register.md`, `docs/Document_Register.md`, `docs/ENGINEERING.md` and `docs/PRODUCTION_READINESS_REPORT.md`. Application source and tests are unchanged. This follow-up edits only the engineering and readiness documents to address the missing candidate checkpoint and inconsistent estimate anchors.

- Documentation checks for this follow-up: `npx prettier --check docs/ENGINEERING.md docs/PRODUCTION_READINESS_REPORT.md` and `git diff --check` **PASS**.
- Whole-branch review findings: both findings were addressed, and scoped documentation re-review of `6712aa427e7f7856cab14f831ce7a50f9eaeda37..60316aa757a4fe745e096bad808a5708024a21d8` **PASS**. The reviewer confirmed the candidate checkpoints and scope are explicit, the estimate is consistent, and no new material contradiction was introduced. This is documentation review only; earlier runtime review results remain evidence only for their original checkpoints.
- Runtime checks for `6712aa427e7f7856cab14f831ce7a50f9eaeda37` and this documentation follow-up: **NOT_RUN**. The runtime results above remain evidence for their stated original checkpoints; they are not fresh checks at `6712aa427e7f7856cab14f831ce7a50f9eaeda37`.
- Hosted verification for the reviewed source candidate and this follow-up: **NOT_RUN**. Accountable owner acceptance: **PENDING**. Production remains **NOT READY**; no authority decision or status changed.

## Main baseline and hosted CI checkpoint · 30 October 2026

Application source: `main` at `6739168eaa101dc177cb1aafa9d6f8e9ad82109a` (PR #4 merge). Laragon PostgreSQL is no longer installed on the workstation; the EDB PostgreSQL 17.11 Windows binaries now provide `PG_BIN` for the isolated `.local/postgres` cluster on 127.0.0.1:55438.

- Clean detached `main` worktree against a disposable `postgres:17-alpine` container with the CI synthetic settings: `db:migrate`, `format:check`, typecheck and build **PASS**; `npm test` 57/58, the restore-drill test **BLOCKED** by the missing `pg_dump`; `npm run test:browser` **PASS**, 34/34.
- Workstation checkout with identical application source, against the isolated local cluster through the migrator role: `npm run db:restore-drill:synthetic` **PASS** (23 tables, non-bypass runtime role, foreign-owner and foreign-tenant reads denied). First `npm run verify` 57/58: `invalid benchmark parameters are refused before opening a database connection` timed out after about 10.5 seconds; two `npm test` reruns and a full `npm run verify` rerun **PASS**, 58/58 with build. This is the same timing-flake risk recorded on 21 October.
- Hosted CI **BLOCKED**: every account workflow run since 29 October 2026 22:46 UTC ends in `startup_failure`, including runs routed to a registered self-hosted runner. The account's October Actions usage summary shows about USD 50.00 of paid usage, consistent with a USD 50 Actions budget that stops usage; the budget setting itself is not readable through the API. The project owner chose to wait for the monthly reset rather than change billing.
- Open PRs: [#5](https://github.com/bstBizEra/eti/pull/5) and [#6](https://github.com/bstBizEra/eti/pull/6) are drafts; [#7](https://github.com/bstBizEra/eti/pull/7) restores Decision Register rows dropped by the PR #3/#4 merges; [#8](https://github.com/bstBizEra/eti/pull/8) lets the `CI_RUNNER_LABELS` repository variable select a self-hosted runner. None has hosted CI or a review decision.

Production remains **NOT READY**; authority and owner gates remain **PENDING**. Hosted verification for `main` and later candidates is **NOT_RUN** until Actions runs again.
