# eTravel platform: whole-design review and research plan

Reviewed 6 November 2026. Scope: the project brief and chat decisions, the policy HTML/image references, the proposed package workbook, both pages of the draft telex form, and the linked system design, business contracts, activation pack, tech stack and Laos hosting review. This is a design review; there is no running platform, signed commercial schedule, ministry delegation or provider recovery result to inspect.

## Current position

The concept is coherent: agency-assisted insurance sales; platform issuance under insurer agreements; Gold/Platinum product versions; separate payment and commission records; and telex that may be submitted without insurance. The user's proposed telex route is parallel MoCT/MoPS review followed by joint issuance. The user chose matching-band recalculation for two Platinum proposal cells. The team is TypeScript/Node.js with in-house operations, and production data and management are to remain in Laos. All of these are **design inputs**, not signatures, production settings or proof of legal authority.

## Architecture scorecard

1 is weak, 5 is strong. Scores assess **design completeness and evidence**, not implemented quality.

| Attribute | Score | Basis |
|---|---:|---|
| Domain separation and maintainability | 4 | Insurance, payment, finance, and telex are separately modeled inside one transactional application; module contracts still need detail. |
| Transaction correctness | 4 | Idempotency, unique identifiers, outbox and reconciliation are specified; no integration has been exercised. |
| Security and privacy | 2 | Role boundaries and redaction are outlined; data lifecycle, lawful collection/sharing, threat model, and control evidence are incomplete. |
| Availability and recovery | 2 | RPO/RTO and failover approach are targets; no in-country operator or restore result is proven. |
| Operability and observability | 3 | Alert categories and in-house operations are stated; named incident owners, coverage and runbooks are placeholders. |
| Delivery readiness | 2 | Scope and architecture exist; decisive contracts, data definitions, UX journeys, technical contracts and acceptance examples are not approved. |
| Cost and capacity evidence | 2 | Load estimates are explicit assumptions; no measured demand, provider quotes or end-to-end cost model exists. |

## Highest-priority gaps

| ID | Missing decision/evidence | Consequence if skipped | Research or decision owner | Completion evidence |
|---|---|---|---|---|
| G1 | **Authority and legal operating model.** Identify the platform legal operator/data controller, who is the insurer's contracting counterparty, exact delegated policy issuance powers, official MoCT/MoPS powers for joint telex issuance, applicable electronic signature/seal and public verification rules. | A technically generated PDF may lack the intended contractual or government effect. | Platform sponsor, each insurer signatory, MoCT/MoPS legal/authorizing offices, Lao counsel | Signed agreements/delegations and approved document/verification rules linked to the activation pack. |
| G2 | **Product schedule and cover contract.** Approve each insurer's Gold/Platinum bands, corrected Platinum amounts, age and eligibility rules, 1–3-day Platinum availability, cover start/end clock and border rules, benefits/exclusions, per-policy versus per-person fee, tax/rounding/currency, group-policy structure, amendments and cancellation/refund. | A quote can be mathematically correct but contractually wrong. | Insurer product/actuarial/legal approver and platform product owner | Effective-dated signed schedule plus example quotes for boundaries, group sizes and ages. |
| G3 | **Money flows and agency incentives.** Choose licensed bank/gateway per method; merchant/settlement party, currency/FX, provider fees, refunds, disputes, reconciliation files, chargebacks, commission rate/base/vesting/reversal/tax and payout controls. | Paid orders, insurer payables and agent commission may disagree. | Platform finance, insurer commercial owners, selected banks/gateways | Executed provider and commission schedules, a funds-flow diagram and reconciled sample ledger. |
| G4 | **Telex authority workflow.** Approve precise fields/documents, applicant eligibility, separate telex fee or free status, parallel ministry decision semantics, joint signing/issuer identity, objections/conflicts, resubmission, appeal, revocation, validity, substitute officials and deadlines. | One ministry's decision could be applied incorrectly, and telex-only may be blocked by an insurance dependency. | MoCT/MoPS delegated authorities and platform service owner | Approved workflow and form version; accepted telex-with-insurance and telex-only examples with decision/audit records. |
| G5 | **Personal-data lifecycle and trust boundaries.** Classify passport, KYC, payment, official and policy data; define collection authority, notice/consent where required, purpose, sharing with insurers/ministry/border users, access to full manifests, retention/deletion, correction, breach response and cross-border transfer. | Excess collection, disclosure or retention may occur across agencies and insurers. | Government data owner, insurer privacy/security owners and Lao counsel | Approved data inventory/flow, retention matrix, role-access matrix and privacy/security assessment. |
| G6 | **Laos production operator and recovery.** Obtain comparable LANIC/government-cloud and commercial proposals; confirm two approved failure domains, backup geography, management/log locations, PostgreSQL PITR, object export, support SLA, measured RPO/RTO and cost. DigitalOcean has no published Laos compute region for the required production boundary. | A local VM alone does not prove data residency or recoverability. | Sponsor procurement and in-house operations lead | Contracted operator/service boundary, witnessed recovery drill, accepted support responsibility matrix. |
| G7 | **Operating people and governance.** Name primary/substitute database, identity, security, recovery, finance and 24/7 incident owners; decide configuration approval segregation, deployment authority, audit review, incident commander and change control. | Failures or unauthorized configuration changes lack an accountable responder. | Platform operations and sponsor | Named rota, runbooks, access grants, training and signed responsibility matrix. |

## Design detail still needed before build estimates are credible

| ID | Area | Concrete output to produce |
|---|---|---|
| D1 | User journeys and document UX | Screen map for agency KYC, group import/error correction, insurer/package comparison, hosted payment return, pending/failed payment, policy retrieval, telex-only submission, parallel ministry queues, changes requested, joint issuance and public QR verification. Specify Lao/English (and any Chinese) content ownership, print templates and accessibility target. The supplied policy image is reference artwork, not a final template. |
| D2 | Data/API contracts | Field dictionary with definitions, optionality and validation; CSV template/version; person/manifest deduplication and amendment semantics; insurer/payment/authority adapter contracts; idempotency/error codes; API versioning and event schemas. Avoid passport data in event payloads. |
| D3 | Financial controls | General-ledger account map; sample journal entries from quote through payment, issuance, commission, settlement, refund and chargeback; daily provider/bank reconciliation and exception queue; period-close and audit export rules. |
| D4 | Measured nonfunctional requirements | Validate 10,000 applications/day, 500 requests/second peak, PDF size/storage, maximum travellers/import, agency concurrency, network quality at borders, language/font/PDF rendering, and realistic payment/provider latency. Agree exact SLO measurement and degradation states. |
| D5 | Security design and assurance | Threat model for public verification, account takeover, cross-agency access, forged provider callbacks, malicious files, privileged ministry actions and partner integrations. Use [OWASP ASVS](https://asvs.owasp.org/) as a candidate verification baseline. For cards, the selected acquirer must determine PCI scope from the actual checkout design; a hosted page alone does not automatically establish SAQ eligibility. [PCI SSC guidance](https://www.pcisecuritystandards.org/faqs/if-a-merchant-s-e-commerce-implementation-meets-the-criteria-that-all-elements-of-payment-pages-originate-from-a-pci-dss-compliant-service-provider-is-the-merchant-eligible-to-complete-saq-a-or-saq-a-ep/) |
| D6 | Delivery and acceptance | One vertical slice with one insurer, one payment method and one group policy; a separate telex-only slice; sandbox/provider simulators; contract tests; performance and restore drills; go-live checklist and rollback criteria. Keep all unapproved insurer/payment/telex combinations disabled. |
| D7 | Partner directory and border use | Assign who owns insurer hospital-network content, freshness and broken-link correction; decide whether border staff need an authenticated verification view, what they may see, how they handle outages, and whether any ministry or border system integration is mandatory. |

## Research and learning sequence

| Stage | Learn from / method | Decision or artefact | Gate to move on |
|---|---|---|---|
| 1. Authority discovery | Sponsor, insurer legal/product teams, MoCT and MoPS; read signed instruments and draft official forms with those owners. | G1, G2, G4 authority and product decision records; identify which rules are legally mandated versus project proposals. | Approvers and evidence references are identified; unresolved fields stay disabled. |
| 2. Funds and data mapping | Workshops with finance, gateways, insurers, privacy/security owners; obtain sample provider callbacks, settlement files and documents. | G3/G5 funds-flow, data-flow, ledger examples, retention and access matrices. | One worked sale and one telex-only case balance and have lawful/approved data paths. |
| 3. Hosting and operations diligence | Send one comparable request to LANIC/government operator and shortlisted Laos providers; review written answers and witness recovery. | G6/G7 operator choice, service boundary, support rota, measured RPO/RTO and priced bill of materials. | Sponsor approves an in-country operator and named support model. |
| 4. Product and UX validation | Observe agents and ministry reviewers using real anonymized examples; prototype Lao/English flows and policy/telex documents; usability and accessibility review against [WCAG 2.2](https://www.w3.org/TR/WCAG22/). | D1/D2 field and screen contracts, accessible forms, corrected templates and exception paths. | Each role can complete its critical path, including telex without insurance, with clear errors. |
| 5. Technical proof | Build thin, nonproduction end-to-end paths for payment webhooks, issuance/idempotency, document generation, joint telex decisions and restore. | D3–D6 test evidence, measured capacity and updated architecture decision records. | Acceptance owner signs off each activated combination; no proposal data is silently promoted to live settings. |

## Skill routing for the next tasks

- **Architecture review** (this review): use `softwarearchitect:architecture-review` to recheck quality attributes when authority, hosting or integration decisions change.
- **Requirements interviews:** use `softwarearchitect:requirements-analysis` or `agent-skills:interview-me` for one decision owner at a time; capture exact approved values and evidence in the activation pack.
- **Security:** use `security-audit` in guidance mode for threat-model questions, and a full audit only when requested; use the selected payment provider's actual integration design for PCI scope.
- **User interface:** use `impeccable` when designing or changing screens; test Lao text, small devices, document readability and the telex-only path.
- **Implementation planning:** once G1–G7 have enough decisions to define scope, use `superpowers:writing-plans` for an executable build plan. Do not treat the research plan as approval to build live integrations.

## Review conclusion

The design is suitable for stakeholder discussion and a controlled proof of concept. It is **not ready for production activation**: the missing items above are material decision and evidence gaps, not coding tasks that an implementation team can safely fill by assumption. The first research effort should resolve authority, products, funds and data flows in parallel, while procurement seeks a Laos service boundary and recovery proof.
