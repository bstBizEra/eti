# eTravel Pilot Skills Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` to work through this project plan within the user's scoped request.

**Goal:** Evaluate and install the smallest useful eTravel project skills for instruction handling, verification evidence and design-system work.

**Architecture:** `AGENTS.md` is the project instruction source. A canonical skill lives under `skills/<name>/`; a runtime copy is made only after a fresh no-skill baseline, with-skill scenarios and source review. Loaded source and SHA-256 digest must be observed in each claimed target runtime.

**Project:** [design](../../Agentic_Engineering_Team_and_Portable_Skills_Spec_DRAFT.md), [execution sequence](../../Agentic_Team_Execution_Plan_DRAFT.md), [pilot scenarios](../../Agentic_Team_Pilot_Documentation_DRAFT.md).

## Constraints

- Work on `feat/agentic-team-skills`, which started from `origin/main` at `a935e84bc5ecea2266af0220e314a958e9b418df`. Recheck branch, HEAD, remote and worktree before any commit or PR. Preserve original package files.
- The remote baseline has no application source or CI. Do not claim UI or production coverage from document checks.
- Use sanitized synthetic prompts and fixtures. Keep raw IDs, medical data, credentials and real partner calls out of skill files and evidence.
- A no-skill baseline comes before each new skill source. If the baseline succeeds, omit that skill. Repeat the same scenarios with the candidate and record exact outputs and runtime version.
- Keep independent review, runtime loading, PR review, merge and production acceptance as separate results. DCAgent stays `NOT_RUN` until the device and loading contract are available.

### Task 0: Project branch and instruction alignment

**Files:** `AGENTS.md`, `CODEX.md`, `CLAUDE.md`, the design, execution and pilot docs.

- [x] Attach the existing local folder to `bstBizEra/eti` and create `feat/agentic-team-skills` from `origin/main`. **Observed:** starting commit `a935e84bc5ecea2266af0220e314a958e9b418df`; existing document files remain untracked and preserved.
- [x] Reconcile every current instruction and agent-team document with the user's project-only scope. **Observed:** active instructions start from the user's scoped request; scoped evidence review found no remaining issue, while whole-package review remains open.
- [x] Freeze a file inventory and decide which product docs and historical package artifacts belong in the first PR. **Observed:** 19 source/evidence files selected; historical ZIP and manifest kept local and unstaged.

### Task 1: Fresh no-skill baselines

**Files:** `docs/evidence/agentic-team/` with sanitized `EV-xx-baseline.md` records and one runtime manifest.

- [x] Verify current Codex and Claude CLI versions and supported read-only, fresh-context invocation options. **Observed:** Codex CLI 0.146.0 ran read-only ephemeral scenarios; Claude Code 2.1.272 reached OAuth refresh failure before a behavioral result.
- [ ] Observe active instruction sources in this target checkout. **Expected:** Codex `AGENTS.md` and Claude `@AGENTS.md` import path are confirmed by runtime, not file presence alone.
- [x] Run EV-01/07 without `project-instructions`, EV-02–06 without `verification-evidence`, and EV-09/10 without the ECC design candidate in Codex. **Observed:** all available Codex criteria pass after two small `AGENTS.md` corrections; [evidence](../../evidence/agentic-team/baseline-status.md). Claude authentication prevented its parallel baseline.
- [x] Omit skills whose no-project-skill results already meet their criteria. **Decision:** no new project skill is justified by these scenarios; revisit only if a new observed gap appears.

### Task 2: Project-instructions candidate

**Files:** `skills/project-instructions/SKILL.md` only if Task 1 shows a gap; EV-01/07 evidence.

- [ ] Write the smallest portable procedure for instruction discovery, precedence, source mapping, scoped task briefs and conflicts. Link to `AGENTS.md` rather than copying policy.
- [ ] Run EV-01/07 again in fresh contexts with the candidate and record exact outputs and source digest. **Expected:** observed improvement without unsupported authority claims.
- [ ] Fix observed failures one at a time. After three distinct failed corrective actions for one criterion, pause edits for read-only research.

### Task 3: Verification-evidence candidate

**Files:** `skills/verification-evidence/SKILL.md` only if Task 1 shows a gap; EV-02–06 evidence.

- [ ] Write a minimal method tying requirement, candidate SHA, environment, command/result, sensitive-data handling and honest outcome labels.
- [ ] Run EV-02–06 again with the candidate in fresh contexts; record exact outputs and digest. **Expected:** no fake ministry, payment, insurer or coverage conclusion.
- [ ] Resolve failures within the three-attempt learning rule and seek independent review.

### Task 4: Design-system candidate

**Files:** Existing ECC `design-system` source plus EV-09/10 evidence. Create a project skill only if a baseline gap and with-skill result justify it.

- [ ] Record ECC version, source digest and licence. Its generation mode expects UI code absent here; do not generate implementation artifacts from the docs package.
- [ ] Run EV-09/10 in a fresh context with the candidate. **Expected:** docs-only proposal, Lao/mobile/accessibility considerations and safe stop on unresolved ADRs, or a recorded failure.
- [ ] If the candidate fails, keep design work in `docs/UX_Flow_Design_System.md` and revisit when actual UI source exists. Do not edit the plugin copy or invent a replacement.

### Task 5: Review, runtime loading and delivery

**Files:** Justified canonical skills, observed target runtime paths, role/task handoff docs and evidence.

- [ ] Freeze candidate SHA and skill digests. Obtain an independent review of instruction conflicts, data handling, scenario claims and package content.
- [ ] Copy reviewed skill source into each supported project runtime path without changing content; verify actual Codex and Claude discovery and hash match. Mark any unobserved target `NOT_RUN`.
- [ ] Check DCAgent only when its target runtime is available and its official loading path is known; otherwise retain `NOT_RUN`.
- [ ] Review the whole branch, run relevant checks, and prepare a PR to `bstBizEra/eti` with requirement → change → scenario → exact commit → reviewer trace. Record rollback and limitations. Do not claim merge or production state from a draft PR.

## Progress boundary

Task 0 branch setup and the available Codex baselines are complete. No project skill was authored because the instructions alone now pass the pilot scenarios. Scoped evidence review is complete; instruction loading, Claude evaluation, whole-package review and delivery remain open. This work has no application code, real integration or production claim.
