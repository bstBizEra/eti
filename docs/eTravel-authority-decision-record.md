# Issuance authority decision record

Prepared 6 November 2026 for the [activation pack](eTravel-activation-approvals.md). **No row in this file is a signed authorization.** The user has chosen the intended design: platform policy issuance under insurer agreements; independent telex with or without eTravel; parallel MoCT/MoPS review and joint telex issuance. Named approvers and formal legal powers remain pending.

Candidate contextual evidence: a visually inspected 23 September 2026 Ministry of Finance response, reference 1177, appears stamped/signed and discusses a central package and licensed insurers joining the platform. See the [source review](eTravel-source-review-2026-11-06.md). Its provenance, translation and legal effect are pending verification. Even if authenticated, it does not fill any insurer-agreement, rate-schedule, ministry-delegation or merchant-approval field below.

## Insurance authority, one record per insurer

Copy the row for each signed agreement and approved product schedule. The insurer signatory approves delegation; a platform contract owner countersigns/accepts it. A product approver signs the separate schedule. Technical configuration staff may enter values but cannot grant authority.

| Insurer | Legal entity and license reference | Signed agreement ID and effective/expiry | Platform issuer and delegated scope | Insurer authorized signatory / title | Platform countersignatory / title | Product schedule approver / version | Evidence reference | Status |
|---|---|---|---|---|---|---|---|---|
| Insure A | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure B | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure C | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure D | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure E | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |

The agreement must state whether the platform may bind cover immediately on verified payment; any insurer acknowledgment/number requirement; product and territory scope; policy template and signature/seal rule; reporting deadline; cancellation/refund and suspension treatment; audit access; claims and hospital contact. The signed schedule must state rates, benefits, exclusions, eligibility, coverage clock, fees, taxes, currency and version dates. A reference to the workbook alone does not approve those terms.

## Joint telex authority

| Decision | Proposed value from user | Formal approver and delegated signer | Evidence reference | Effective dates and scope | Status |
|---|---|---|---|---|---|
| MoCT review/decision authority | MoCT participates in parallel review | PENDING | PENDING | PENDING | NOT ACTIVE |
| MoPS review/decision authority | MoPS participates in parallel review | PENDING | PENDING | PENDING | NOT ACTIVE |
| Joint electronic issuer | One authorization after both ministries approve the same submission and the separate fee gate | PENDING for both ministries | PENDING | PENDING | NOT ACTIVE |
| Signing/endorsement method | Two attributable endorsements on one authorization | PENDING for both ministries | PENDING | PENDING | NOT ACTIVE |
| Substitute and revocation powers | Only within recorded delegation scope | PENDING for both ministries | PENDING | PENDING | NOT ACTIVE |
| Telex without eTravel | Supported application and issuance path | PENDING authority confirmation of requirements | PENDING | PENDING | DESIGN ONLY |

The formal instrument must identify each department, primary and substitute official, exact powers to inspect/request changes/approve/reject/jointly issue/amend/revoke, permitted signature method, validity, delegation expiry, and conflict/appeal authority. The draft two-page PDF is a field/layout reference, not delegation evidence. One ministry's approval cannot be treated as the other ministry's endorsement.

## Decision and evidence acceptance rule

For every activation decision, record: stable decision ID, exact value/configuration version, authorized approver name/title/organization, signature or approval record, delegation basis, evidence URI or controlled document ID, decision date, effective/expiry, conditions, review owner and superseded decision. The approver must be separate from the configuration entrant. A missing or expired field leaves only that insurer/product, payment method or telex route disabled. Do not convert `PENDING`, `XX%`, or a design choice into a production default.

Decision handoff: legal/authority owners submit documents → product/finance owners verify exact schedules and funds flows → platform administrator enters versioned configuration → independent authorized approver activates → acceptance evidence is linked in the activation pack.
