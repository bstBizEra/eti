# Product, funds and data worked example

Prepared 6 November 2026. **Design illustration only. No displayed rate, tax, fee, commission, sharing basis or ledger allocation is approved for production.** Source figures are from the proposed workbook as reviewed in [source review](eTravel-source-review-2026-11-06.md). Final values belong in signed insurer, merchant and ministry schedules linked in the [activation pack](eTravel-activation-approvals.md).

## Decision owners and missing signatures

| Decision | Proposed input | Required decision owners | Signed value/evidence | Activation state |
|---|---|---|---|---|
| Insurer A Gold/Platinum and any other insurer's product version | Workbook proposal only; category availability is per insurer and duration | Each insurer's product/legal approver + platform product approver | PENDING | DISABLED |
| Platinum 15–30 and 31–60 calculation | User chose matching Gold duration bands ×3; proposed net amounts 1,197,000 and 1,797,000 LAK | Each participating insurer's product/actuarial approver | PENDING | DISABLED |
| VAT and registration fee | Workbook shows 10% of net plus 20,000 per traveller; legal treatment and beneficiary are unconfirmed | Insurer finance/tax owner + platform finance owner + competent authority where applicable | PENDING | DISABLED |
| Payment method and merchant settlement | Lao QR, cards, Alipay, WeChat, LAPNet paths requested | Contracted bank/gateway, platform finance owner | PENDING | DISABLED |
| Agent commission | `XX%` conflicts with workbook's 4,000 agent allocation | Insurer commercial approver + platform finance owner | PENDING | DISABLED |
| Telex fee | Free or approved separate fee; insurance payment is never a telex fee | Authorized MoCT/MoPS fee owner + platform finance owner | PENDING | DISABLED |
| Personal-data sharing and retention | Minimum necessary agency/insurer/ministry/payment/verification paths | Platform data owner, insurer data owner, MoCT/MoPS data owners and Lao counsel | PENDING | NO LIVE EXCHANGE |

## Worked quote: two adults, Gold 4–7 days

Example inputs: two travellers aged 30; four calendar days; one insurer **only if it later adopts this exact schedule**; no discount or age adjustment. The duration-counting rule and insurer acceptance remain unapproved. The workbook shows, per person, net premium 150,000, proposed 10% VAT 15,000, and proposed registration fee 20,000 LAK.

| Line | Per person (LAK) | Two travellers (LAK) | Source/approval |
|---|---:|---:|---|
| Net premium | 150,000 | 300,000 | Workbook proposal; insurer schedule PENDING |
| VAT at proposed 10% | 15,000 | 30,000 | Workbook proposal; tax treatment PENDING |
| Registration fee | 20,000 | 40,000 | Workbook proposal; per-person scope/beneficiary PENDING |
| **Illustrative customer total** | **185,000** | **370,000** | **NOT A LIVE QUOTE** |

For the user's recalculated Platinum 15–30-day proposal, the candidate per-person total is 1,336,700 LAK and the two-person total is 2,673,400 LAK, assuming the same proposed VAT/fee treatment. This is a different duration case; it is not a comparable upgrade price for the Gold four-day example.

## Worked funds flow: the Gold example

The diagram describes information and money references, not an approved bank settlement arrangement. It assumes a later contracted provider can give a verified success event for 370,000 LAK.

```mermaid
flowchart LR
  Agency[Agency / purchaser] -->|370,000 LAK proposed order| PSP[Contracted payment provider]
  PSP -->|verified event and settlement report| Platform[Platform payment and finance records]
  Platform -->|approved authority and product only| Policy[One policy and two traveller records]
  Platform -->|reconciled allocation under signed schedule| Insurer[Insurer payable]
  Platform -->|approved entitlement only| Agent[Agent commission payable]
  Platform -->|approved fee/tax beneficiary only| Other[Tax and registration payables]
```

| Step | Example record | Required invariant / unresolved rule |
|---|---|---|
| Order | One accepted, immutable quote for 370,000 LAK, with two travellers and one insurer/product version | The quote snapshots signed rate, benefits, duration clock, tax and fee rules; here every such authority is PENDING. |
| Provider | One payment intent for 370,000 LAK; matching merchant, currency, order and provider transaction | Browser return is not proof; a timeout remains unknown until provider query/reconciliation. |
| Receipt | On verified success, debit provider clearing 370,000; credit **unallocated customer funds liability** 370,000 in this illustrative holding model | This balanced entry avoids inventing insurer, tax or fee beneficiaries. Whether this holding account is appropriate requires the finance/accounting owner's approval. |
| Issuance | Create at most one policy under a current agreement and product schedule | Product and issuance authority are PENDING, so this example cannot issue a live policy. |
| Allocation | Reverse/reclassify the holding liability to approved insurer, tax/fee and commission payables under a signed schedule | Allocation, tax and fee beneficiaries, PSP merchant fees, settlement timing and refunds are PENDING; do not post invented amounts. |
| Reconciliation | Match provider event, settlement file, bank receipt, policy and journal; route mismatches to an exception case | Define daily cut-off in Asia/Vientiane, provider fees and transaction IDs in the selected merchant contract. |

If the signed commission base is the 300,000 LAK net premium in this example and the approved rate is `r%`, the **candidate formula** is `300,000 × r / 100`, rounded by the signed rule. `XX%` is not a rate and the workbook's 4,000 allocation is not an approved alternative. The platform must not record a commission payable until the rate, base, entitlement trigger and reversal schedule are signed.

## Data movement decision matrix

The platform is the proposed shared system of record. This table does not assert a legal basis or permission to exchange personal data; each row needs approval, minimum fields, retention and access controls.

| Flow | Minimum proposed data | Purpose | Owner / evidence needed | Retention/access decision |
|---|---|---|---|---|
| Agency → platform | Agency license/KYC, authorized staff, trip and traveller identity | Eligibility, quote and telex application | Platform data owner + agency/KYC authority; collection notice and approved fields PENDING | PENDING |
| Platform → selected insurer | Issued policy, insured roster and claim-relevant fields only | Coverage administration and insurer reporting | Insurer agreement/data-sharing appendix PENDING | PENDING |
| Platform → MoCT and MoPS | Submitted telex snapshot and approved supporting documents | Independent review and joint authorization | Both ministry authority/data owners PENDING | PENDING |
| Platform → payment provider | Order reference, amount, currency, merchant and minimum payer information | Payment, refund and reconciliation | Merchant/data-processing agreement PENDING | PENDING |
| Platform → public QR verifier | Policy/telex reference, issuer, limited status and validity; masked identity where approved | Check authenticity | Insurer and ministry verification rules PENDING | PENDING; no passport number in QR URL |
| Platform → authorized border/hospital user | Only fields required by approved role and purpose | Operational verification | Role/delegation and integration contract PENDING | PENDING; log each access |
| Platform → hosting/support/telemetry operator | Encrypted data and minimal redacted logs | Operation and recovery | Laos service boundary and support access contract PENDING | PENDING |

Before live exchange, approve a field-level inventory, source of authority for each collection, access-by-role and agency scope, retention/deletion and correction rules, incident notice procedure and any permitted cross-border support path. Telex-only records must never require an insurer, policy, or insurance payment field.
