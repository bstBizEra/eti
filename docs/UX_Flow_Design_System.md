# UX Flow and Design System

Version 1.0 · 15 October 2026 · Proposed design baseline.

## Customer mobile and mini app

1. Welcome and OIDC/social sign-in → choose individual or authorised company context.
2. Individual purchase: a traveller may buy cover for themself and named friends in one checkout. Enter trip dates and each insured person's details → compare eligible products/insurers and per-person coverage → accept the exact quote and terms → pay → track each insurer outcome → download each authoritative policy/certificate when issued. The purchaser and insured people are distinct records; one purchaser does not gain blanket access to a friend's private claims or medical data. Individual purchases do not enter TeleTour, regardless of the number of insured people.
3. Tour-group insurance flow: an authorised operator chooses trip dates and an eligible insurer package → imports CSV/XLSX or enters the group roster once → reviews each person's coverage and the exact total → accepts terms → selects a payment method → waits for verified payment and authoritative insurer issuance → downloads only insurer-issued ePolicies/certificates. Payment confirmation alone is not coverage. This flow has its own quote, payment and insurer statuses; TeleTour approval never substitutes for them. Pre-permit group issuance remains subject to ADR-011; if the insurer contract requires a permit, show the paid request as pending rather than issued.
4. Separate TeleTour flow for tour groups only: after the insurance journey, the authorised operator opens the TeleTour Contract tab using the same trip and traveller records, then adds entry/exit points, travel plan, guide, stays and vehicle assignments. Preview the exact roster and evidence, submit a frozen version, track each authorized review, and create a new version when a material detail changes. TeleTour owns its application, version and authority decisions; it does not reuse insurance status as approval. Do not copy or silently alter insured people; changed dates or roster may also require insurer endorsement, requoting or cancellation under the contracted rules. Hide this tab for individual purchases, including purchases for friends.
5. Refund, Claim, SOS Center and Hospitals are separate service tasks. A refund shows insurer cancellation and money return independently. Claims attach to the relevant certificate and insurer. SOS intake remains reachable without confirmed coverage. Hospital listings identify the insurer network and source freshness; clinical acceptance and insurer payment guarantee are separate decisions.
6. Every pending or failed external step displays its real status, last update, next action and support reference. A payment screen or QR never says covered. If the mini app host limits upload, identity or payment, launch an approved secure web handoff and return to the same case.

## One QR, two independent status results

For a tour group, issue one opaque QR reference per traveller-trip membership, not one QR for the whole group. The same QR resolves the two independent workflows through their shared trip and traveller reference; it contains no passport, policy or permit data. A permitted scan displays **Insurance** (for example: payment pending, insurer issuance pending, issued future, active, expired, cancelled or cannot confirm) and **TeleTour permit** (not applied, draft, submitted, under review, approved, returned, rejected, revoked or cannot confirm) as separate labelled results, with source and last-checked time. Before the operator applies for TeleTour, its result is **Not applied** even if insurance is issued. A group QR never turns permit approval into coverage, or coverage into permit approval. A stale, missing or conflicting source yields **Cannot confirm** for the affected result, not a green combined badge. Show the next action for each result; authenticated officers receive only their purpose- and case-scoped fields. An individual purchase, including insurance bought for friends, has insurance verification only and no TeleTour workflow. Scanning never records border entry or exit by itself; an authorized officer confirms an actual event separately.

Local demonstration: the QR carries a random lookup token in the browser fragment. A signed-in case owner or operator can request separate synthetic statuses; the lookup token alone grants no access. Officer/public scanning, official source freshness and real policy/permit states are pending partner and authority contracts.

## Officer responsive web

Assigned queue → scoped case snapshot → documents and validation flags → decision with reason/reference → audit trail. Ministry of Culture and Tourism and Ministry of Public Security roles see only their assigned stage and permitted fields. The portal scales from wide desktop table to tablet and phone cards, with filters available without horizontal overflow. No officer can infer another tenant's records by changing an ID.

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
