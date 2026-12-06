# UX Flow and Design System

Version 1.8 · 19 October 2026 · Proposed design baseline.

## Customer mobile and mini app

1. Welcome and OIDC/social sign-in → choose individual or authorised company context.
2. Individual purchase: a traveller may buy cover for themself and named friends in one checkout. Enter trip dates and each insured person's details → compare the centrally governed package's eligible tiers and participating insurers → inspect the selected insurer's terms and per-person coverage → accept the exact quote and terms → pay → track bind by the selected risk-bearing insurer → download the eTravel-issued ePolicy/certificate when authorised and issued. The purchaser and insured people are distinct records; one purchaser does not gain blanket access to a friend's private claims or medical data. Individual purchases do not enter TeleTour, regardless of the number of insured people.
3. Tour-group insurance may be the **first** task or start while TeleTour is under review. Reuse the same case, trip and traveller roster: choose a participating insurer for an approved central package tier → review each person's terms and exact total → accept terms → select a payment method → track verified payment. An approved **eTI project contract** may follow payment using one common layout, with notification to the assigned insurer's scoped eTI portal account and registered email under an agreed contract. This interim document records the transaction and request; it is not the final ePolicy or evidence of coverage. The email contains a case reference and secure portal link, not traveller or policy data. The insurer may pre-review while TeleTour proceeds. A real group ePolicy remains **insurance issuance pending** until the applicable TeleTour permit is approved, the selected insurer confirms bind for the matching insured set, and eTravel's issuance authority is evidenced; eTravel then issues/publishes the ePolicy naming that insurer as risk bearer. Current local code provides only a provisional demonstration record; central package approval, document wording and delegated issuance authority are pending.
4. Separate TeleTour may be the **first** task for an authorised tour operator, or open after insurance checkout. Reuse the same trip and traveller records; add planned entry and exit **Border of Access** checkpoints, travel plan, guide, stays and vehicle assignments. The operator declares each vehicle's licence, expiry and capacity, assigns each saved traveller to exactly one vehicle, and reviews the assignment before freezing the version. Duplicate, missing, stale and over-capacity assignments block submission. For Lao destinations and stays, select **Province → District → Village** in that order, showing Lao and English names; changing a parent clears its child selections. Border of Access is a separate planned crossing selection, not a village or proof of actual entry. Preview the exact roster, locations, access points and evidence, submit a frozen version, and track each authorised review. While approval is pending, the operator may open insurance and complete its separate checkout using the current shared data. A material change creates a new TeleTour version and may require insurance re-quote or endorsement; never reuse an old approval for a changed roster or itinerary. Hide TeleTour for individual purchases, including purchases for friends.
5. Refund, Claim, SOS Center and Hospitals are separate service tasks. A refund shows insurer cancellation and money return independently. Claims attach to the relevant certificate and insurer. SOS intake remains reachable without confirmed coverage. Hospital listings identify the insurer network and source freshness; clinical acceptance and insurer payment guarantee are separate decisions.
6. Every pending or failed external step displays its real status, last update, next action and support reference. A payment screen or QR never says covered. If the mini app host limits upload, identity or payment, launch an approved secure web handoff and return to the same case.

### Workspace menu

Customer and group-operator navigation follows **Overview → Insure Application → Tele Tour Contract (group operators only) → Refund → Claim → SOS → Hospital Directory → Settings**. Insure Application opens the insurance case list and checkout; Tele Tour Contract opens a paginated group-case list with reference search and a tour-focused plan, evidence and review view. Either menu can create a group trip. Both views use the same saved case, dates, destination and roster, while insurance and TeleTour submit separate immutable snapshots and show separate statuses. Insurance may capture an optional planned entry checkpoint; TeleTour reuses it and collects or amends planned entry and exit, itinerary, guide, stays and vehicle in its own view. The latest TeleTour entry declaration is shown in insurance review when available. The same per-traveller QR handles are visible from either group view. Settings opens the existing profile editor. Refund, Claim, SOS and Hospital Directory have distinct informational screens in the local demonstration; they do not submit a request, contact emergency services or assert a verified provider network. Officer review and insurer workspaces keep their purpose-scoped menus. At tablet and phone widths, the menu scrolls horizontally so every item remains reachable by touch and keyboard.

### Insurance checkout screen structure

1. **Cover & travellers:** call the screen an application, not policy issuance. On a wide screen, place shared destination, optional planned-entry Border of Access, planned travel dates and requested cover dates, and one placeholder insurer choice in the 70% column. TeleTour pre-fills any saved entry declaration and adds its own exit checkpoint; the user need not enter the same checkpoint again. Place one package choice in the 30% column: Gold by default when eligible, Platinum only for eligible dates. Recalculate the inclusive-day price band when dates change; never turn a requested date into confirmed policy effect. Show the selected package's proposed benefits, limits and exclusions across the section width. Beneath it, show traveller entry, a plainly fictional example outside the saved roster, a CSV template, and staged CSV/XLSX import preview. On a phone, stack these in reading order.
2. **Review & payment:** show the frozen insured people, insurer, package/terms version, requested dates, per-person price, exact total and currency before consent. Offer Card and Lao QR as exclusive choices. The local choices are simulation controls without card collection, payable QR or provider settlement.
3. **Status & documents:** show payment, selected insurer bind/eTravel issuance and group TeleTour separately. After synthetic payment, show only an eTI provisional confirmation and case reference; the approved project contract and eTravel ePolicy remain unavailable. A paid group may prepare one opaque QR per traveller while insurance issuance is pending and TeleTour is not submitted. The same QR shows the two independent synthetic statuses. Display an ePolicy number and download only after authoritative insurer bind and authorised eTravel issuance in a future contracted integration.

The supplied `bank-icon.png` is a composite of bank/payment marks, not insurer marks. Do not display those brands as enabled payment options or insurer identities until the exact providers, asset rights and payment contracts are confirmed. The local A–E insurer letters remain explicit placeholders.

## ADR-011 group user flow for owner review

**PROPOSED, not authorised for live use.** The user-defined model is a government travel service led by the Ministry of Culture and Tourism and Ministry of Public Security. The Ministry of Finance governs the policy framework and a central package with common coverage terms per tier; the traveller chooses a participating risk-bearing insurer. An authorised group operator may start with insurance or TeleTour; each uses the same case, trip and traveller records but has independent statuses and immutable submitted versions. Insurer pre-review and TeleTour review may run in parallel. After verified payment, an approved eTI project contract and assigned insurer portal/email notification may precede final insurance issuance. `eTI_Project_Contract_Template.html` is an unapproved interim layout, distinct from the final ePolicy. After the applicable permit is approved, eTI adds its reference and matching policy-request snapshot to the insurer case. The selected insurer's verified bind and an approved delegation to eTravel are required before eTravel issues/publishes any real ePolicy or certificate. This retains the BRD/PRD/FRD/FSD issue guard; payment before permit still needs signed collection, cancellation and refund terms. A–E, Gold/Platinum rates and all current payment, bind and review outcomes remain demonstrations.

```mermaid
flowchart TD
    A[Authorised operator selects company] --> B[Create shared trip and traveller roster]
    B --> V[Create one QR per traveller; show independent statuses]
    V --> C{Which task first?}
    C -- Insurance --> D[Choose approved insurer product; inspect terms and total]
    C -- TeleTour --> J[Open or resume TeleTour with shared trip and roster]
    D --> E{Payment collection terms approved?}
    E -- No --> X[Stop before real payment; show next action]
    E -- Yes --> F[Verify payment with provider]
    F --> G[eTI project contract on approved terms; insurer policy pending]
    G --> U[Notify assigned insurer portal account and send minimal email alert]
    U --> W[Insurer may pre-review; no bind before permit]
    G --> J
    J --> K[Add entry and exit, plan, guide, stays, vehicle and licence evidence]
    K --> L[Preview and submit immutable TeleTour version]
    L --> M[Assigned Tourism and Public Security review]
    L -->|Insurance can start during review| D
    M -->|Approved| N[Verify approved version and show permit approved]
    M -->|Correction| O[Create new version; reassess permit and insurer impact]
    M -->|Rejected| P[Show permit rejected; request insurer cancellation and payment refund assessment]
    G --> H{Verified payment and current permit approved?}
    N --> H
    H -- No --> T[Show current payment and permit statuses; no real policy]
    H -- Yes --> Y[Update insurer portal case with approved permit and policy-request snapshot]
    Y --> R{Insurer bind confirmed for matching insured set and permit?}
    R -- Yes --> Z{eTravel issuance authority and approved wording verified?}
    Z -- Yes --> S[eTravel issues ePolicy naming selected insurer as risk bearer]
    Z -- No --> T
    R -- No or unresolved --> T
    S --> Q[Per-traveller QR shows insurance and permit separately]
    T --> Q
    O --> Q
    P --> Q
```

Both starting paths are selected for the design; **central package, interim contract and final ePolicy authority remain unapproved for live use**. Without approved eTI wording and signature authority, the current post-payment provisional record remains a demonstration and cannot be labelled an effective project contract. Neither record is an ePolicy, certificate or evidence of coverage. The insurer portal receives an assigned, purpose-scoped pre-review task after verified payment, then the approved permit reference after government approval; the email is only a notification to sign in. Insurer users may access only assigned cases and required fields. If the applicable payment, cancellation and refund rules are not agreed, keep the quote pending and do not collect. TeleTour remains available only to the authorised group operator, never to individual purchases, including purchases for friends. The flow must show text statuses and next actions on phone and desktop; final Lao copy requires product and linguistic review.

| Event | Insurance result | TeleTour result and operator action |
| --- | --- | --- |
| Insurance checkout completed, TeleTour not opened | In the target flow, show verified payment and the eTI project contract separately; insurer pre-review may be pending, but there is no insurer policy or certificate. In the current demonstration, show the provisional record instead of an issued project contract. | **Not applied**; the operator may immediately open the separate TeleTour form with the frozen roster. |
| TeleTour submitted before insurance checkout | **Not started**; the operator may use the same trip and roster to choose a product and pay while permit review is pending, subject to approved collection and refund terms. | Keep the submitted version and its actual review status; insurance checkout does not approve it. |
| Insurer pre-review declines while TeleTour is in progress | No policy or coverage; show the insurer's verified reason and start the agreed alternative-quote or refund assessment. | Keep the separate TeleTour state; changed insured people or dates require a new snapshot and applicable review. |
| TeleTour returned for correction | Keep the insurer's last verified state; assess endorsement, re-quote or cancellation if insured people, dates or cover change. | Create and submit a new immutable version; earlier decisions do not approve it. |
| TeleTour rejected before bind | No certificate; reconcile any collected payment and start the contractually permitted refund or reversal. | **Rejected** with reason, reference and next action. |
| Permit revoked or a later TeleTour version rejected after bind | Do not silently cancel an issued policy or promise a full refund. Ask the insurer for the applicable cancellation or endorsement decision and track money return separately. | Preserve the authority's latest verified result; a new version needs its own review. |
| Refund requested or completed | Show cancellation requested, insurer decision, refund pending and provider-confirmed refund as separate events. Change coverage only on the insurer's authoritative response; a refund request alone does not cancel it. Show a denial or failed transfer with reason and support reference. | Preserve the last verified permit result; a refund does not approve or revoke a permit. |
| Guide, licence, stay or itinerary materially changed | Keep the insurer's last verified state; assess whether the policy requires an endorsement. | Submit a new version and repeat applicable ministry review. |
| Traveller roster, trip dates or cover changed | Recheck eligibility and insured-set hash; obtain the insurer's re-quote, endorsement or cancellation decision before showing revised cover. | Submit a new version for applicable review; do not attach old approval to the changed group. |
| Partner response missing or conflicting | **Cannot confirm**; reconcile against the insurer and payment provider before changing status. | **Cannot confirm** for the affected authority result; preserve the last verified decision and reference. |

Before replacing placeholder insurers A–E, obtain the Ministry of Finance approved **inbound travel** central package, common coverage and versioned rate rules; each insurer's participation, eligibility, risk/bind and delegated eTravel issuance contract, group certificate model, effective-date and pre-permit rule, cancellation/refund terms and written logo permission. Common coverage does not itself prove identical real premiums. An outbound travel listing does not establish an inbound eTravel offer. The 11 June workbook is labelled a proposal, and a local policy-style file or logo asset does not establish those approvals.

## One QR, two independent status results

For a tour group, issue one opaque QR reference per traveller-trip membership, not one QR for the whole group. The same QR resolves the two independent workflows through their shared trip and traveller reference; it contains no passport, policy or permit data. A permitted scan displays **Insurance** (for example: not started, payment pending, insurer issuance pending, issued future, active, expired, cancelled or cannot confirm) and **TeleTour permit** (not applied, draft, submitted, under review, approved, returned, rejected, revoked or cannot confirm) as separate labelled results, with source and last-checked time. When insurance starts first, TeleTour shows **Not applied** until opened; when TeleTour starts first, insurance shows **Not started** until checkout begins. A group QR never turns permit approval into coverage, or coverage into permit approval. A stale, missing or conflicting source yields **Cannot confirm** for the affected result, not a green combined badge. Show the next action for each result; authenticated officers receive only their purpose- and case-scoped fields. An individual purchase, including insurance bought for friends, has insurance verification only and no TeleTour workflow. Scanning never records border entry or exit by itself; an authorized officer confirms an actual event separately.

Local demonstration: the QR carries a random lookup token in the browser fragment. A signed-in case owner or operator can request separate synthetic statuses; the lookup token alone grants no access. Officer/public scanning, official source freshness and real policy/permit states are pending partner and authority contracts.

Every traveller QR card (wallet, group certificates, ePolicy, verification and TeleTour contract) prints an 8-character **Reference** under the code, shown as `XXXX-XXXX` (UX test finding 7). It is the first 40 bits of SHA-256 of the QR token in Crockford base32 (`shared/qrRef.ts`), so it carries no personal data, and the border list's `qr_ref` uses the same derivation; it only finds a row on the officer's downloaded list and proves nothing alone. The border and hospital phone screens always offer the camera button; where the browser has no QR reader the button says so and points to typing the reference (border) or pasting the link (hospital). Typing a short reference at the hospital desk is PENDING: it needs a rate-limited server lookup.

## Officer responsive web

Assigned queue → scoped case snapshot → documents and validation flags → decision with reason/reference → audit trail. Ministry of Culture and Tourism and Ministry of Public Security roles see only their assigned stage and permitted fields. The portal scales from wide desktop table to tablet and phone cards, with filters available without horizontal overflow. No officer can infer another tenant's records by changing an ID.

## Status words and chip colours

One dictionary, `src/status.ts`, gives every status code a single word and a single kind, and every portal reads it (UX test finding 9, 6 December 2026). The kind decides the chip colour:

| Kind | Chip | Meaning |
| --- | --- | --- |
| Waiting | amber (`.badge.pending`) | Someone else acts next: a ministry, the insurer or the payment. |
| Needs action | blue (`.badge.info`) | The person looking at the screen acts next. |
| Done | green (`.badge.success`) | Finished by a real authority. No synthetic status uses it. |
| Demo finished | grey, outlined (`.badge.demo`) | Finished in the demonstration only: no coverage or approval. |
| Blocked | red (`.badge.danger`) | Declined, failed, rejected or cannot be confirmed. |
| Idle | grey (`.badge.neutral`) | Not started, not applicable or not issued. |

An unknown code reads as waiting, never done, and the border app shows **Cannot confirm** for it. A chip always carries its word; colour is never the only signal. Portal-specific states (agency stages, endorsement requests, refunds) map to the same kinds.

## Proposed tokens

| Token | Value | Use |
| --- | --- | --- |
| Primary deep teal | `#0B9275` | Primary actions, active navigation, focus context. |
| Brand mint | `#69C6B5` → `#3DB389` | Controlled highlights and brand accent. |
| Charcoal | `#252C34` | Primary text and headings. |
| Surface | `#FFFFFF` | Cards and form background. |
| Canvas | `#F5F8F7` | Page background. |
| Error | `#B42318` | Blocking validation and destructive alerts, subject to contrast testing. |

Implemented tokens live in `src/tokens.css` and are described in `DESIGN.md` (Tokens v2 and kit, 3 December 2026); they add an info status, portal accents, a chart palette and an opt-in dark palette. Use semantic status tokens, never color alone. Minimum target size and contrast follow the QA document's WCAG 2.2 AA assessment target. Use clear Lao and English labels after legal and linguistic review; dates and currency must show local context while server records remain timezone aware. The visual direction is a review baseline; final logo, icon assets, host mini app constraints and translations require owner approval.
