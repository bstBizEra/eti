# eTravel next activation plan

Prepared 6 November 2026. This is a decision and evidence plan, not approval to activate production. It coordinates three independent workstreams; each can progress while the others wait for external decisions. The [activation pack](eTravel-activation-approvals.md) is the controlled status record.

Execution plans: [authority, commercial and data evidence](superpowers/plans/2026-11-06-etravel-authority-commercial-evidence.md), [Laos hosting and witnessed recovery](superpowers/plans/2026-11-06-etravel-laos-hosting-recovery.md), and [hosted CI for commit 8f78bb3](superpowers/plans/2026-11-06-etravel-hosted-ci-8f78bb3.md). Each plan preserves the pending evidence gates below.

## 1. Authority and contract decisions

**Owner:** platform contract owner, with each insurer's authorized signatory and the delegated MoCT/MoPS authorities. Names remain placeholders.

1. Verify the provenance, translation and legal effect of the apparent signed Ministry of Finance response 1177. Record it as contextual policy evidence only if authenticated; do not use it as an insurer contract or telex delegation.
2. For each Insure A–E candidate, obtain the executed agreement and product schedule, legal entity/license, delegated platform issuance scope, effective and expiry dates, signatories, and exact evidence references. Record each independently in the [authority decision record](eTravel-authority-decision-record.md).
3. Obtain formal MoCT and MoPS delegation instruments covering named primary/substitute officials, parallel review, joint electronic issuance, amendments/revocations and endorsement method. Obtain the approved telex form fields/documents, fee or explicit free status, and exception deadlines.
4. Have the authorized approvers review exact versions. A separate administrator records the configuration and independent activation decision. Test telex-only submission and issuance without an eTravel application, insurer, policy or insurance payment.

**Pass gate:** every activated insurer and the telex route have an authorized approver, valid scope/effective dates and controlled evidence reference. A missing gate disables only the affected insurer/product or telex route. Design choices and draft PDFs do not pass this gate.

## 2. Product, payment, commission and data decisions

**Owner:** insurer product/actuarial and commercial approvers, platform finance owner, contracted payment provider, and platform/ministry/insurer data owners. Names remain placeholders.

1. Present the June workbook alongside the [worked quote and funds-flow example](eTravel-product-funds-data-worked-example.md). Decide per insurer/category/band on rates, benefits, age rules, coverage clock, tax and fee treatment, currency, rounding and version dates. The proposed Platinum 15–30/31–60 net amounts are 1,197,000/1,797,000 LAK after matching-band recalculation; retain the original displayed 450,000/660,000 LAK for comparison, never as a silent production default.
2. Select and contract each payment method separately. Obtain merchant IDs and evidence for settlement account/beneficiary, provider fees, success verification, pending/duplicate events, refunds and reconciliation. Record the actual provider's responsibility and approved operating procedure.
3. Approve a numeric commission rate or amount for each enabled insurer/category, its calculation base, accrual trigger, rounding, payout cycle and reversal rule. Explicitly resolve `XX%` versus the workbook's fixed 4,000 LAK agent allocation.
4. Obtain signed worked examples: one ordinary and one group quote, successful funds allocation, pending payment, full/partial refund and commission reversal. Resolve any proposed holding account with the finance/accounting approver. Approve a field-level data-sharing inventory, recipient/purpose, minimum fields, access roles, retention, deletion and support-location boundary.

**Pass gate:** exact signed quote and funds-flow examples reconcile to approved product, merchant, tax/fee and commission schedules. Data exchange is enabled only for approved flows. Proposal values remain outside live settings.

## 3. Laos hosting and recovery selection

**Owner:** project sponsor/procurement owner, in-house operations lead and each responding operator. Names remain placeholders.

1. Issue the same [hosting request and recovery protocol](eTravel-hosting-rfp-and-recovery-protocol.md) to eligible Laos operators under the project's procurement process. Record actual recipients, submission dates, proposal IDs and validity periods. No provider outreach has been recorded in this pack.
2. Compare written responses on exact primary/recovery locations, production data and management location, subcontractor/remote access, service boundary, backup/restore, PostgreSQL responsibility, support hours, incident terms, exit path and total cost at the same workload.
3. Run a witnessed synthetic-data recovery exercise for qualifying offers. Record timestamps, last acknowledged transaction, actual loss window (RPO), safe read/write restoration time (RTO), checksums, reconciliation and exceptions in the [hosting review](eTravel-laos-hosting-review-2026-11-06.md).
4. Select a production operator only after the sponsor approves the measured result, operating responsibility matrix, contract boundary and any revised service targets.

**Pass gate:** comparable written proposals and a witnessed recovery result support the selected operator; production data, backups, logs, privileged operations and management stay in approved Laos locations. A marketing page or unrun recovery script does not pass.

## Decision order and release boundary

Authority, product/commercial and hosting work may proceed in parallel. The first production insurer sale requires the applicable insurer agreement and product schedule, numeric commission, one approved payment path, approved data flows and accepted operations. The telex route requires its own MoCT/MoPS authority and requirements, fee decision, deadlines and operating acceptance; it does not require any eTravel sale. No production activation is implied by this plan.
