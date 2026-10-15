# eTravel Project Setup

This directory is a local checkout of `bstBizEra/eti` on `feat/agentic-team-skills`. The remote `main` baseline contained only `README.md`; the product documents and agent guides were preserved here as working files. The original v1.0 ZIP is retained as a historical input and is not the active instruction source.

## Local workflow

1. Check `git status --short --branch`, `git rev-parse HEAD` and `git remote -v` before editing.
2. Read `AGENTS.md` and `docs/Document_Register.md`, then the product documents relevant to the task.
3. Keep the documents and task evidence on a feature branch. Resolve open choices in `docs/Decision_Register.md` before changing dependent behavior.
4. For a new project skill, capture a fresh no-skill baseline first, write the smallest skill only for an observed gap, repeat the same scenarios, and review the result.
5. Install reviewed skills only in paths confirmed to load in the target Codex or Claude runtime. Keep the canonical source under `skills/<name>/` and compare hashes after copying. DCAgent remains unverified until its target is available.
6. Record exact local results and limitations. Prepare a reviewed PR for GitHub delivery; do not treat a branch check as a hosted or production result.

The proposed product tokens, flows and partner integrations are design inputs. Do not represent synthetic QR, payment or insurer evidence as live coverage.
