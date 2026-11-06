# eTravel commercial and telex activation approval pack

Prepared: 6 November 2026. Status: awaiting commercial values and authorized approvals. No insurer, payment channel or telex route is declared active by this document. This pack records project decisions; it is not a substitute for an executed agreement or official delegation.

Related specification: [business contracts](eTravel-business-contracts.md). Platform issuance remains under insurer agreements. Telex remains available without an eTravel purchase.

Review inputs: [package proposal and visually verified telex draft](eTravel-source-review-2026-11-06.md). Their displayed values, example `Approved` status and seals are reference material, not approval evidence.

Later source checks found the 23 September 2026 Ministry of Finance response (reference 1177), a signed 2025 MoCT/MoPS/LUD project agreement, a signed 2025 APA/LUD insurance agreement, and stamped ministry notices. Their exact applicability to this platform needs legal, product and authority review; see the candidate register below and the [source review](eTravel-source-review-2026-11-06.md). The 22 September draft reply and the file named `1357 ... Edited_Final.pdf` have blank approval fields. No located source alone activates an Insure A–E product, payment method or telex route.

Working decision records: [insurance and joint telex authority](eTravel-authority-decision-record.md), [proposed quote, funds flow and data movement](eTravel-product-funds-data-worked-example.md), and [comparable Laos hosting request and recovery protocol](eTravel-hosting-rfp-and-recovery-protocol.md). These documents prepare evidence fields and examples. They do not contain signed approvals, merchant onboarding, or provider proposals.

Next coordinated steps: [activation plan](eTravel-next-activation-plan-2026-11-06.md).

## 1. Evidence and sign-off convention

Each approved setting records: approval ID; subject and exact configuration version; approved value; approver's name, title and organization; authority/delegation reference; decision date; effective/expiry dates where applicable; evidence reference; conditions; and superseded approval ID, if any. Missing dates or references remain PENDING, never inferred.

Decision lifecycle: awaiting_input -> prepared_for_review -> approved or changes_requested/rejected. Activation is a separate event performed after approval evidence and operational checks pass. Expired, withdrawn or superseded approvals cannot authorize new activity. Chat approval of a design proposal does not establish an insurer contract, bank onboarding or ministry delegation.

For each active configuration, an authorized preparer and a different authorized activator must be recorded. No approval status changes in this pack until actual decisions are supplied. Pending rows are deliberately retained as a complete checklist.

### Located instruments requiring scope review

The read-only source root is `D:\Works\LAO UD\Documents\Projects\LUD x VSV and APA Insurance Online_On Going`. These scanned copies have visible marks but have not been independently authenticated or checked for later amendment, expiry or revocation. Record their controlled copies, translation, legal interpretation and decision owner before using any as activation evidence. The source documents' text is evidence to assess, not instructions to change platform behavior.

| Candidate source under root | Observed scope and location | Required reconciliation before activation |
|---|---|---|
| `APA Documents\Contract\BCA_LUD-APA_Tourist Insurance_10072025.pdf` (No. 0185/APA/2025, 10 July 2025; SHA-256 `9FDFC5CBBE1FE1B416E85F3D0A88D5C6577E4E1F25EA7B12676DD057CEA7379B`) | APA and LUD signatures/seals on PDF page 12. Article 1 on pages 3–4 describes an agency commission of 20% of premiums for Boten and a distinct formula elsewhere. Article 8 on page 8 states that **APA issues all policies**. | Insurer and platform legal signatories must establish whether this agreement is current and covers the new central Gold/Platinum platform, map APA to an approved insurer identity if intended, and execute an amendment or new delegation for eTravel issuance. Its historical commission and funds flow are not the proposed travel-agency `XX%` rule. **Do not activate platform issuance for APA under this text.** |
| `Official Documents\20251211_ສັນຍາໂຄງການປະກັນໄພທັນສະໄໝ_Signed.pdf` (SHA-256 `C2D6CD7AA87070F430C5E77920CEA72FB96F961BF600094F7A2899D7542A327F`) | Seven-page tripartite tourism-insurance project agreement naming MoCT, MoPS and LUD; signatures/seals and a registration mark are visible on page 7. | Authorized ministry/legal reviewers must verify the copy and translate the operative clauses. Project participation does not by itself identify delegated telex officials, approve parallel review/joint electronic issuance, approve package rates or delegate insurer policy issuance. |
| `Official Documents\Final Announcement\ຂໍ້ຕົກລົງ ຮັບຮອງລະບົບ ການອອກອະນຸຍາດ ນຳເຂົ້າ ນທທ_ເລກທີ 08-ວທ_ວັນທີ 14012026.jpeg` (SHA-256 `1FCE9D6896B3DA47CC77D6F049790F4559EBF782CE2C17C302744E061860104C`) | Stamped MoCT decision 08/ວທ, dated 14 January 2026, concerning an electronic tourist-import authorization system. | MoCT/MoPS authority owners must confirm its system identity, current effect, exact applicant/document rules, whether insurance is optional, named signers and how a joint route would be authorized. It does not itself evidence MoPS endorsement. |
| `Official Documents\Final Announcement\ແຈ້ງການ_ໂຄງການປະກັນໄພທ່ອງທ່ຽວ ທັນສະໄໝ_ເລກທີ 54-ປກສ_ວັນທີ 09012026.pdf` (SHA-256 `19CF6EDCEB8F74A4AFF37D0A3E5C27AB93BE61ABF75CADCC724F23500B21D456`) | Stamped two-page MoPS notice 54, dated 9 January 2026, addressing travel-insurance implementation. | Obtain authorized interpretation of its insurance and permit scope. It does not name this release's MoPS reviewer delegation, telex fee, response deadline or final electronic issuer. |
| `Official Documents\Final Announcement\ແຈ້ງການ_ການຈັດຕັ້ງ ປະກັນໄພທ່ອງທ່ຽວ ທັນສະໄໝ_ສະບັບ132-ວທ_23042026.pdf` (SHA-256 `6E862870C0D1B89C76C4AE0832871826A682D5385DB90A9F738137AA89C101D2`) | Stamped two-page MoCT notice 132, dated 23 April 2026, addressing travel-insurance implementation and referencing the existing tourist-import/TELEX process. | Obtain authorized interpretation of the insurance/permit relationship. It does not name this release's MoCT reviewer delegation, telex fee, response deadline or final electronic issuer. |

The signed APA agreement is a concrete conflict with the intended platform issuance model, not a reason to switch on APA or change the synthetic simulator. Its policy-issuer clause must be resolved in a current insurer instrument before live APA sales. The 2025 project agreement and ministry decisions may narrow the pending authority work after review, but cannot be treated as the named delegations or acceptance records listed below.

## 2. Insurer activation register

Codes below remain proposals. One insurer may launch independently once all its applicable gates pass; incomplete insurers do not block an approved insurer.

| Working insurer | Proposed code | Legal entity | Agreement reference / version | Effective / expiry | Authorized signatories | Approved product/rate schedule | Commission approval | Activation |
|---|---|---|---|---|---|---|---|---|
| Insure A | 001 | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure B | 002 | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure C | 003 | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure D | 004 | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |
| Insure E | 005 | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | NOT ACTIVE |

Each linked schedule must cover actual enabled Gold/Platinum combinations, duration bands, eligibility, coverage clock, pricing/rounding, currency/charges, cancellation/refund/amendment treatment, delegated issuance scope, reporting and settlement rules. Product approval does not imply that the agreement is signed, and a signed agreement does not imply that the products have passed activation.

Package-specific product sign-off fields: confirm the six proposed Gold bands and four proposed Platinum bands; decide whether Platinum 1–3 days is unavailable; confirm each displayed net premium and total; resolve the cross-band references in Platinum `D14` and `E14`; approve age-specific and `Not Included` benefits; define whether any `Sum Insured` headline may aggregate mutually exclusive limits; approve the 10% tax and 20,000 registration fee treatment and currency. The workbook has no per-insurer schedule, so apply no figure to Insure A–E until an insurer scope is signed.

User proposal decision on 6 November 2026: Platinum `D14` should derive from Gold `F14` and Platinum `E14` from Gold `G14`. The recalculated proposed net premiums are 1,197,000 and 1,797,000, with proposed totals 1,336,700 and 1,996,700 using the workbook's existing tax/fee assumptions. Source workbook values remain 450,000 and 660,000 net, so product approvers must see both sets and approve the revised schedule explicitly before activation. This decision does not assign the revised figures to any Insure A–E agreement.

## 3. Payment provider selection and acceptance

| Requested channel | Selected bank/gateway legal name | Merchant approval/reference | Currency / beneficiary / settlement cycle | Refund / verification acceptance | Approval owner | Activation |
|---|---|---|---|---|---|---|
| Lao QR | PENDING | PENDING | PENDING | PENDING | Platform finance owner + provider onboarding owner | NOT ACTIVE |
| Visa/Mastercard | PENDING | PENDING | PENDING | PENDING | Platform finance owner + card acquirer owner | NOT ACTIVE |
| Alipay | PENDING | PENDING | PENDING | PENDING | Platform finance owner + provider onboarding owner | NOT ACTIVE |
| WeChat Pay | PENDING | PENDING | PENDING | PENDING | Platform finance owner + provider onboarding owner | NOT ACTIVE |
| Cross-border via Lao LAPNet | PENDING | PENDING | PENDING | PENDING | Platform finance owner + contracted bank/provider owner | NOT ACTIVE |

A provider may support multiple rows, but approval of one method does not enable another implicitly. Record commercial fee bearer, FX handling where applicable, provider deadline commitments and reconciliation requirements in its linked schedule. Credentials and full bank details belong in restricted systems, not this shared document.

Acceptance evidence must cover success, failure, pending/expired payment, duplicate and out-of-order notifications, ambiguous timeout recovery, mismatched currency/amount, overpayment, refund and settlement reconciliation. Unsupported provider capabilities require an explicitly approved operational procedure before activation.

## 4. Numeric commission approval sheet

| Insurer | Gold rate | Platinum rate | Eligible base / currency / rounding | Accrual and eligibility trigger | Payout cycle / hold period | Refund and dispute treatment | Insurer + platform finance approval |
|---|---|---|---|---|---|---|---|
| Insure A | XX% — PENDING | XX% — PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |
| Insure B | XX% — PENDING | XX% — PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |
| Insure C | XX% — PENDING | XX% — PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |
| Insure D | XX% — PENDING | XX% — PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |
| Insure E | XX% — PENDING | XX% — PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |

A common rate can fill several rows only when its approval explicitly covers those insurers/categories. An unavailable category is marked NOT OFFERED, not 0%. Numeric zero is valid only when zero commission is explicitly approved. XX is never parsed as a rate.

For this release, every enabled insurer/category requires an approved numeric commission rule before sales activation. Deferred commission configuration is not an activation path in this release. Record rule version and effective dates; accepted sales preserve their applicable snapshot.

The package proposal contains a flat 4,000 agent allocation and other fixed distributions before an APA/LUD 60/40 remainder split. The sign-off must state whether those are applicable, superseded by `XX%`, or combined under an explicit formula. None is live until its beneficiaries, base and authority are approved. The fixed USD display divisor of 22,000 likewise needs an approved rate source, timestamp and display/settlement rule before use.

Required calculation examples supplied for approval: ordinary sale; group sale; fee/tax separation; rounding boundary; partial refund; full cancellation before payout; reversal after payout; dispute hold. Show input premium, eligible base, percentage, rounded commission and journal/reversal result. Values remain pending until numeric rules are provided.

## 5. MoCT and MoPS official delegation register

The user has assigned MoCT and MoPS as participating telex approval organizations. This assigns organizational responsibility in the design; it does not identify an official or establish statutory/delegated powers. Use the project acronyms until official department names are supplied.

| Required slot | Organization | Department | Official name / title | Delegation reference / validity | Permitted actions and route scope | Substitute / escalation official | Status |
|---|---|---|---|---|---|---|---|
| MOCT-PRIMARY | MoCT | PENDING | PENDING | PENDING | PENDING | PENDING | UNASSIGNED |
| MOCT-SUBSTITUTE | MoCT | PENDING | PENDING | PENDING | PENDING | PENDING | UNASSIGNED |
| MOPS-PRIMARY | MoPS | PENDING | PENDING | PENDING | PENDING | PENDING | UNASSIGNED |
| MOPS-SUBSTITUTE | MoPS | PENDING | PENDING | PENDING | PENDING | PENDING | UNASSIGNED |

Scope must explicitly identify authority to review, request changes, approve, reject, issue, amend and revoke. Delegations can grant different subsets. Substitute access follows a valid recorded delegation and substitution period, not automatic elevation. Configuration administrators cannot fill in for missing government authority.

**User's proposed routing and issuer decision, 6 November 2026: parallel MoCT and MoPS review, followed by joint issuance by both ministries.** Each ministry receives the same immutable submitted telex snapshot and records its own inspection and approval decision independently. The proposed issuance gate requires an approved decision from both ministries on the same snapshot; after the separate telex fee gate, the platform generates one authorization with both ministries' attributable electronic endorsements and a verification reference. Neither ministry alone may issue it. A changes request pauses issuance and returns the case for applicant revision, while a rejection prevents issuance and enters the configured appeal/new-application path. A resubmission creates a new snapshot version and reopens both ministry decisions unless an approved amendment rule permits narrower review. Named officials, valid joint-issuance delegations, the legal effect and signing method of each endorsement, substitutes, rejection/appeal rules and formal route approval evidence remain PENDING. This design choice does not activate the route.

The visually reviewed draft has two inspection rows and two separate head-of-department approval/seal areas. Capture inspector identity/contact/date independently from approver identity/decision/endorsement for each ministry. The printed two-panel layout does not settle the order or legal effect of decisions. An example `Approved` label or seal image cannot serve as a recorded delegation.

## 6. Telex requirements approval sheet

The following is a proposed collection checklist for authority review, not a claim that a ministry has mandated these documents. Store only documents/fields approved for the route and its purpose.

| Proposed requirement | Proposed evidence or data | Applicability decision | Approvers |
|---|---|---|---|
| Agency eligibility | Approved agency identity and valid travel-agency license | PENDING document version/validity rules | MoCT/MoPS within delegated scope |
| Authorized applicant | Staff membership and authority to submit for the agency | PENDING evidence form | MoCT/MoPS within delegated scope |
| Tour/group request | Group name/reference, dates, border access and applicant declaration | PENDING official form/fields | MoCT/MoPS within delegated scope |
| Traveller manifest | Name, nationality, passport details and other approved traveller fields | PENDING exact fields and validation | MoCT/MoPS within delegated scope |
| Itinerary | Destinations, accommodation/contact and other route-specific information | PENDING mandatory/optional fields | MoCT/MoPS within delegated scope |
| Supporting contracts/letters | Tour contract, invitation or authorization evidence where applicable | PENDING required document list | MoCT/MoPS within delegated scope |
| Identity-document copies | Copies only if specifically required; define access and retention | PENDING collection justification/rules | MoCT/MoPS within delegated scope |
| Insurance reference | Optional eTravel link; any separate external-evidence condition must be explicit | eTravel purchase remains optional; external evidence rules PENDING | MoCT/MoPS within delegated scope |
| Permit display and verification | Document code/name, QR target, authorization status, issuing system/footer | PENDING numbering, verification and endorsement rules | MoCT/MoPS within delegated scope |
| Multi-page manifest | Numbered continuation pages and repeated traveller headers when group exceeds the first-page capacity | PENDING approved print layout | MoCT/MoPS within delegated scope |

Both supported paths: (A) telex plus an optional linked eTravel policy; (B) telex without an eTravel application, purchase, insurer selection or insurance payment. Mandatory fields cannot depend on a platform policy ID. An insurance purchase failure cannot prevent an otherwise eligible telex-only submission or issuance. If separate insurance evidence is required by an approved authority route, allow approved external evidence without forcing a platform purchase.

Telex with eTravel shares trip input but retains a distinct manifest snapshot, application reference, approval history, fee order and authorization. Changes and refunds in one service do not silently change the other.

## 7. Fee and authorization schedule

| Setting | Value requiring approval | Approval owner |
|---|---|---|
| Fee model | PENDING: explicitly free, per application, per traveller or approved alternative | Designated MoCT/MoPS authority + platform finance owner |
| Amount / currency / rounding / applicable charges | PENDING; an unknown fee is not zero | Designated authority + finance owner |
| Collection timing | PENDING; prior design proposes after approval | Designated authority + finance owner |
| Beneficiary / settlement / receipt issuer | PENDING | Designated authority + finance owner |
| Withdrawal/rejection/refund/amendment fee treatment | PENDING | Designated authority + finance owner |
| Authorization validity / entry conditions | PENDING | Designated telex authority |
| Amendment / revocation / appeal rule | PENDING | Designated telex authority |
| Final issuer and electronic endorsement | Proposed joint MoCT/MoPS issuance; official delegation, endorsement method and approval evidence PENDING | Designated MoCT and MoPS authorities |

An approved free route explicitly passes the fee gate without a payment record. A paid route requires its own verified telex payment under the approved timing rule. Insurance payment never satisfies or substitutes for an unrelated telex fee.

## 8. Exception deadlines and escalation schedule

Every deadline needs a numeric value and unit, clock start, elapsed versus business time, service hours, timezone, holidays, permitted pauses, escalation contact and recorded approval. Use Asia/Vientiane for the proposed operational clock; business calendars and exact durations remain unapproved. No timeout implies government approval, successful payment or insurer authorization.

| Case | Accountable owner | First response | Resolution/review target | Escalation owner |
|---|---|---|---|---|
| Payment pending or ambiguous | Payment operations | PENDING | PENDING | Named provider contact + platform finance owner |
| Paid but policy unissued | Platform insurance operations | PENDING | PENDING | Platform contract owner + insurer liaison |
| Amount mismatch / duplicate payment | Finance reconciliation owner | PENDING | PENDING | Finance approver + provider contact |
| Agreement suspension after payment | Platform contract owner | PENDING | PENDING | Insurer signatory + refund approver |
| Refund or commission dispute | Platform finance owner | PENDING | PENDING | Insurer commercial approver |
| MoCT review overdue | MOCT-PRIMARY or valid substitute | PENDING | PENDING | Named MoCT escalation official |
| MoPS review overdue | MOPS-PRIMARY or valid substitute | PENDING | PENDING | Named MoPS escalation official |
| Conflicting ministry decisions | Configured final decision owner | PENDING | PENDING | Designated MoCT and MoPS escalation officials |
| Requested applicant corrections | Assigned reviewer / agency applicant for response | PENDING | PENDING | Relevant ministry escalation official |
| Missing/expired delegation or absent official | Relevant ministry authority administrator | PENDING | PENDING | Relevant ministry escalation official |
| Telex fee mismatch/refund | Finance owner + designated telex authority | PENDING | PENDING | Authority fee approver |
| Document generation/integration outage | Platform operations | PENDING | PENDING | Service incident owner + affected authority/provider |

Deadlines trigger reminders and escalation. Automatic rejection, expiry, closure or reassignment requires its own approved rule; it cannot be inferred from a missed target. Applicant changes and approved pauses preserve timestamps and clock history.

## 9. Independent activation gates and acceptance evidence

Insurer/category sale gate: approved permanent identity/code + current signed issuance agreement + approved product/rate schedule + approved numeric commission rule + at least one approved usable payment method + recorded acceptance results + independent activation sign-off.

Payment channel gate: executed provider/merchant onboarding + approved commercial settings + documented verification/reconciliation/refund behavior + acceptance evidence + authorized activation.

Telex route gate: valid named MoCT/MoPS delegations for the configured route + approved decision order/issuer + approved requirements + explicit approved fee or free status + approved deadlines/escalations + acceptance evidence + authorized activation. No eTravel commercial activation is part of this gate.

Scope activation to the approved combination: one ready insurer can sell while another is pending; one ready payment method can operate while other channels are disabled; a ready telex route can operate while insurer sales are disabled.

Required end-to-end acceptance: insurance purchase through policy issuance; duplicate/unknown payment handling; approved commission calculation and cancellation reversal; both telex paths; telex-only with insurer sales disabled; approved free and paid routes where offered; unauthorized/expired delegation rejection; duplicate authorization request; traveller amendment re-review; deadline escalation without auto-approval. Record run/version, expected/actual result and authorized acceptance owner. These tests have not been run against an application.

## 10. Current sign-off status

| Approval bundle | Status | Missing inputs |
|---|---|---|
| Insurer agreements/product schedules | AWAITING INPUT | Determine whether APA agreement 0185/APA/2025 is current and amend its insurer-only issuance clause for the proposed platform; map any insurer to A–E; approve central product/rate and commission schedules |
| Payment providers | AWAITING INPUT | Provider selections, merchant onboarding, commercial and integration acceptance |
| Numeric commission | AWAITING INPUT | Rates, base, rounding, timing, settlement and reversal rules |
| Personal-data sharing | AWAITING INPUT | Approved agency, insurer, ministry, payment and verification data flows; legal basis, minimum fields, access, retention, approvers and signed evidence |
| MoCT/MoPS delegations | AWAITING INPUT | Interpret the signed project agreement and decisions 08/54/132; parallel review and joint issuance proposed by user; named departments, officials, delegated scopes, substitutes and formal route/issuer approval pending |
| Telex requirements/fees | AWAITING INPUT | Approved document/field list, fee or free declaration, validity and electronic endorsement rules |
| Exception deadlines | AWAITING INPUT | Numeric response/target values, calendar, pauses and named escalation contacts |
| Hosting/operator and recovery | AWAITING INPUT | No comparable written proposal or witnessed recovery result; Laos production/data-management boundary and named support owners pending |

The requested approval-based completion criteria are not yet met. This pack makes every outstanding decision reviewable without manufacturing contractual consent or official appointments.

**Execution check, 6 November 2026:** The controlled-source inventory under `D:\Works\LAO UD\Documents\Projects\LUD x VSV and APA Insurance Online_On Going` was checked against the authority and commercial plan. The located APA/LUD agreement 0185/APA/2025 still assigns issuance to APA in Article 8; the located ministry project agreement and notices do not name this release's joint telex signatories or delegated scope. No current instrument was identified that approves an Insure A–E legal-entity mapping, eTravel issuance delegation, Gold/Platinum schedule, numeric commission, method-specific merchant acceptance, or field-level data sharing. This is a source-inventory result, not a legal determination that no later instrument exists. The authorized contract, ministry, finance and data owners must supply and review current signed instruments before any corresponding row can change from `AWAITING INPUT` or `NOT ACTIVE`. Telex-only remains an independent proposed path without a required eTravel purchase.

**Follow-up inventory check, 6 November 2026:** The same source root contains 347 files and no file with a modification date on or after 5 November 2026. No newly supplied instrument was available to fill an approver, scope, effective/expiry date or evidence reference in the activation rows. The located candidate instruments above retain their recorded limitations; no synthetic insurer, payment or ministry setting is promoted to live.

## 11. Synthetic build evidence, separate from activation evidence

On 6 November 2026, the isolated application checkout passed TypeScript typecheck, production build, formatting, a zero-high production dependency audit, and 34 desktop/mobile browser checks. The initial API/domain run passed 58 of 59 checks because the documented Laragon `pg_dump.exe` path was absent. PostgreSQL 17.11 client binaries were then installed from the [EDB Windows binary distribution linked by PostgreSQL](https://www.postgresql.org/download/windows/) at `D:\bst_AgentsWorkspace\Tools\postgresql-17.11\bin`; setting `PG_BIN` to that directory, `npm run verify` **PASS** (59/59 API/domain checks and build), `npm run db:restore-drill:synthetic` **PASS** (23 tables, non-bypass runtime role, one decrypted owner-scoped case and denied cross-tenant/foreign-owner reads), and `npm run db:restore-drill` **PASS** (23 tables, non-bypass runtime role; the local source contained no encrypted payload). These checks used the local PostgreSQL 17 Docker container. A new API check proves that the security review may approve a telex-only snapshot first, that the case remains pending, and that only a later tourism approval makes its synthetic status `DEMO_APPROVED`. Existing tests continue to cover simulated payment and bind. This is **engineering evidence only**: no real insurance coverage, official telex authorization, signed commercial rule, provider acceptance or measured Laos recovery is implied.

**Earlier hosted CI, 6 November 2026 (Asia/Vientiane): PASS.** At that checkpoint, draft [PR #10](https://github.com/bstBizEra/eti/pull/10) had head `8f78bb324fad1484c08137abf1d60769d63e32ae`. [Verify eTravel run 42096482964](https://github.com/bstBizEra/eti/actions/runs/42096482964), event `pull_request`, started 5 November 2026 at 19:42:43 UTC and completed at 19:48:10 UTC. The `verify` job (ID `127487748052`) concluded `success`; every recorded step concluded `success`, including PostgreSQL 17 setup/migration, format, `npm run verify`, container build/readiness and production-mode smoke, synthetic restore, production dependency audit, and 34/34 browser checks. The checkout log confirms the **tested SHA** was GitHub's PR merge commit `c41d5ca0562d20bbb6a359b5e6051ce6d658acae` (`8f78bb3` merged into base `6739168eaa101dc177cb1aafa9d6f8e9ad82109a`), not an exact-head checkout.

**Latest application-code CI and officer inspection, 6 November 2026 (Asia/Vientiane):** PR #10 was open and ready for review at application head `1c5779d1afe595ea25c3c506260969ec9553e51e`. [Verify eTravel run 42104004687](https://github.com/bstBizEra/eti/actions/runs/42104004687) concluded `success`; its checkout log identifies tested PR merge SHA `a089fd1e18b7f37df2d15dbd7c9fe03349dabef2` (head `1c5779d` merged into base `6739168`), with all recorded job steps successful, including format, verification, restore, container startup, audit and browser journeys. A local synthetic TeleTour-only case (`ET-2026-2718A682`, version 1) was opened in the running MoPS officer web app: permitted traveller name/nationality, itinerary and unverified licence declarations were visible; the MoCT stage said it had not decided; the outcome was blank; the page marked the action as demonstration-only. No official decision was made. No human reviewer has been requested or has submitted a decision: the repository currently exposes only the PR author as a collaborator. The PR remains unmerged and the human review gate is **PENDING**. Both CI results are synthetic engineering evidence, not insurer, ministry, payment, data-sharing or hosting approval.
