# eTravel Laos Hosting and Recovery Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Select a Laos production operator from comparable written offers and a witnessed recovery exercise with measured RPO/RTO.

**Architecture:** Procurement uses one identical workload/request and the hosting review as its comparison record. A qualifying operator demonstrates recovery with synthetic data at named Laos sites; the project sponsor accepts the measured result and service boundary. No production data is moved during this plan.

**Tech Stack:** Written RFP/SLA responses, PostgreSQL 17 synthetic recovery workload, Markdown evidence register, Git.

**Spec:** `docs/eTravel-hosting-rfp-and-recovery-protocol.md`; `docs/eTravel-laos-hosting-review-2026-11-06.md`; `docs/eTravel-next-activation-plan-2026-11-06.md` section 3.

## Global Constraints

- Production compute, data, objects, transaction logs, backups, security logs, privileged operations and management remain in approved Laos locations.
- Compare operators against the same planning load: 10,000 policies/day, five travellers/policy, 500 dynamic HTTP requests/second peak, and about 0.91 TB/year of policy PDFs before replication/backups.
- Proposed targets are 99.9% monthly core API availability, RPO at most five minutes, and RTO at most 60 minutes. They are not contracted or demonstrated values until accepted.
- Use only synthetic traveller, payment and telex data in a recovery exercise; no production restore or real provider/insurer operation.
- Public marketing claims, a same-site VM snapshot and an unwitnessed demonstration do not pass the selection gate.

## Review Focus

1. A backup shares the primary failure domain: Task 1 requires named separate Laos facilities and Task 2 fails the primary site.
2. Offshore support, logging or management defeats Laos residency: Task 1 maps every privileged and telemetry path; Task 3 checks the contract boundary.
3. Recovery duplicates a payment or policy number: Task 2 reconciles identifiers and a balanced journal before reopening writes.
4. Encrypted data restores without its key: Task 2 checks document hashes and authorized decryption after recovery.
5. Provider-reported targets are mistaken for measurements: Task 2 captures independent start/end timestamps and actual RPO/RTO; Task 3 checks witness sign-off.

---

### Task 1: Obtain and compare identical written offers

**Files:**
- Modify: `docs/eTravel-laos-hosting-review-2026-11-06.md` proposal and responsibility tables
- Modify: `docs/eTravel-hosting-rfp-and-recovery-protocol.md` procurement outcome table
- Evidence: controlled provider proposals, SLAs, data-flow diagrams and site evidence outside Git

**Interfaces:**
- Consumes: the identical provider response form and workload in the RFP protocol.
- Produces: a qualifying-provider shortlist with proposal IDs and scoped service boundaries for Task 2.

- [ ] **Step 1: Have the project sponsor/procurement owner issue the identical request through approved channels.** Include LANIC/authorized government operator, GDMS, Lao Telecom Cloud and Unitel Cloud; consider LaoDC for a VM or distinct Laos recovery site. Record recipient, date, response deadline and identical RFP version. Do not treat the request itself as an offer.
- [ ] **Step 2: Receive written responses.** Record legal entity, primary and recovery facility addresses, failure domains, compute/PostgreSQL/object/backup/management scope, subcontractors, support hours, incident terms, RPO/RTO commitment, total cost, exit terms, proposal ID, date and validity.
- [ ] **Step 3: Compare on one matrix.** Procurement and operations independently check each field against the supplied page/reference. Mark a response `INCOMPLETE` or `NONQUALIFYING` when Laos location, support or recovery evidence is missing; do not fill gaps from a marketing site.
- [ ] **Step 4: Commit the comparison record.** Run `git diff --check`; commit only the referenced Markdown files and record the reviewer, commit and controlled proposal references.

### Task 2: Witness a qualifying operator's synthetic recovery

**Files:**
- Modify: `docs/eTravel-laos-hosting-review-2026-11-06.md` measured recovery evidence
- Modify: `docs/eTravel-hosting-rfp-and-recovery-protocol.md` recovery outcome table
- Evidence: controlled drill runbook, timestamped logs, hashes and witness report outside Git

**Interfaces:**
- Consumes: Task 1's qualifying operator and named Laos primary/secondary sites.
- Produces: observed RPO, observed RTO, transaction/document consistency and exceptions for Task 3.

- [ ] **Step 1: Freeze the drill setup.** Record operator, sites, software/config versions, synthetic seed and checksums, encryption-key custody, roles, last acknowledged transaction, clock source and independent witnesses before the outage.
- [ ] **Step 2: Execute the approved outage scenario.** Under operator control, fail the primary database or facility, fence the old writer, restore PostgreSQL and objects at the separate Laos site, then reopen safe reads and writes. Record each event and actor with timestamps.
- [ ] **Step 3: Measure and reconcile.** Compute actual RPO from the last acknowledged write to the latest durable recovered write, and RTO from incident declaration to verified safe read/write service. Check one policy identity, no duplicate payment/commission, balanced journal, current telex decision versions, document hashes and authorized decryptability.
- [ ] **Step 4: Obtain witness acceptance.** Witnesses sign observed timings, exceptions and remediation. If RPO exceeds five minutes, RTO exceeds 60 minutes, or any integrity check fails, mark `FAIL` until a repeated witnessed run passes or the sponsor formally approves revised targets.
- [ ] **Step 5: Commit only the results register.** Link the controlled witness report and exact measured values; run `git diff --check` and commit the Markdown changes. Do not put raw synthetic identities, secrets or backup archives in Git.

### Task 3: Record operator selection and operating ownership

**Files:**
- Modify: `docs/eTravel-laos-hosting-review-2026-11-06.md` selection and owner tables
- Modify: `docs/eTravel-activation-approvals.md` hosting gate in section 10

**Interfaces:**
- Consumes: Task 1's comparable offers and Task 2's signed measured recovery report.
- Produces: sponsor-approved operator/service boundary and named operating owners, or a recorded `PENDING` decision.

- [ ] **Step 1: Assign responsibilities.** Name primary and substitute PostgreSQL, security, identity, restore and on-call owners with coverage hours in Asia/Vientiane; name operator escalation counterparts and key custody.
- [ ] **Step 2: Approve or defer selection.** Sponsor/procurement signs the chosen proposal, exact Laos locations, support SLA, data-flow/subcontractor boundary, cost, exit terms, measured recovery result and any accepted exception. A failing or missing drill leaves selection pending.
- [ ] **Step 3: Verify the gate and commit.** A separate reviewer checks the approved contract against the comparison and witness report; run `git diff --check`, commit only the Markdown changes and record the reviewer/commit. No infrastructure deployment or production-data transfer is authorized by this record.

## Completion and rollback

Completion requires comparable written offers, an accepted witnessed result with actual RPO/RTO, named support owners, and an approved Laos-only service boundary. If no provider qualifies, record `PENDING` and issue a revised procurement request. Revert mistaken register changes through reviewed Git history; do not delete provider originals.
