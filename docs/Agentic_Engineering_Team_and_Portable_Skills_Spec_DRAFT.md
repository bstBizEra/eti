# eTravel Agentic Engineering Team and Portable Skills

**Status:** project design draft, 15 October 2026.
**Project:** `C:\laragon\www\etravel_insure_proj` / `bstBizEra/eti`.
**Decision:** local work follows the user's scoped request and `AGENTS.md`; legal, partner and production decisions still require their actual evidence and responsible people.

## Goal and current source

Build a small engineering team and reusable procedures covering product/design discovery through reviewed delivery and learning. The local directory now tracks `bstBizEra/eti` on a feature branch. The remote baseline contains only `README.md`; this directory holds proposed product documents and no application source or CI yet. `docs/Document_Register.md` and `docs/Decision_Register.md` are the document and decision maps.

## Team design

| Role | Owns | Cannot claim |
| --- | --- | --- |
| Coordinator | Task scope, dependency order, handoff and evidence completeness. | An independent review of its own work. |
| Builder | The smallest scoped implementation and integration of specialist output. | Product, legal or partner decisions absent from source evidence. |
| Independent reviewer | Challenge to a frozen candidate and explicit review limits. | Independence after participating in authorship. |
| Verifier | Repeatable checks tied to exact commit, environment and fixtures. | Runtime or production success from static inspection. |
| Release observer | Release checklist, rollback and authorized runtime observations. | Deployment or launch authority from a local pass. |
| Librarian | Reconcile task evidence and propose one workflow or skill improvement. | Automatic promotion of an unreviewed lesson. |

Route product/design, architecture, frontend, backend, security/privacy, QA/accessibility and operations specialists only when the task needs them. Each task brief names request, scope, inputs, outputs, allowed tools, acceptance criteria, reviewer, evidence and stop conditions. The six roles describe responsibilities; they do not require six persistent processes.

## Skill design

Keep project policy in `AGENTS.md`. A skill is a reusable method, not an authority source. Canonical skill sources live under `skills/<name>/`; install a copy only in a target runtime path that has been observed to load. Preserve source provenance and a SHA-256 digest. No project skill is active merely because a plugin is installed globally.

The first evaluation candidates are:

| Candidate | Trigger and input | Output and stop | Scenarios |
| --- | --- | --- | --- |
| `project-instructions` | Start a task; read active instructions, document register and the user's scope. | Source map and bounded brief; stop on conflicting instructions or missing product decisions. | EV-01, EV-07 |
| `verification-evidence` | Verify a claim or candidate with requirement IDs, commit, environment and sanitized fixtures. | Exact `PASS`/`FAIL`/`BLOCKED`/`NOT_RUN` record; stop on sensitive data or unsupported coverage/payment/ministry claims. | EV-02–EV-06 |
| `design-system` | A design task has the UX baseline, ADRs, target viewports and available UI source. | Docs-only proposal while UI source is absent; later token/component audit and accessible-state checks. Stop dependent implementation on unresolved ADRs. | EV-09, EV-10 |

Evaluate an actual no-skill baseline before authoring or importing each project skill. Repeat the same sanitized scenarios with the candidate in a fresh context, record exact outputs, and seek independent review. Omit a skill if the baseline already succeeds. The installed ECC `design-system` v2.2.3 scans UI source for its generation mode; with no UI source here, the existing `docs/UX_Flow_Design_System.md` remains the proposal. Codex and Claude loading need separate target-runtime checks. DCAgent remains `NOT_RUN` until its device and loading contract are observed.

The wider future candidate list is product UX, architecture contracts, frontend, backend integrations, security/privacy, release operations and learning loop. Add one only for a demonstrated task need; do not install a catalog in advance.

## Design-system to production trace

| Surface | Proposed design concern | Required behavior evidence before launch |
| --- | --- | --- |
| Individual purchase | Quote, terms, payment pending, bind pending and certificate states. | QR or payment initiation never says covered; only authoritative insurer bind can produce issued-policy language. |
| Group tour | Manifest, licences, itinerary and immutable submission version. | Changed data creates a new snapshot and applicable review; stale approval cannot be reused. |
| Officer review | Assigned queue, scoped case, reasoned decision and audit trail. | Case and field authorization; cross-tenant negative checks. |
| Shared visual system | Proposed teal/mint tokens, Lao and English content, mobile/responsive layout. | Contrast, keyboard, target size, text expansion and real viewport checks against the approved implementation. |

## Delivery and learning

Use `DISCOVER → PLAN → BUILD → VERIFY → REVIEW → DELIVER → LEARN`. Requirements and ADRs bind decisions; source and tests bind implementation; runtime observations bind hosted claims. Keep ministry approval, payment settlement and insurer bind independent. Record exact commands/results and distinguish local, merged, hosted and production evidence.

For each failed acceptance criterion, count only distinct corrective actions actually executed. After three such failures, stop editing and do read-only research before another attempt. A lesson stays in the task record until a reviewer accepts a focused improvement and its regression scenario passes. Existing Superpowers planning, ECC design review and Ponytail's smallest-complete-change rule can support tasks; none substitutes for project evidence.

## Project execution path

1. Keep the local feature branch tied to the remote baseline and preserve existing documents.
2. Reconcile this package's instructions and product baselines with the actual eTravel source before app implementation.
3. Capture fresh no-skill baselines for the first two candidates; evaluate the design candidate only against its available docs-level task until UI source exists.
4. Author only justified skills, run with-skill scenarios, review, install to observed Codex/Claude paths and verify loading.
5. Add bounded role/task templates and the task-local learning record; perform an independent whole-change review.
6. Prepare a reviewed PR to `bstBizEra/eti` with requirement → change → check → exact commit trace. Keep real partner and production work separate.

This design does not claim application implementation, skill loading, policy issuance, ministry approval, payment settlement or production readiness.
