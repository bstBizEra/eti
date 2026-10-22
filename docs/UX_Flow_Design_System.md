# UX Flow and Design System

Version 1.8 · 19 October 2026 · Proposed design baseline.

Interactive visual companion: [`eTravel_Data_Flow_Journey.html`](eTravel_Data_Flow_Journey.html). This diagram illustrates the data flow and step-by-step journey; this document and `Decision_Register.md` govern the underlying proposed behavior and open decisions.

## Customer mobile and mini app

1. Welcome and OIDC/social sign-in → choose individual or authorised company context.
2. Individual purchase: a traveller may buy cover for themself and named friends in one checkout. Enter trip dates and each insured person's details → compare the centrally governed package's eligible tiers and participating insurers → inspect the selected insurer's terms and per-person coverage → accept the exact quote and terms → pay → track bind by the selected risk-bearing insurer → download the eTravel-issued ePolicy/certificate when authorised and issued. The purchaser and insured people are distinct records; one purchaser does not gain blanket access to a friend's private claims or medical data. Individual purchases do not enter TeleTour, regardless of the number of insured people.
3. Tour-group insurance may be the **first** task or start while TeleTour is under review. Reuse the same case, trip and traveller roster: choose a participating insurer for an approved central package tier → review each person's terms and exact total → accept terms → select a payment method → track verified payment. An approved **eTI project contract** may follow payment using one common layout, with notification to the assigned insurer's scoped eTI portal account and registered email under an agreed contract. This interim document records the transaction and request; it is not the final ePolicy or evidence of coverage. The email contains a case reference and secure portal link, not traveller or policy data. The insurer may pre-review while TeleTour proceeds. A real group ePolicy remains **insurance issuance pending** until the applicable TeleTour permit is approved, the selected insurer confirms bind for the matching insured set, and eTravel's issuance authority is evidenced; eTravel then issues/publishes the ePolicy naming that insurer as risk bearer. Current local code provides only a provisional demonstration record; central package approval, document wording and delegated issuance authority are pending.
4. Separate TeleTour may be the **first** task for an authorised tour operator, or open after insurance checkout. Reuse the same trip and traveller records; add planned entry and exit **Border of Access** checkpoints, travel plan, guide, stays and vehicle assignments. The operator declares each vehicle's licence, expiry and capacity, assigns each saved traveller to exactly one vehicle, and reviews the assignment before freezing the version. Duplicate, missing, stale and over-capacity assignments block submission. For Lao destinations and stays, select **Province → District → Village** in that order, showing Lao and English names; changing a parent clears its child selections. Border of Access is a separate planned crossing selection, not a village or proof of actual entry. Preview the exact roster, locations, access points and evidence, submit a frozen version, and track each authorised review. While approval is pending, the operator may open insurance and complete its separate checkout using the current shared data. A material change creates a new TeleTour version and may require insurance re-quote or endorsement; never reuse an old approval for a changed roster or itinerary. Hide TeleTour for individual purchases, including purchases for friends.
5. Refund, Claim, SOS Center and Hospitals are separate service tasks. A refund shows insurer cancellation and money return independently. Claims attach to the relevant certificate and insurer. SOS intake remains reachable without confirmed coverage. Hospital listings identify the insurer network and source freshness; clinical acceptance and insurer payment guarantee are separate decisions.
6. Every pending or failed external step displays its real status, last update, next action and support reference. A payment screen or QR never says covered. If the mini app host limits upload, identity or payment, launch an approved secure web handoff and return to the same case.

### Workspace menu

Customer and group-operator navigation follows **Overview → Insure Application → Tele Tour Contract (group operators only) → Refund → Claim → SOS → Hospital Directory → Settings**. Insure Application opens the insurance case list and checkout; Tele Tour Contract opens a paginated group-case list with reference search and a tour-focused plan, evidence and review view. Either menu can create a group trip. Both views use the same saved case, dates, destination and roster, while insurance and TeleTour submit separate immutable snapshots and show separate statuses. Insurance may capture an optional planned entry checkpoint; TeleTour reuses it and collects or amends planned entry and exit, itinerary, guide, stays and vehicle in its own view. The latest TeleTour entry declaration is shown in insurance review when available. The same per-traveller QR handles are visible from either group view. Settings opens the existing profile editor. Refund, Claim, SOS and Hospital Directory have distinct informational screens in the local demonstration; they do not submit a request, contact emergency services or assert a verified provider network. Officer review and insurer workspaces keep their purpose-scoped menus. At tablet and phone widths, the menu scrolls horizontally so every item remains reachable by touch and keyboard.

The initial group-trip form uses a required plain Destination field after the travel dates. Its Province → District → Village picker is omitted there; structured Lao destination selection remains available in later trip and TeleTour editing. Insurance-first creation is Step 01 of the same four-step application journey shown on the case screen: entry point and requested cover dates on the left; proposed Gold/Platinum premiums on the right. The placeholder insurer choice spans the full form width below those columns. A full-width coverage table below it lists each selected package benefit and proposed amount or limit. The inclusive date band is highlighted; only a package available for those dates can be selected. Package and insurer choices carry into the new draft, where Step 01 becomes a compact editable summary and Step 02 collects the traveller list; they are not saved as a quote until the frozen roster is quoted. At phone widths, the four-step tracker fits in two rows and the rate, insurer and coverage sections follow trip fields in reading order. TeleTour-first creation remains a shared-trip form without an insurance package choice.

### Insurance checkout screen structure

1. **Trip & cover:** call the screen an application, not policy issuance. Capture destination, optional planned-entry Border of Access, requested cover start/end, one eligible Gold or Platinum package, and one placeholder insurer. Recalculate the inclusive-day price band when dates change; never turn a requested date into confirmed policy effect. Show the selected package's proposed benefits, limits and exclusions across the form width. Keep Step 01 editable in the draft before quotation. On a phone, stack the fields, rate table, insurer and benefits in reading order.
2. **Traveller list:** make CSV/XLSX import the primary group action, with manual traveller entry as an alternative. Keep an empty draft concise and the completed trip summary editable. On a phone, place saved-draft checks after the traveller controls and before the separate TeleTour follow-up. Save the draft before submitting its exact immutable insured set. TeleTour pre-fills any saved entry declaration and adds its own exit checkpoint; the user need not enter the same checkpoint again.
3. **Payment:** show the frozen insured people, insurer, package/terms version, requested dates, per-person price, exact total and currency before consent. Offer Card and Lao QR as exclusive choices. The local choices are simulation controls without card collection, payable QR or provider settlement.
4. **QR verification & ePolicy status:** show payment, selected insurer bind/eTravel issuance and group TeleTour separately. After synthetic payment, show only an eTI provisional confirmation and case reference; the approved project contract and eTravel ePolicy remain unavailable. A paid group may prepare one opaque QR per traveller while insurance issuance is pending and TeleTour is not submitted. The same QR shows two independent synthetic statuses. The demonstration workflow record is distinct from an ePolicy. Display an ePolicy number and download only after authoritative insurer bind and authorised eTravel issuance in a future contracted integration.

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

## Officer responsive web

Assigned queue → scoped case snapshot → documents and validation flags → decision with reason/reference → audit trail. Ministry of Culture and Tourism and Ministry of Public Security roles see only their assigned stage and permitted fields. The portal scales from wide desktop table to tablet and phone cards, with filters available without horizontal overflow. No officer can infer another tenant's records by changing an ID.

## Frontend information architecture audit · 22 October 2026

This is a source-based inventory of the local synthetic frontend at `13c7693`. It describes current navigation, then proposes task-based changes for validation. It does not approve a live service or replace the product and decision registers.

| Role | Current entry and depth | Task destination |
| --- | --- | --- |
| Traveller | Sign in → Overview → Insure Application → case | Create or find a trip; edit travellers; submit a frozen insurance version; inspect quote, simulated payment and separate statuses. Settings holds the personal profile. |
| Group operator | Sign in → Overview or either case list → shared group case | Insurance and TeleTour open separate views of the same trip and roster. Each has its own submission and status. A case-scoped traveller QR displays both synthetic statuses. Settings holds the company profile. |
| Tourism or security officer | Sign in → Overview or Review queue → assigned version | Filter assigned versions, inspect the permitted snapshot and record a stage decision. Both current menu entries render the same review workspace. |
| Insurer | Sign in → Insurer queue | Read assigned synthetic pre-review summaries. The UI has no task-detail or bind action. |
| Platform administrator | No frontend route | Organization and membership APIs exist, protected by a separate out-of-band admin grant; no administration console exists. |

The global header contains workspace selection, a partial Lao navigation preview and sign-out. The customer/operator primary menu also contains Refund, Claim, SOS and Hospital Directory, whose current pages are information only. The underlying content model remains `workspace → case → separate insurance and TeleTour versions`, with purpose-scoped officer assignments, insurer tasks and case-owned QR handles; see the ERD, migrations and current API for field-level authority.

### Gaps and proposed task paths

| Priority | Current gap and source | Proposed path or label | Boundary |
| --- | --- | --- | --- |
| P1 | Officer `#overview` and `#reviews` both render the review queue (`src/App.tsx`). | Use one **Assigned reviews** entry until a distinct dashboard has a tested purpose. | Keep assigned-case and field restrictions. |
| P1 | Failed case, group-list or review fetches can leave a loading panel in place while a separate error banner appears (`src/App.tsx`). | Replace the affected panel with an error and a Retry action; preserve search and workspace context. Reuse the retry pattern already present in `src/Profile.tsx`. | Do not reveal another tenant's cached data on retry or workspace switch. |
| P2 | Refund, Claim, SOS and Hospital Directory look like active primary services although their pages are information only (`src/App.tsx`). | Label them as information, keep emergency guidance easy to reach, and group the non-emergency entries under **Help and services** after a tree test. | Do not imply request intake, emergency dispatch, provider acceptance or coverage. |
| P2 | Group cases appear in separate insurance and TeleTour lists, requiring users to rediscover the same trip (`src/App.tsx`, `src/Overview.tsx`). | Make a **Trip overview** the common entry, with two independent workflow cards showing status, last update and next action. Keep the current cross-links until the new path is validated. | Never combine a permit decision, payment or insurer bind into one approval state. |
| P2 | Overview counts use the most recent 100 cases (`src/Overview.tsx`, `server/platform.ts`). | Say **Recent 100** beside each count or use a scoped count endpoint before claiming a total. | Preserve tenant isolation. |
| P2 | Insurer UI stops at a summary queue while the scoped task-detail API returns only a summary (`src/Insurer.tsx`, `server/platform.ts`). | Define the minimum permitted pre-review detail and next action with the insurer owner, then add a bounded detail view. | No live bind, private roster or external notification before contract and privacy acceptance. |
| P2 | Organization administration has API and audit controls but no UI (`server/app.ts`, `src/App.tsx`). | Add a separate admin-only organization and membership console with explicit grant checks and confirmation of membership changes. | Admin grant must never confer case or issuance access. |

The current local candidate collapses the two officer menu entries into **Assigned reviews** and keeps `#reviews` as an older URL alias. Browser and human validation of that change are **NOT_RUN**.

### Validate before changing the menu

Run a first-click and tree test with traveller, group operator, officer and insurer representatives for five tasks: start insurance, resume a group TeleTour, find an assigned review, inspect an insurer task, and find emergency guidance. Record the first choice, completion path, wrong turns and wording used. Then walk each role on desktop and 320/390 px widths with keyboard and Lao/English copy, checking back paths, empty/error states and tenant-switch isolation. Target a clear task destination within three navigation choices. This research and the full role walkthrough are **NOT_RUN** for this source audit. Live payment, issuance, public QR, refund, claim and emergency workflows remain subject to the pending authority and partner decisions in `Decision_Register.md`.

### Target web and mobile task map

Use the same authenticated responsive web application and case identifiers on desktop and phone. The mobile layout must preserve the task, status, draft and back path when the viewport changes; it is not a second source of business state. Native packaging, mini-app adapters, offline case storage and installability require separate channel and privacy decisions.

| Audience | Desktop and phone entry | Primary path | Backend boundary |
| --- | --- | --- | --- |
| Traveller or purchaser | My trips → trip | Create individual or group draft → roster → insurance terms/quote → synthetic payment status → separate insurance and permit results where applicable. | Customer membership and case ownership; another insured person does not inherit the purchaser's access. |
| Tour agent or operator | Group trips → trip overview | Prepare shared roster and itinerary → submit insurance or TeleTour independently → respond to correction on a new version → track both next actions. `preparer` and `submitter` are existing operator memberships, not a new global agent role. | Operator tenant membership, object permissions, immutable submissions and case RLS. |
| Tourism or security officer | Assigned reviews → assigned version | Filter queue → inspect purpose-scoped snapshot → record stage decision and reason → return to queue. Phone uses cards and the same decision controls. | Active agency membership plus assigned case/stage grant; organization hierarchy alone grants nothing. |
| Insurer user | Assigned insurer tasks → task | Review a permitted summary now; a scoped detail and next action require an accepted insurer data contract. | Selected-insurer assignment and minimal fields; no live bind action in the current UI. |
| Platform administrator | Separate administration entry, pending UI | Manage organization metadata and memberships with explicit confirmations and audit history. | Out-of-band admin grant; no case, review, payment, insurer-task or issuance privilege from that grant. |

Every task view needs loading, empty, error with retry, pending, and completed states; show source and last-checked time for external statuses. A phone viewport does not reduce authorization checks. Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) reflow, keyboard and touch behavior across both layouts, then validate with human role walkthroughs. [PWA installation support varies by browser and platform](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable), so installability is not a channel acceptance criterion yet. The current frontend only partially implements this target map; the gaps above and `ENGINEERING.md` define the build order.

## Proposed tokens

| Token | Value | Use |
| --- | --- | --- |
| Primary deep teal | `#0B9275` | Primary actions, active navigation, focus context. |
| Brand mint | `#69C6B5` → `#3DB389` | Controlled highlights and brand accent. |
| Charcoal | `#252C34` | Primary text and headings. |
| Surface | `#FFFFFF` | Cards and form background. |
| Canvas | `#F5F8F7` | Page background. |
| Error | `#B42318` | Blocking validation and destructive alerts, subject to contrast testing. |

Use semantic status tokens, never color alone. Minimum target size and contrast follow the QA document's WCAG 2.2 AA assessment target. Use clear Lao and English labels after legal and linguistic review; dates and currency must show local context while server records remain timezone aware. The visual direction is a review baseline; final logo, icon assets, host mini app constraints and translations require owner approval.
