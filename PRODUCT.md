# Product: eTravel Insurance

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Individual travellers prepare insurance applications for themselves or friends. Tour agencies manage shared trip details and group rosters. Assigned government officers review only the cases, stages and fields permitted for their purpose. Insurer users receive assigned case summaries. The first channel is standalone responsive web, including phone browsers; native and mini-app adapters await a confirmed host contract.

## Product Purpose

Help travellers and agencies prepare accurate applications, inspect proposed terms and totals, and follow payment, insurance and applicable TeleTour review independently. Traveller QR references support permitted status lookup without embedding raw identity documents.

## Operating Context

The user confirmed the responsive web scope, Lao/English direction, preservation of the existing visual implementation and synthetic MVP boundary on 7 November 2026, then explicitly requested initialization of this original checkout.

The target is a Lao government travel service led by the Ministry of Culture and Tourism and Ministry of Public Security, with a Ministry of Finance governed central insurance framework. eTravel intends to issue/publish the ePolicy; the selected insurer bears the insurance risk. This target does not establish legal delegation, approved rates or live integration authority.

## Capabilities and Constraints

- This checkout provides seeded demonstration sign-in and OIDC integration code, versioned profiles, individual/group applications, frozen submitted snapshots, illustrative quotes, simulated payment/bind, group TeleTour review and opaque traveller verification handles. Configuration and deployed identity-provider behavior require separate verification.
- Checkout baseline at initialization: `7284b31`, branch `codex/insurance-checkout-ux`, migrations through `013_import_selection.sql`. There is no self-registration route here. Registration and payment-retry additions in the separate `etravel_eti-local-mvp` worktree are not implemented in this checkout merely because its product record exists there.
- Registration, agency profiles, payment, policy issuance and QR verification remain the user-defined MVP direction. Real settlement, insurer acceptance and eTravel issuance are pending contracted integrations; current simulator results create no coverage.
- Individual insurance has no TeleTour workflow. Group insurance and TeleTour share trip/traveller records while retaining separate submitted versions and independent statuses. Material changes require new applicable snapshots and review.
- Real issuance requires a current matching insured-set hash, applicable group approval snapshot, verified successful payment, authoritative selected-insurer bind and approved eTravel issuance authority. A payment screen, uploaded licence, QR or simulator result cannot substitute for any authority.
- Identity documents and medical/insurance information are sensitive. Preserve tenant/object/field authorization, database isolation, encryption, immutable submissions and audit evidence. Use fictional fixtures and keep raw IDs, credentials and unapproved personal data out of logs, prompts and issues.
- Refund, Claim, SOS and Hospital Directory are distinct demonstration information screens, not submitted requests, emergency contact or verified provider acceptance.

## Brand Commitments

Use eTravel Insurance and clear, precise status language. Preserve the existing design as the user confirmed. Do not imply official approval, insurer participation, coverage, settlement or provider-network authority from a placeholder, brand asset or demonstration. Visual tokens belong to the implementation and any separately maintained design record, not this product record.

## Evidence on Hand

`docs/Document_Register.md` maps proposed product baselines. `docs/UX_Flow_Design_System.md` documents journeys, `docs/Decision_Register.md` holds authority and integration decisions, and `docs/ENGINEERING.md` records implementation work and evidence. Current source, migrations and tests establish the owning checkout's implementation. Proposed documents, static policy-style samples and a sibling worktree's passing tests do not prove this checkout is released, deployed or authorized to issue real insurance.

Signed ministry instruments, approved central package/rate versions, insurer participation and issuance delegation, and payment/collection/refund contracts remain pending evidence. Do not fabricate those approvals or their product claims.

## Product Principles

- Present each independent status with its source, freshness and next action.
- Preserve submitted versions; do not reuse approval after material changes.
- Reveal only fields authorized for the current actor, tenant, case and purpose.
- Keep demonstration evidence unmistakable and separate from real insurance coverage.

## Accessibility & Inclusion

Target WCAG 2.2 AA with labelled controls, keyboard access, visible focus, responsive reflow and text alongside color. Preserve Lao-capable typography. The header toggle switches the whole interface between English and Lao, one language at a time (27 November 2026); the Lao wording in `src/i18n.ts` is a draft and linguistic/legal review by a Lao speaker is pending. Server error messages, stored trip data and audit entries remain English. Detector output alone is not accessibility acceptance; apply the sized checks in AGENTS.md when UI changes.
