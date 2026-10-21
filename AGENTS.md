# eTravel Insurance Project Agent Instructions

Status: project instructions for `bstBizEra/eti`, 18 October 2026.

## Mission and sources

Build the eTravel Insurance platform for individual travellers and group tours: a customer mobile/mini app and a responsive officer web app. `docs/Document_Register.md` maps the proposed product baselines. The BizTrust demonstrator is reference code and its synthetic payment or insurer results do not establish real coverage.

The user-defined target is a Lao government travel service led by the Ministry of Culture and Tourism and the Ministry of Public Security. A centrally governed package has common coverage terms across participating insurers; the Ministry of Finance governs the insurance policy framework. eTravel is the intended ePolicy issuer/publisher, while the insurer selected for the case bears the insurance risk. Exact ministry authority, approved package/rate versions and insurer delegation must be evidenced before live issuance. This target does not change the current synthetic runtime or issuance guard (ADR-011).

Follow platform and security controls, the user's scoped request, this file and any closer `AGENTS.md`, then the relevant product documents and tool guidance. When sources conflict, surface the conflict and stop the affected change until it is resolved. The user's scoped request starts local project work.

## Start a task

1. Identify the repository root, branch, HEAD and worktree status. Preserve unrelated changes.
2. Read `docs/Document_Register.md`, then only the BRD, PRD, FRD, FSD, TRD, ERD, QA and UX sections relevant to the task. Read the closest instruction file.
3. State the requested outcome, affected files and callers, acceptance criteria, data sensitivity, verification and rollback before editing. Record unresolved decisions in `docs/Decision_Register.md`.
4. Inspect actual code, migrations, CI and partner contracts before implementation. Product documents are proposals until reconciled with the repository.
5. Make the smallest complete change and report exact commands, results, commit and environment. Use `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN` precisely.

## Product invariants

- Identity → tenant context → object and field authorization → database isolation → audit evidence. Verify cross-tenant negatives before adding business scope.
- A submitted tour contract version is immutable. A changed manifest, licence or itinerary needs a new snapshot and applicable ministry review. Never reuse approval from a stale version.
- Government approval, payment settlement and insurer bind are independent authorities. Timeout, upload, QR display and a simulator result cannot advance them.
- Real eTravel ePolicy issuance requires the current insured-set hash, the applicable approval snapshot for a group, verified successful payment, authoritative bind by the selected risk-bearing insurer and approved eTravel issuance authority. Synthetic evidence provides no coverage.
- Agency reviewers receive case- and purpose-scoped access, not unrestricted operator-tenant membership. Licence uploads alone do not mean ministry verification.
- Identity documents and medical or insurance data are sensitive. Keep raw IDs, credentials and unapproved personal data out of prompts, logs, fixtures and issues.

## Delivery workflow

Use `DISCOVER → PLAN → BUILD → VERIFY → REVIEW → DELIVER → LEARN`. A user request can authorize local project work; do not invent legal, ministry, payment, insurer or production authority from it. Keep decisions in ADRs, versioned artifacts in Git and runtime facts in observability.

For code changes, work on a feature branch and use a reviewed pull request. Trace requirement → change → test → exact commit and CI result → reviewer decision. Relevant tests cover authorization, tenant isolation, concurrency, idempotency and rollback. A passing local check does not prove a merged, hosted or production state. Do not send external messages, deploy, merge, modify production data or invoke real payment or insurance endpoints without the user's scoped instruction and a verified environment contract.

Use the source and existing tools directly. Keep one engineering plan in `docs/ENGINEERING.md`; add another document only when it serves a maintained product or operational interface. Record lessons as focused code, test or instruction improvements. After three distinct failed corrections for one criterion, stop editing and research the cause before another attempt.

For visual work, reconcile `docs/UX_Flow_Design_System.md` with `src/styles.css`. Check Lao text, mobile/responsive layout, keyboard use and contrast. Standalone web is the first channel; mini-app host adapters await a confirmed host contract.

## Code and commands

`server/` is the NestJS API; `server/migrations/` owns database changes; `src/` is React; `shared/` holds contracts; `tests/` covers domain, API/database and browsers. Use Node.js 24 and PostgreSQL 17.

- `npm run db:setup`: isolated synthetic local database and accounts; never run against production.
- `npm run dev`: customer and officer web on port 5180, API on 4180.
- `npm run verify`: type checks, domain/database tests and production build.
- `npm run test:browser`: desktop/phone journeys and automated accessibility.
- `npm run format:check`: maintained source formatting.

Never weaken database RLS or substitute a superuser test for runtime-role evidence. Preserve encryption keys with the data they protect; losing the key makes payloads unrecoverable. Keep migrations compatible with deployed code and exercise backup/restore before production changes.

## Handoff

Report the request and scope, files and commit, checks and exact results, evidence paths, unresolved risks, next action and reviewer status. Label unrun checks `NOT_RUN` and decisions awaiting a person `PENDING`; never claim coverage, release or production acceptance from draft documents or synthetic tests.
