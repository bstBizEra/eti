# eTravel Insurance Decision Register

Version 1.0 · 15 October 2026. An open item has no implied approval. Owner assignments are proposed roles until named and accepted.

| ID | Decision needed | Proposed owner | Impact if unresolved |
| --- | --- | --- | --- |
| ADR-001 | Selected for local implementation: independent `bstBizEra/eti`, React/TypeScript, NestJS and PostgreSQL, following the TRD modular application. | Engineering; user requested standalone build | Production architecture acceptance remains pending; no BizTrust code or database is shared. |
| ADR-002 | Select cloud, region, residency, backup region and processor obligations. | Infrastructure + legal owner | Production environment and data movement. |
| ADR-003 | User selected standalone responsive web first. Mini-app SDKs and host-specific authentication/payment are deferred. OIDC provider remains configurable. | Product + identity owner | Host adapters require a named host and tested contract before implementation. |
| ADR-004 | Establish ministry review legal authority, stage order, jurisdiction, receipts, corrections and revocation. | Government stakeholder owner | Group submission and policy eligibility. |
| ADR-005 | Establish authoritative company, guide and vehicle licence verification sources and expiry rules. | Government stakeholder + operator | Evidence status and blockers. |
| ADR-006 | Sign insurer product, quote, bind, certificate, cancellation and reconciliation contracts. | Insurer relationship owner | Real coverage and policy data model. |
| ADR-007 | Sign payment settlement, refund, reversal and webhook contracts. | Finance/payment owner | Payment and accounting controls. |
| ADR-008 | Approve retention, privacy, cross-border transfer and audit export requirements. | Legal/privacy owner | Schema, storage, deletion and security. |
| ADR-009 | Accept or revise TRD pilot workload, SLO, RPO/RTO and QA release thresholds. | Business + operations owner | Capacity, cost and release decision. |
| ADR-010 | Observed: local checkout `C:\laragon\www\etravel_insure_proj`, feature branch and draft PR #1 to `bstBizEra/eti`. | Project owner + engineering lead | Accountable review and acceptance remain pending; routine local work can proceed. |
| ADR-011 | User-selected design: insurance/payment and TeleTour are separate flows for tour groups, sharing trip and traveller information and one QR reference per traveller-trip; the operator completes the insurance journey before opening TeleTour. TeleTour is for authorized tour groups only. Decide whether insurer-issued certificates may precede a permit, or whether group issuance remains pending until an applicable official approval snapshot; define amendment and refund handling if TeleTour changes or fails. This supersedes the ordering proposed in the supplied TeleTour flows, but does not itself grant insurer or government authority. | Issuing insurer + government authority owners, with product owner | Production tour-group issuance and its status wording cannot be finalized until the contractual and authority rules reconcile this order with the group approval invariant. |
| ADR-012 | A retail purchaser may buy individual travel insurance for named friends in one checkout, without creating a TeleTour case. Confirm insurer eligibility, one policy versus individual certificates, purchaser consent/representation, delivery to each insured person, and private access to later claims or medical records. | Issuing insurer + privacy/product owners | Multi-person retail purchase can be designed locally; real issuance and cross-person access rules need contracted terms and approved privacy controls. |

Decision records should include owner, date, alternatives, rationale, evidence, affected requirement IDs and approval. Update the relevant product documents after a decision; do not silently rewrite a baseline.
