# eTravel Authority and Commercial Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record current, signed insurer, ministry, payment, commission and data-sharing decisions with accountable approvers so each live activation rule can be assessed.

**Architecture:** The activation pack is the status record; the authority record and worked quote/data example hold decision details. Controlled source documents stay outside Git, with exact references and hashes in Git. Each approval is scoped and versioned; no live configuration changes occur in this plan.

**Tech Stack:** Markdown evidence registers, signed PDF/JPEG source instruments, Git.

**Spec:** `docs/eTravel-next-activation-plan-2026-11-06.md` sections 1–2; `docs/eTravel-activation-approvals.md` sections 1–10; `docs/eTravel-business-contracts.md`.

## Global Constraints

- Platform ePolicy issuance remains the target only under a current insurer agreement that explicitly grants it; insurer bind, verified payment and the current insured set remain independent gates (ADR-011).
- The located APA/LUD agreement No. 0185/APA/2025, Article 8, assigns policy issuance to APA. Do not activate APA or map it to Insure A–E without an authorized scope decision and a superseding issuance instrument.
- Telex remains a separate application path without an eTravel purchase; any external insurance-evidence requirement must be decided by MoCT/MoPS rather than inferred.
- Proposal prices, `XX%`, example seals, draft form fields and synthetic results remain outside live settings.
- Keep raw identity documents, full bank details, signatures and credentials out of Git, prompts, fixtures and logs. Record controlled references and file hashes only.
- Missing, expired or conflicting evidence leaves the affected product, payment channel or telex route `PENDING`/`NOT ACTIVE`; never infer approval from silence or a deadline.

## Review Focus

1. A historic APA agreement is mistaken for eTravel issuance delegation: Task 1 checks the current instrument against Article 8 and requires an explicit issuer clause.
2. An actual insurer is silently assigned a placeholder A–E code: Task 1 requires a signed legal-entity/code mapping before filling a row.
3. An insurance payment becomes a telex condition: Task 2 checks the approved independent path and any external-evidence rule separately.
4. A bank presentation or account number is mistaken for merchant onboarding: Task 3 requires a provider approval and method-specific acceptance reference.
5. Broad personal-data sharing is inferred from project participation: Task 3 requires recipient, purpose, minimum fields, legal basis, access, retention and approver per flow.

---

### Task 1: Reconcile insurer issuance and product authority

**Files:**
- Modify: `docs/eTravel-activation-approvals.md` sections 1, 2, 4 and 10
- Modify: `docs/eTravel-authority-decision-record.md` insurance authority table
- Modify: `docs/Decision_Register.md` ADR-006/ADR-011 only if the signed decision changes the recorded target
- Evidence: controlled insurer instruments outside Git, starting with the APA/LUD PDF referenced in the activation pack

**Interfaces:**
- Consumes: issuer conflict and candidate source references in the activation pack.
- Produces: one versioned approval record per intended insurer/category, or an explicit `PENDING` reason; Task 3 uses its insurer/product and commission scope.

- [ ] **Step 1: Verify each insurer instrument.** Obtain the controlled executed copy and any amendments/termination notices; have insurer and platform legal signatories confirm parties, license, product/territory, issuer, bind, signature method, effective/expiry, and current effect. For APA, reconcile Article 8 expressly.
- [ ] **Step 2: Verify the product and commercial schedule.** Obtain signed Gold/Platinum rates and benefits by duration and insurer, and a numeric agency commission rule with base, rounding, accrual, payout and reversal. Compare the proposed Platinum recalculation with the source workbook; record the chosen values and superseded version.
- [ ] **Step 3: Record the decision.** Enter exact agreement/schedule IDs, legal entity, approved A–E mapping if any, named approvers and titles, decision/effective dates, evidence hash/reference, conditions and review owner. Leave any unsupported combination `NOT ACTIVE`.
- [ ] **Step 4: Verify the gate.** A second authorized reviewer checks every filled value against the controlled signed page and confirms that the eTravel issuer clause, insurer risk/bind, product schedule and numeric commission all cover the same insurer/category/version. Expected: no row becomes active from the 2025 APA document alone.
- [ ] **Step 5: Commit the evidence-register changes.** Run `git diff --check`, then commit only the referenced Markdown files; record the exact commit and reviewer decision in the activation pack.

### Task 2: Confirm MoCT/MoPS telex authority and independent route

**Files:**
- Modify: `docs/eTravel-activation-approvals.md` sections 5–8 and 10
- Modify: `docs/eTravel-authority-decision-record.md` joint telex authority table
- Evidence: controlled ministry delegations, workflow, requirements, fee and service schedules outside Git

**Interfaces:**
- Consumes: candidate tripartite agreement and decisions 08/54/132 in the activation pack.
- Produces: a formally approved route/version and named primary/substitute officials, or an explicit `PENDING` reason; no insurer approval is consumed.

- [ ] **Step 1: Obtain authority interpretation.** MoCT and MoPS legal/authority owners verify the signed project agreement and decisions 08/54/132, including current effect and whether the proposed parallel review and joint electronic issuance follow from them or require a new instrument.
- [ ] **Step 2: Obtain route decisions.** Record named primary/substitute officials, departments, delegated actions, validity, parallel routing, same-snapshot joint decision, final issuer, endorsement method, rejection/appeal/amendment/revocation rules, and approved form fields/documents.
- [ ] **Step 3: Obtain fee and deadlines.** Record an explicit free or numeric telex fee decision, beneficiary, timing/refund rules, numeric response/resolution deadlines, calendar and escalation owners. Distinguish any external insurance-evidence requirement from an eTravel purchase.
- [ ] **Step 4: Verify both application paths.** An independent authority reviewer confirms the approved route supports telex with an optional policy link and telex without an eTravel order, payment, policy or insurer selection; no unsigned clause is used to waive an external legal requirement. Expected: any missing delegation, fee or route approval leaves the route `NOT ACTIVE`.
- [ ] **Step 5: Commit the evidence-register changes.** Run `git diff --check`; commit only the referenced Markdown files and record the reviewer decision and commit.

### Task 3: Confirm payment, worked funds flow and data sharing

**Files:**
- Modify: `docs/eTravel-activation-approvals.md` sections 3, 4, 9 and 10
- Modify: `docs/eTravel-product-funds-data-worked-example.md` decision and data-flow tables
- Evidence: controlled merchant/provider approvals, signed funds-flow examples and data-sharing instruments outside Git

**Interfaces:**
- Consumes: Task 1's exact insurer/product/commission versions and Task 2's separate telex fee decision where applicable.
- Produces: method-specific payment acceptance and field-level data-sharing approval, or `PENDING` records.

- [ ] **Step 1: Obtain merchant decisions per method.** Record the bank/gateway legal entity, approved Lao QR/card/Alipay/WeChat/LAPNet methods, merchant reference, currency, beneficiary, fees, settlement, refund, notification verification and reconciliation; obtain provider and platform finance approver evidence.
- [ ] **Step 2: Sign worked examples.** Have insurer/product and finance owners approve ordinary and group quotes plus successful, pending, refund and commission-reversal funds flows using exact schedule versions. Check totals, fee/tax separation, rounding and balanced entries; leave unknown beneficiaries unallocated in the proposal.
- [ ] **Step 3: Obtain data-sharing approvals.** For each agency, insurer, MoCT, MoPS, payment and public-verification flow, record recipient, purpose, legal basis, minimum fields, access, retention/deletion, hosting/support location, owner, decision date and controlled signature/evidence reference.
- [ ] **Step 4: Verify boundaries.** A second reviewer checks that a provider approval covers the exact enabled method, each calculation matches its signed version, and no personal-data flow is enabled by a general project agreement alone. Expected: unsupported methods and flows remain `NOT ACTIVE`/`NO LIVE EXCHANGE`.
- [ ] **Step 5: Commit the evidence-register changes.** Run `git diff --check`; commit only the referenced Markdown files and record the exact commit and review decision.

## Completion and rollback

This plan completes when every requested live setting has a current value, authorized approver, effective dates, controlled evidence reference and independent review; unsupported settings remain visibly pending. Roll back mistaken register edits with a reviewed Git revert. No step activates a runtime setting, calls a live partner endpoint or copies signed source documents into Git.
