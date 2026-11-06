# eTravel Hosted CI for 8f78bb3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Obtain and record a hosted Verify eTravel result associated with the exact feature-branch head `8f78bb324fad1484c08137abf1d60769d63e32ae`.

**Architecture:** `.github/workflows/ci.yml` runs on pull requests and pushes to `main`; it has no feature-branch push or manual trigger. Push the target ancestor commit to a new remote feature branch and open a draft PR against `main` to trigger CI. Record both the PR head SHA and the workflow checkout SHA because a pull-request run may test GitHub's merge ref.

**Tech Stack:** Git, GitHub pull requests and Actions, Node.js 24, PostgreSQL 17 synthetic CI service.

**Spec:** `.github/workflows/ci.yml`; `AGENTS.md` delivery workflow; `docs/eTravel-activation-approvals.md` section 11.

## Global Constraints

- Preserve the original working tree at `D:\bst_AgentsWorkspace\Projects\etravel_eti`; use only this isolated checkout for Git operations.
- Target PR head `8f78bb324fad1484c08137abf1d60769d63e32ae`, not a later plan-document commit. Confirm it is an ancestor before pushing it by SHA.
- Do not push to or merge into `main`, deploy, invoke real insurer/payment endpoints or use production data. CI's PostgreSQL service and accounts are synthetic.
- A PR workflow may check out a merge commit; report that SHA separately and do not label it an exact-head test.
- Report `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN` with the run URL, exact head SHA, tested SHA, job conclusions and reviewer decision.

## Review Focus

1. A feature-branch push is expected to trigger CI but does not: Task 1 checks the workflow triggers and opens a PR.
2. A later plan commit replaces the requested target: Task 1 pushes the literal target SHA and checks the remote head.
3. A pull-request merge SHA is reported as `8f78bb3`: Task 2 records the PR head and run checkout SHA separately.
4. A cancelled or partial job is reported as pass: Task 2 checks the final conclusion and every required job/step.
5. A CI pass is mistaken for partner or production acceptance: Task 2 labels the evidence synthetic and leaves activation gates pending.

---

### Task 1: Publish the target commit for a draft PR check

**Files:**
- Read: `.github/workflows/ci.yml`, `AGENTS.md`
- Create: a draft PR body in ignored `.local/` with the four branch commits and synthetic-only scope
- External result: remote branch `codex/etravel-synthetic-slices` and draft PR against `main`

**Interfaces:**
- Consumes: local commit `8f78bb324fad1484c08137abf1d60769d63e32ae` and a clean isolated checkout.
- Produces: a PR URL and remote PR head SHA for Task 2.

- [ ] **Step 1: Recheck state.** Run `git status --porcelain`, `git cat-file -t 8f78bb324fad1484c08137abf1d60769d63e32ae`, `git merge-base --is-ancestor 8f78bb324fad1484c08137abf1d60769d63e32ae HEAD`, and `git fetch origin main`. Expected: clean checkout, `commit`, ancestor check exit 0, and no change to the original worktree.
- [ ] **Step 2: Inspect the exact PR diff.** Run `git log --oneline origin/main..8f78bb324fad1484c08137abf1d60769d63e32ae` and `git diff --check origin/main..8f78bb324fad1484c08137abf1d60769d63e32ae`. Review the four expected commits before publication. If upstream `main` introduces conflicts, resolve them in a new commit and report that `8f78bb3` can no longer be the exact PR head.
- [ ] **Step 3: Push the target SHA to the feature ref.** Run `git push origin 8f78bb324fad1484c08137abf1d60769d63e32ae:refs/heads/codex/etravel-synthetic-slices`. Expected: remote branch exists and `git ls-remote origin refs/heads/codex/etravel-synthetic-slices` returns the exact target SHA; do not force-push if the remote ref appears or differs.
- [ ] **Step 4: Open a draft PR.** Write the exact title/body to ignored `.local/ci-pr-body.md`, then run `gh pr create --draft --base main --head codex/etravel-synthetic-slices --title "eTravel synthetic parallel review and activation evidence" --body-file .local/ci-pr-body.md`. Expected: a PR URL and a pull-request-triggered Verify eTravel run. Confirm the PR head SHA is the target before Task 2.

### Task 2: Verify and record the hosted result

**Files:**
- Modify: `docs/eTravel-activation-approvals.md` section 11 only after the run completes
- Evidence: GitHub Actions run URL, job/step conclusions and PR review status

**Interfaces:**
- Consumes: Task 1's draft PR URL and confirmed target head SHA.
- Produces: exact commit-to-run evidence and a truthful CI status; no live activation.

- [ ] **Step 1: Identify the run.** Use `gh pr checks <PR_NUMBER>` and `gh run list --workflow ci.yml --event pull_request --limit 10` to identify the run for this PR. Record run ID/URL, PR head SHA, workflow event, tested checkout SHA and start time.
- [ ] **Step 2: Wait and inspect.** Run `gh run watch <RUN_ID> --exit-status`, then `gh run view <RUN_ID> --json status,conclusion,headSha,event,url,jobs`. Expected: a final result for the Verify eTravel job covering migration, format, API/domain checks (59 locally at the target commit), build/container checks, synthetic restore, dependency audit and browser checks. If failed/cancelled, record `FAIL` with failed step/log reference; do not mark pass or hide the result with an unrecorded rerun.
- [ ] **Step 3: Record evidence.** In activation-pack section 11, link the PR and run, name `8f78bb324fad1484c08137abf1d60769d63e32ae` as PR head and the separately observed tested SHA, list exact job result and reviewer status, and state that CI is synthetic engineering evidence only.
- [ ] **Step 4: Review and commit the record.** A separate reviewer checks the GitHub run against the recorded values. Run `git diff --check`, commit the documentation change locally, and leave the draft PR unmerged for the project's normal review gate. Do not update the remote target branch without a new scoped decision, since that would change the PR head and trigger a different run.

## Completion and rollback

Completion requires a linked, final hosted run for a PR whose head is exactly `8f78bb3`, with the tested SHA and job conclusions recorded. If GitHub permissions or branch protection block publication, record `BLOCKED` with the exact response and leave local files and the original worktree intact. Closing the draft PR is the reversible external rollback; do not delete a branch or rewrite history automatically.
