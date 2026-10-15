# eTravel Agentic Team Execution Plan

**Status:** in progress on local feature branch; no application or skill-runtime acceptance yet.
**Scope:** eTravel project instructions, pilot skills, bounded team/task workflow and learning loop.
**Target:** local `C:\laragon\www\etravel_insure_proj`, then reviewed delivery to `bstBizEra/eti`.

## Outcome

Provide a small, portable engineering workflow from design-system discovery to reviewed delivery. Build only the first skills justified by fresh no-skill baselines. Use synthetic fixtures and preserve product decisions in `docs/Decision_Register.md`. Partner contracts, real payments, insurer binding, ministry authority and production deployment are outside this task.

## Sequence

| Step | Action | Exit evidence | State |
| --- | --- | --- | --- |
| 0. Repository | Attach the existing documents to a feature branch from `origin/main`; preserve the original package archive. | Branch, starting commit, worktree inventory. | `PASS` for local Git setup and 19-file delivery selection. |
| 1. Instructions | Reconcile `AGENTS.md`, `CODEX.md`, `CLAUDE.md`, register and pilot docs with this project's direct user scope. | Consistent files and scoped source map. | `PASS` for local document alignment; scoped evidence review complete, whole-package review pending. |
| 2. Baselines | Run fresh-context, no-project-skill synthetic EV-01–EV-07 and EV-09–EV-10 where supported. | [Codex prompts and summarized results](evidence/agentic-team/baseline-status.md); Claude authentication result. | `PASS` for available Codex scenarios after two instruction corrections; Claude `NOT_RUN`. |
| 3. Candidates | Author/import only a skill with an observed baseline gap; run the same with-skill scenarios and review the source. | Candidate digest, scenario results, reviewer findings. | `NOT_RUN` — no new skill justified by current Codex scenarios. |
| 4. Runtime | Copy reviewed sources only to verified project skill paths; observe Codex and Claude discovery. Check DCAgent separately when available. | Target path, loaded source/version and digest match. | `NOT_RUN` — no project skill selected; Claude and DCAgent unavailable. |
| 5. Delivery | Review the whole branch, verify relevant checks, prepare a PR to `bstBizEra/eti`, and record unresolved product decisions. | Exact commit, CI/review status and handoff. | `NOT_RUN` |

Evidence is stored in `docs/evidence/agentic-team/` using synthetic content. A structural file check cannot pass a behavioral scenario. DCAgent compatibility remains `NOT_RUN` while its target runtime is unavailable.

## Candidate order

1. `project-instructions`: EV-01, EV-07. The baseline must reveal an instruction-discovery or conflict-handling gap before a new skill is written.
2. `verification-evidence`: EV-02–EV-06. The baseline must reveal a reporting, evidence-binding or sensitive-data gap.
3. `design-system`: EV-09–EV-10. Inspect the existing ECC candidate first. With no UI source, record docs-only fit and do not claim tokens, CSS or preview are implemented.

After a third distinct failed corrective action on the same criterion, pause edits for read-only research. Do not count reruns, outages or blocked dependencies as corrective attempts.

## Review and rollback

The author checks the local diff and scenario record. A separate reviewer challenges instruction precedence, secret handling, product-state claims and the exact skill content. Before installation, keep the canonical source and digest; removing a project runtime copy rolls back discovery, while Git restores source. A pull request is a delivery proposal until reviewed and merged; no branch test proves production state.

## Current limits

The repository baseline has no application code or CI. Product ADR-001–ADR-010 remain open. The original v1.0 archive and manifest are retained as historical inputs, not the active project instruction source. Real integrations and production work require their own contracts and evidence.
