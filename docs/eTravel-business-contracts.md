# eTravel business contracts and approval rules

Baseline: 5 November 2026. This is a functional specification, not an executed legal agreement. Confirmed decisions are distinguished from proposed defaults and unresolved configuration. Platform issuance under insurer agreements is preserved.

Activation review update: 6 November 2026. See the [commercial and telex activation approval pack](eTravel-activation-approvals.md) for per-insurer commercial settings, payment-provider selection, numeric commission sign-off, MoCT/MoPS official delegations, document/fee decisions and exception deadlines. Actual settings and approvals remain pending; this document does not authorize sales or appoint government officials.

Source review update: the [package workbook and telex form assessment](eTravel-source-review-2026-11-06.md) records proposed Gold/Platinum prices and benefits, cross-band formula references requiring confirmation, and additional telex fields. Those sources do not replace signed agreements or approved authority rules.

## 1. Decision register

| Subject | Rule | Status |
|---|---|---|
| Insurers | Insure A, Insure B, Insure C, Insure D, Insure E | User-confirmed working names; legal identities pending |
| Issuance | Platform issues under an active agreement with the selected insurer | Confirmed |
| Categories | Gold and Platinum; approved duration bands within 1–60 days | Confirmed scope; rate/benefit schedules pending |
| Commission | XX% | Confirmed placeholder; numeric percentage not supplied |
| Payment methods | Lao QR; Visa/Mastercard debit or credit; Alipay; WeChat Pay; cross-border payment via Lao LAPNet | Carried forward from original brief; contracted providers and availability pending |
| Telex | Can be issued with or without an eTravel insurance purchase | Confirmed independent service |
| Hosting | Laos-managed operations with cloud hosting | Confirmed direction; approved locations pending |

Missing commercial settings must remain unconfigured, not silently become zero or enabled. Launch gates below apply to each activated insurer, payment method and telex route.

## 2. Insurer participation contract

| Display name | Proposed permanent insurer code | Issuance mode | Initial configuration status |
|---|---|---|---|
| Insure A | 001 | Platform-delegated issuance | Pending agreement and product approval |
| Insure B | 002 | Platform-delegated issuance | Pending agreement and product approval |
| Insure C | 003 | Platform-delegated issuance | Pending agreement and product approval |
| Insure D | 004 | Platform-delegated issuance | Pending agreement and product approval |
| Insure E | 005 | Platform-delegated issuance | Pending agreement and product approval |

Codes are proposals for approval before first issuance. Once used, they are immutable and never recycled. The eight-digit platform sequence remains global: for example 00000001_001 followed by 00000002_002. Internal identifiers and insurer-native references remain separate.

Each insurer agreement must identify the legal insurer, authorized signatories, platform contracting party, effective/expiry dates, delegated issuance scope, category/product versions, eligibility, rate bands, currency, fees/taxes, coverage clock, refund/amendment rules, commission schedule, settlement bank/account/cycle, reporting deadlines, claims/hospital contacts, endorsement requirements, and suspension/termination treatment.

Gold and Platinum are common platform categories. The June package proposal provides Gold 1–60 day bands and Platinum 4–60 day bands; Platinum 1–3 days has no proposed price. An insurer/category/duration combination is saleable only after its approved schedule is attached; do not assume all five insurers offer both categories until configured. Material differences must be visible in comparison. Authoritative insurer bind is required before platform issuance; the agreement must specify the evidence channel, which need not be a synchronous API approval.

Activation requires an authorized insurer signatory and platform contract owner to approve the agreement; the insurer product approver approves terms/rates; the platform product approver approves publication; finance approves settlement/commission configuration. Configuration entry and activation must be performed by different authorized users.

## 3. Payment contract

| Method | Required contracting/integration party | Enablement rule |
|---|---|---|
| Lao QR | Selected contracted bank/payment provider | Enable only after merchant onboarding, callback/status verification and reconciliation acceptance |
| Visa/Mastercard | Contracted card acquirer/gateway | Provider-hosted checkout; platform does not collect/store raw card details |
| Alipay | Contracted provider supporting this wallet | Merchant and currency/refund support confirmed |
| WeChat Pay | Contracted provider supporting this wallet | Merchant and currency/refund support confirmed |
| Cross-border via Lao LAPNet | Contracted participating bank/provider | Actual supported corridors, currencies and integration responsibilities confirmed |

These are requested channels, not assertions of provider availability. Do not treat a card network, wallet or payment network name as an already selected gateway.

Required contract/configuration fields: provider legal name, merchant identifier, settlement beneficiary, supported methods/currencies, presentment/settlement currency, fee bearer, FX disclosure/rate source where applicable, expiry rules, transaction references, authentication method, idempotency/status-query behavior, refund capabilities/deadlines, dispute procedure, settlement cycle and reconciliation file/API specification.

Insurance orders and any telex fees are separate charge lines/resources with distinct service references. Initial proposal: separate payment intents per service. No telex charge is imposed until an approved fee schedule exists; an explicitly approved free route records zero, while an unknown fee remains unconfigured. Insurance payment is not required for telex-only submission or issuance.

Payment success requires verified server evidence matching merchant, reference, currency and amount. Browser redirects or uploaded payment screenshots alone cannot mark an order paid. Provider and platform finance owners approve production reconciliation behavior before enabling a method.

## 4. Commission contract

Commission rate is **XX%**, a placeholder. Do not interpret XX as a number or as 0%. For this release, keep each insurer/category disabled until its numeric rate and schedule are approved; deferred commission configuration is not an activation path. An explicitly approved zero rate is valid, but missing values are not zero.

Proposed calculation, subject to insurer/finance approval:

    commission = round(eligible premium base × approved commission rate / 100)

Proposed base: insurer premium excluding separately itemized taxes, duties, registration charges, telex fees and payment fees. The signed schedule must confirm the base, currency, rounding precision, discounts, refund treatment, eligibility trigger and payment timing. Rates may vary by insurer/category, but each applicable rate must be explicit; no fallback rate is inferred.

Accrue pending commission once payment is confirmed and the policy is issued, exactly once per eligible policy/version. Proposed eligibility gate: reconciled payment, active agency entitlement and any agreed hold period. Settlement requires finance preparation plus approval by a different authorized finance user. Commission is paid separately from purchaser collection; no automatic checkout deduction is assumed.

Freeze the rule version and eligible base with the sale. Changes affect future sales. Cancellations/partial refunds create linked reversal entries under the approved schedule. Previously paid commission becomes an adjustment/receivable where applicable; historical payouts are not overwritten. Chargebacks/disputes hold unsettled related commission and create a finance case.

## 5. Approval owners

Owners below are required roles. Actual named persons, agencies, ministry authority and delegation evidence must be assigned before production; the specification does not assert legal powers for either ministry.

| Decision | Preparer/responsible role | Approval owner | Required evidence |
|---|---|---|---|
| Agency/KYC acceptance | Agency verification officer | Designated agency approval officer | Submitted documents, license dates, decision/reason |
| Insurer agreement | Platform contract administrator | Platform contract owner + authorized insurer signatory | Signed agreement and validity/scope |
| Product/rate publication | Product administrator | Insurer product approver + platform product approver | Approved version and effective dates |
| Payment-method activation | Integration operator and finance preparer | Platform finance owner + provider onboarding owner | Merchant approval and acceptance results |
| Commission schedule | Finance preparer | Platform finance owner + insurer commercial approver | Numeric rate, base, timing and reversal schedule |
| Policy issuance | Issuance worker | Delegated authority established by insurer agreement | Current eTravel issuance authority, eligible product, verified payment, current insured-set hash, applicable approved group snapshot and authoritative bind by the selected insurer |
| Refund/cancellation | Support or finance preparer | Designated refund approver; insurer authorization where required | Reason, agreement rule and original transaction |
| Telex approval | Assigned MoCT/MoPS reviewer within delegated scope | Designated MoCT/MoPS approving officials under the configured route | Named officials, valid delegations, configured routing and decision records |
| Telex fee schedule | Service administrator | Designated telex authority + finance owner | Approved amount/currency or explicitly free route |
| Commission payout | Finance preparer | Independent finance payout approver | Reconciled statement and beneficiary verification |

The policy worker acts within pre-approved authority; routine purchases do not require a human insurer approval. MoCT and MoPS are the user-designated participating telex approval organizations. The user's proposed workflow has parallel ministry review with separate decisions on the same submitted snapshot and joint issuance by both ministries after both approve. The platform generates one authorization with attributable endorsements from both ministries after the separate fee gate. Departments, named officials, delegations, endorsement method and formal route approval remain pending in the activation pack. Administrators cannot approve cases simply by holding technical administration rights.

## 6. Telex contract: independent issuance paths

Both paths use an approved agency, trip, manifest revision, required documents, declarations and authorized reviewer decision. A new eTravel purchase is optional. This functional independence does not declare an exemption from any insurance evidence an authorized telex route might separately require; such requirements must be supplied and explicitly configured.

```mermaid
flowchart TD
  A[Approved agency creates trip and traveller manifest] --> B{Purchase eTravel insurance?}
  B -->|Yes| C[Insurance quote, payment and platform issuance]
  B -->|No| D[Telex-only application]
  C --> E[Link issued policy or show insurance pending]
  E --> F[Prepare telex documents and declarations]
  D --> F
  F --> G[Submit immutable telex snapshot]
  G --> H1[MoCT review]
  G --> H2[MoPS review]
  H1 --> H{Both ministries approve same snapshot?}
  H2 --> H
  H -->|Changes requested| I[Agency revises and resubmits]
  I --> G
  H -->|Rejected| J[Reason and permitted appeal or new-application action]
  H -->|Yes| K{Telex fee gate satisfied?}
  K -->|Approved free route or verified fee payment| L[Jointly issue one telex authorization with both endorsements and verification reference]
  K -->|Fee due| M[Await separate telex payment]
  M --> K
```

Telex fee collection after approval is a proposed default to avoid charging rejected applications; the authority must approve timing and refund rules. A free route passes the fee gate explicitly. Insurance status is not a telex issuance gate for routes approved to operate independently. Linked insurance failure does not cancel or reject the telex application. A telex rejection does not automatically cancel an issued policy.

Telex-only records have no insurance application, payment, policy or insurer requirement. An optional policy link may be added later following scope/manifest checks. Adding insurance does not rewrite the issued telex snapshot. If an authority requires external insurance evidence, model that as separate evidence, not a forced purchase from this platform.

Before submission: trip dates, entry and exit borders, agency license, traveller identity, passport expiry, tour guide credentials and required documents are validated under the approved route. Submission freezes the manifest and document versions and creates an audit event. Amendments after submission follow a new revision; amendments after issuance require the designated authority's re-approval where specified. The draft form supports inspection and approval records for MoCT and MoPS; parallel review and joint issuance are the user's proposed route, while the legal effect, delegated signers and endorsement method require formal approval. Exact fields and document lists are configured by the authority, not invented by the platform.

Telex states: draft -> submitted -> under_review -> approved -> awaiting_fee (if due) -> issued. Changes_requested returns to review after revision. Rejected and withdrawn preserve reasons/history. Issued authorizations can become expired or revoked under approved authority rules. Retried issuance reuses the same authorization identity; PDF generation has a separate status. If payment occurs before approval under a later approved route, rejection must enter its configured refund process.

## 7. Exception scenarios and accountable owners

| Scenario | Required platform behavior | Resolution owner |
|---|---|---|
| Insurer agreement missing/expired before payment | Hide/block affected offer; retain draft | Platform contract owner + insurer signatory |
| Authority withdrawn after payment, before issuance | Hold issuance; open case; approved refund or permitted re-quote only with purchaser consent | Platform contract owner + refund approver |
| Product/rate missing or quote expired | Block payment for stale quote; generate explicit replacement | Product approver |
| Payment pending/timeout | Show unknown/pending; query provider; prevent blind duplicate charge | Payment operations |
| Duplicate/out-of-order callback | Deduplicate and apply valid transitions; no duplicate policy/journal | Payment operations |
| Amount/currency mismatch or duplicate successful payment | Quarantine mismatch/overpayment; reconcile and refund where approved | Finance reconciliation owner |
| PDF or insurer reporting failure | Retry existing policy/document/report; alert on contractual deadline; never reissue | Platform operations + insurer liaison |
| XX% or commission base unconfigured | Fail activation gate; never calculate guessed commission | Finance owner + insurer commercial approver |
| Refund/cancellation after commission payout | Create reversal/adjustment under contract; preserve payout history | Finance owner |
| Telex submitted without eTravel | Accept eligible telex-only route; skip insurance gates | Designated telex approving officer |
| Linked insurance fails or is cancelled | Keep telex state independent; notify/review only where an explicit authority condition requires it | Telex approving officer + insurance operations |
| Telex rejected but insurance issued | Preserve policy; offer separate cancellation request under policy terms | Telex approving officer + refund approver |
| Required telex evidence missing | Prevent submission or request changes with field/document reasons | Assigned reviewer |
| Agency license expired/suspended | Block new submissions/sales; retain access to existing documents; reviewer handles pending cases under approved rule | Agency approval officer + relevant service approver |
| Traveller/date/border changes after submission | Create revision and route for required re-approval; do not mutate prior snapshot | Assigned reviewer |
| Approval owner unassigned | Block route activation; never auto-approve or fall back to administrator | Platform contract/governance owner |
| Telex fee unknown or paid amount mismatched | Block paid-route activation or issuance; keep approved free routes usable | Telex authority + finance owner |
| Duplicate telex submit/issue request | Reuse application/authorization through idempotency and uniqueness controls | Platform operations |
| Provider/authority unavailable | Preserve state; show pending; retry safe operations and surface exception queue | Integration operations + assigned authority |

Every case records owner, related references, reason, timestamps, proposed action, approvals and outcome. Response deadlines/escalation contacts are required configuration for each signed service agreement; do not invent contractual SLAs.

## 8. Acceptance criteria

1. Insure A–E are configured with approved permanent codes and individually activated agreements/product schedules.
2. A sale references exactly one approved insurer, agreement, product, quote and commission-rule version; platform issuance remains automatic within delegated authority.
3. Payment methods remain disabled until the corresponding provider/merchant and acceptance evidence exist.
4. XX% is visibly unconfigured and cannot produce a fabricated financial amount; approved numeric settings give reproducible calculations and reversals.
5. An approved telex-only case can reach issued without an insurance order, payment or policy; an approved free telex route also requires no telex payment.
6. Telex with eTravel reuses trip data while preserving independent statuses and immutable submitted snapshots.
7. Each approval requires the designated role; technical administration grants no implicit business approval.
8. All exception rows have a responsible role and auditable resolution path; named assignees and response deadlines are launch configuration.

Outstanding approvals: current insurer identities and agreements that authorize the proposed platform issuance (the located 2025 APA/LUD agreement instead assigns policy issuance to APA; see the [activation pack](eTravel-activation-approvals.md#located-instruments-requiring-scope-review)); permanent codes; rates/terms; numeric commission/base/timing; gateway/provider contracts; designated government approval/delegation and evidence requirements; telex fee/timing/validity/revocation rules; named owners and response deadlines. These remain explicit launch gates, not fabricated facts.
