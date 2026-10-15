# eTravel Insurance Decision Register

Version 1.0 · 15 October 2026. An open item has no implied approval. Owner assignments are proposed roles until named and accepted.

| ID | Decision needed | Proposed owner | Impact if unresolved |
| --- | --- | --- | --- |
| ADR-001 | Extend BizTrust demonstrator or use a separate eTravel repo/database; choose Express continuity versus TRD NestJS candidate. | Architecture owner | Migration and implementation boundary. |
| ADR-002 | Select cloud, region, residency, backup region and processor obligations. | Infrastructure + legal owner | Production environment and data movement. |
| ADR-003 | Confirm mini app host SDK, OIDC/social login and payment handoff for Google, LINE, WeChat and others. | Product + identity owner | Client architecture and test matrix. |
| ADR-004 | Establish ministry review legal authority, stage order, jurisdiction, receipts, corrections and revocation. | Government stakeholder owner | Group submission and policy eligibility. |
| ADR-005 | Establish authoritative company, guide and vehicle licence verification sources and expiry rules. | Government stakeholder + operator | Evidence status and blockers. |
| ADR-006 | Sign insurer product, quote, bind, certificate, cancellation and reconciliation contracts. | Insurer relationship owner | Real coverage and policy data model. |
| ADR-007 | Sign payment settlement, refund, reversal and webhook contracts. | Finance/payment owner | Payment and accounting controls. |
| ADR-008 | Approve retention, privacy, cross-border transfer and audit export requirements. | Legal/privacy owner | Schema, storage, deletion and security. |
| ADR-009 | Accept or revise TRD pilot workload, SLO, RPO/RTO and QA release thresholds. | Business + operations owner | Capacity, cost and release decision. |
| ADR-010 | Choose the eTravel source checkout, branch and review flow; reconcile this document package with `bstBizEra/eti`. | Project owner + engineering lead | Repository baseline and delivery process remain unresolved. |

Decision records should include owner, date, alternatives, rationale, evidence, affected requirement IDs and approval. Update the relevant product documents after a decision; do not silently rewrite a baseline.
