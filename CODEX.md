# Codex Project Companion

Read `AGENTS.md` as the canonical project instruction entrypoint and `docs/Document_Register.md` for the artifact map. Codex automatically discovers `AGENTS.md`; this `CODEX.md` is a human-readable companion and is not assumed to load automatically.

## Session checklist

1. Confirm the actual repository path, HEAD, branch, worktree status and closest `AGENTS.md` instructions.
2. Confirm the user's requested scope and acceptance criteria. Record open product or partner decisions before changing dependent behavior.
3. Read only the relevant product documents and actual source files. The proposed TRD lists NestJS, while the inspected BizTrust demonstrator uses Express/TypeScript. Preserve the implemented stack until an architecture decision authorizes change.
4. Make the smallest scoped change, verify it with appropriate automated and negative tests, inspect the diff, then record evidence tied to the commit. Keep production and partner actions behind their actual authority gates.
5. Report `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN` per check, with command and evidence path; do not infer success from a code edit.

Use the project's actual scripts and CI rather than assuming commands from BizTrust apply unchanged. Keep all secrets out of prompts and terminal output. For a material code change, link the request or issue, acceptance criteria, test evidence and responsible reviewer in the PR.

Official Codex project instruction guide: https://developers.openai.com/codex/guides/agents-md
