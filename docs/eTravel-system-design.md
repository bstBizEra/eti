# eTravel Insurance Platform — system design

Design baseline: 5 November 2026. Status: proposed architecture for stakeholder review; no implementation or provider certification completed.

Business rules baseline: see [eTravel business contracts and approval rules](eTravel-business-contracts.md) for Insure A–E, payment channel activation, XX% commission configuration, approval owners, exception scenarios and telex issuance with or without an eTravel purchase. That document refines the business rules in this architecture.

Source review: [package workbook and telex form implications](eTravel-source-review-2026-11-06.md). The referenced package figures and telex fields are draft inputs pending approval, not live configuration.

## Confirmed scope and decisions

- Government eTravel platform involving the ministries identified in the project brief; formal authority names and permissions remain to be confirmed.
- The platform issues insurance under insurer agreements only after authoritative bind by the selected insurer; the approved agreement defines how bind evidence is received and verified. An API acknowledgment is not the only possible mechanism.
- Common Gold and Platinum categories, configurable duration bands covering 1–60 days, multiple participating insurers, agency commissions.
- Agency registration, identity and business verification, trip details, manual/template traveller entry, payment, policy PDF, QR verification and hospital directory.
- Separate telex tour authorization workflow linked to the trip and its traveller manifest.
- Telex can be issued with or without an eTravel insurance purchase. Telex-only applications have no insurance order, payment, insurer or policy prerequisite; any authority-specific evidence requirements are configured separately. Telex fees, if approved, are separate from insurance premium.
- Operations managed in Laos with cloud hosting. Approved cloud region and permitted cross-border data movement are unresolved. Conservative deployment baseline keeps sensitive records in an approved Laos hosting boundary until otherwise authorized.
- Initial assumption: agency-assisted sales, one insurer/category per application, one group policy with traveller certificates/annexes where insurer agreements permit. Direct consumer checkout and claim adjudication are later scope.

## Requirements and planning estimates

These are sizing assumptions and proposed targets, not observed demand or contractual service levels.

| Item | Baseline |
|---|---|
| Applications issued | 10,000/day, 3.65 million/year |
| Travellers | Average 5/policy; 18.25 million/year |
| Dynamic HTTP requests | 2 million/day; 23/second average; 500/second peak planning load |
| PDF storage | Average 250 KB/policy including annex; about 0.91 TB/year before replication/backups |
| Structured policy records | 20 KB/policy aggregate assumption; about 73 GB/year raw; initially budget 150–250 GB with indexes and overhead |
| Other storage | KYC uploads, imports, receipts, audit and database backups require separate measured budgets |
| PDF download traffic | Two downloads/policy: about 5 GB/day; other traffic excluded |
| Initial reference-data cache budget | 256 MB logical hot data; measure hit rate and memory overhead before provisioning |
| Availability | 99.9% monthly for core APIs, measured separately from third-party failures |
| Latency | p95 under 600 ms for ordinary API reads/writes, excluding provider calls and bulk jobs |
| Issuance | Proposed p95 under 30 seconds from confirmation of all issuance gates to downloadable PDF under healthy dependencies |
| Recovery | Proposed RPO <=5 minutes and RTO <=60 minutes; validate through restore drills |
| Consistency | Strong for accepted quotes, payments, policy identity, ledger and approval transitions; eventual for PDFs, notifications and analytics |

At this baseline, the eight-digit policy sequence lasts about 27 years from an empty sequence; monitor exhaustion and agree an extension long before that limit. A three-digit insurer code has at most 1,000 values; reserve codes deliberately and never recycle retired codes.

## Architecture

Start with a modular monolith and separately deployed workers. Module boundaries are ownership boundaries inside one application, not initial microservices.

```mermaid
flowchart TB
  U[Agency, insurer and ministry users] --> EDGE[Approved edge, WAF and load balancer]
  V[Traveller or border verifier] --> EDGE
  EDGE --> WEB[Responsive web application]
  WEB --> API[Modular application API]
  API <--> IAM[OIDC identity provider and MFA]
  API --> MOD[Agency and KYC / Trips and telex / Catalog and quotes / Payments / Policies / Finance]
  MOD --> DB[(PostgreSQL primary and HA standby)]
  MOD --> OBJ[(Private object storage)]
  MOD --> CACHE[(Optional reference cache)]
  DB --> OUT[Transactional outbox dispatcher]
  OUT --> JOBS[Durable job delivery]
  JOBS --> WORK[Issuance, PDF, import, reconciliation and notification workers]
  WORK --> DB
  WORK --> OBJ
  API --> PAY[Payment gateway adapters]
  PAY <--> PSP[Contracted bank and payment providers]
  PSP --> HOOK[Authenticated webhook inbox]
  HOOK --> DB
  WORK --> INS[Insurer reporting adapters]
  WORK --> GOV[Approved telex authority integration]
  WORK --> MSG[Email and SMS providers]
  DB --> REPORT[De-identified reporting pipeline]
```

All data-bearing components in this diagram inherit the approved hosting boundary. Cloud CDN/WAF services must be configured so private responses, documents and request bodies are not cached or logged outside approved locations.

Initial durable job delivery can use PostgreSQL-backed job records with leases, retry schedules and failed-job handling. Add a broker when measured throughput warrants it; retain the outbox and idempotent consumers.

## Components and technology

| Component | Proposed technology and responsibility |
|---|---|
| Web | TypeScript/React, Next.js; Lao/English responsive agency and administrative interfaces |
| API | TypeScript/NestJS; server-owned validation, permissions and domain workflows |
| Database | Supported PostgreSQL release; financial transactions, constraints, tenant isolation and audit references |
| Authentication | OIDC identity provider, such as Keycloak; MFA for privileged users |
| Workers | Same application/domain package; independent concurrency and deployment |
| PDF | Isolated Chromium rendering from versioned templates with embedded Lao fonts |
| Documents | Private S3-compatible storage; encryption, versioning and short-lived authorized downloads |
| Cache | Optional Redis for rate limiting/reference data; never the authoritative money or issuance store |
| Operations | Containers, infrastructure as code, automated deployments, metrics/traces and redacted logs |

Technology selection is proposed. Pin and validate supported versions during implementation; deployment products depend on the approved Laos/cloud operator.

## Domain modules and permissions

- Identity and access: users, organization memberships, roles and scoped permissions.
- Agency and verification: business profile, staff, licenses, submitted document versions, decisions and expiry handling.
- Reference/catalog: entry and exit borders, provinces, destinations, insurers, hospital networks, approved benefits, category availability, eligibility and effective-dated rate bands.
- Trips: itinerary and reusable traveller manifests; revisions after submission are tracked.
- Quotes: authoritative calculation, eligibility, expiry and immutable accepted snapshots.
- Payments: provider adapters, payment attempts, webhook inbox, refunds and reconciliation.
- Policies: issuance authority, identifiers, immutable issued snapshots, endorsements, cancellation and certificates.
- Telex: applications, guide credentials, passport expiry, ministry inspection records, reviewer assignment, requests for changes, approvals and authorization documents.
- Finance: balanced journal, commission accruals/reversals, insurer payables, settlements and statement exports.
- Audit/reporting: attributable decisions, operational dashboards and controlled ministry reporting.

Agency owner, agency seller, insurer operator, telex reviewer, finance operator, auditor and platform administrator are distinct roles. Ministry affiliation alone grants no blanket access. Separate configuration, approval, refund and payout permissions; record privileged access.

## Data model

| Domain | Principal entities |
|---|---|
| Access | user, organization, membership, role_assignment |
| Agency | agency_profile, license, verification_case, verification_document, verification_decision |
| Product | insurer, insurer_agreement, product_version, benefit_version, rate_band, eligibility_rule, commission_rule |
| Travel | trip, trip_revision, traveller, manifest_revision, manifest_member, itinerary_stop |
| Sales | application, quote, quote_line, accepted_quote_snapshot, declaration_acceptance |
| Payments | payment_intent, payment_attempt, provider_event, refund, reconciliation_case |
| Insurance | policy, policy_insured_snapshot, policy_version, certificate, document_artifact, verification_token |
| Telex | telex_application, submitted_manifest_snapshot, review_action, authorization |
| Finance | journal_entry, journal_line, commission_accrual, settlement, settlement_line |
| Reliability | outbox_event, background_job, audit_event |

Use opaque internal IDs; policy numbers are external business references. Agency-owned records carry organization_id. Insurer and authority permissions additionally follow their assigned scope. Applications reference their precise manifest revision. Issued insurance and submitted telex snapshots cannot change when an agent edits the reusable trip.

Store passport/identity details encrypted with controlled decryption. Use keyed hashes where duplicate matching is needed; preserve the original display value. Do not merge people across agencies solely because passport strings match. Duplicate validation within one application should use the agreed identity key, normally issuing country plus normalized passport number.

## Journey and consistency

```mermaid
sequenceDiagram
  actor Agent
  participant API
  participant DB as PostgreSQL
  participant PSP as Payment provider
  participant Worker
  participant Store as Private documents
  Agent->>API: Submit trip, manifest and insurer/category
  API->>DB: Validate agreement, eligibility and versioned rates
  API-->>Agent: Expiring quote and itemized total
  Agent->>API: Accept quote and declarations; request payment
  API->>DB: Persist accepted snapshot and unique payment operation
  API->>PSP: Create attempt using stable merchant reference
  PSP-->>Agent: Hosted payment or dynamic QR
  PSP->>API: Authenticated payment notification
  API->>DB: Persist deduplicated inbox event
  API-->>PSP: Acknowledge durable receipt
  Worker->>DB: Verify event/payment and commit paid state, ledger and outbox
  Worker->>DB: Verify current insured-set hash, applicable group approval snapshot, insurer bind and eTravel issuance authority
  Worker->>DB: Atomically create one policy and issuance event only when every gate matches
  Worker->>Store: Render and save versioned PDF
  Worker->>DB: Record document ready; enqueue delivery/reporting
  Agent->>API: Read application status and request document
  API-->>Agent: Policy details and authorized download
```

### Quotes and coverage

Calculate dates and money on the server. Persist entered local dates, effective coverage instants and the applicable timezone/rule version. Inclusive calendar-day counting is a proposal, not yet an approved insurance rule. Cover intervals, eligibility, band boundaries, fees, rounding and quote validity need insurer approval.

Premium = sum of approved per-person premium lines plus applicable approved charges. Do not assume every traveller has the same rate unless eligibility and rate rules ensure it. Store monetary amounts as integers in each currency's configured minor unit, or exact decimals with explicit scale; never floating point. Agent commission is recorded separately from the amount collected from the purchaser.

Freeze rates, benefits, exclusions, agreement, commission rule and traveller data when a quote is accepted. Any material edit creates a replacement quote. A later catalog edit cannot rewrite an existing contract. Define whether accepted quotes are guaranteed until expiry, and whether revoked authority overrides that guarantee.

### Payments and issuance

- Never treat a browser return URL as payment proof. Verify using the provider's documented protocol, currency, amount, merchant identity and transaction reference.
- Persist authenticated events before acknowledgment. Enforce unique provider event IDs and business transaction IDs; process repeat/out-of-order messages safely.
- Payment creation, refunds and issuance each have a stable idempotency key. At-most-one business effect is achieved with transactional constraints, not a promise of exactly-once external delivery.
- A timeout is an unknown outcome. Query the provider before creating another charge. If the provider lacks idempotency or reference lookup, require reconciliation/manual handling of ambiguous attempts.
- Commit payment acceptance, balanced journal postings and its outbox event together. Do not keep a database transaction open during network calls.
- Serialize issuance per application. Recheck active agency, active insurer agreement, approved product and eTravel issuance authority, verified payment, the current insured-set hash, the applicable approved group snapshot and authoritative bind by the selected risk-bearing insurer. A missing, stale or withdrawn gate holds issuance for exception handling under the approved refund/escalation policy.
- Allocate XXXXXXXX_XXX with a database sequence plus unique constraint; never MAX+1. Sequence gaps are acceptable unless a formal requirement says otherwise. Preserve retired numbers.
- Keep insurer-native references separately. Obtain and verify authoritative insurer bind before issuance by the mechanism in the approved agreement; its exact protocol and timing remain pending. Post-issuance reporting may be asynchronous only if the agreement permits it, under its contractual deadline.
- PDF failures retry document generation for the existing policy; they never issue another policy. A committed contract may be issued while its document is still processing.
- Reconcile provider transactions and bank settlement files. Duplicate successful payments become overpayment/refund cases; they must not create duplicate policies or disappear from the ledger.

### Separate state machines

| Domain | States/axes |
|---|---|
| Payment | created, pending, succeeded, failed, expired; separate refund/dispute records |
| Policy contract | pending, issued, voided, cancelled; amendments create versions |
| Coverage | scheduled, active, expired, cancelled, derived from effective terms |
| Document | pending, generating, ready, failed |
| Telex | draft, submitted, under_review, changes_requested, approved, awaiting_fee when applicable, issued, rejected, withdrawn; expiry/revocation tracked under authority rules |
| Commission | pending, eligible, payable, paid, reversed; partial settlements represented by lines |

Telex approval does not follow automatically from payment or insurance issuance. Revision rules determine when changed travellers or dates require resubmission. Define the authorized government reviewer and any external system integration before enabling approval.

## APIs and events

Proposed API resources: /agencies, /verification-cases, /trips, /manifests, /imports, /catalog, /quotes, /applications, /payment-attempts, /policies, /telex-applications, /commissions and /settlements.

Explicit command endpoints accept a quote, submit a telex case, request an amendment/refund, or approve a decision. Clients cannot freely PATCH financial/approval status fields. Mutations accept idempotency keys and record revision checks. Imports and reports return job IDs with progress and row-level errors. Every resource request enforces ownership and role scope.

Important events: PaymentConfirmed, PolicyIssued, PolicyDocumentReady, PolicyCancelled, RefundConfirmed, TelexSubmitted, TelexApproved and CommissionEligible. Include event ID, aggregate ID/version, correlation ID and schema version; avoid embedding passport lists in events.

## Public verification and documents

QR URLs contain a high-entropy revocable token, not personal data or merely the sequential policy number. Verification reads authoritative policy status with cache invalidation/short validity if caching is introduced. On outages, display verification unavailable and last-confirmed freshness where applicable; never infer valid coverage from an old PDF alone.

Public output exposes policy reference, insurer, applicable dates, limited masked identity and status. Full manifests/PDFs require scoped authorization. Border users needing full identity receive a dedicated authenticated role. Log access with a defined retention rule.

Documents record policy version, template version, checksum, object key and generation timestamp. Embed Lao fonts, test multi-page annexes and use real QR verification tests. Use approved electronic signing/sealing if required by the insurer/government agreement; a printed signature image is not a cryptographic signature.

## Deployment and operations

- Separate development, staging and production; synthetic personal data in non-production.
- Laos management team owns access approvals, deployment operations and incident response; restrict production administration with MFA and private access.
- Deploy at least two API instances and independently scaled workers. Place database standby in a separate approved failure domain where available. Shared power/network infrastructure remains a correlated risk.
- Keep private databases and object stores off the public network. Allow only required provider ingress/egress. Cloud logs, backups, support access and CDN paths are included in the data-location decision.
- Encrypt transport, disks, objects and sensitive fields; manage keys separately and rotate credentials. Use a non-owner application database role. Apply tenant authorization plus tested row security where appropriate.
- Back up database with point-in-time recovery and versioned objects. Keep a protected copy in a second approved location. Exercise restore and reconcile recovered financial data against providers.
- Alert on paid-but-unissued age, document failures, webhook backlog, unresolved reconciliation cases, withdrawn agreements, telex review age, license expiry and settlement discrepancies.
- Structured logs carry correlation IDs and redact identities, tokens and document bodies. Protect audit records from ordinary application updates and export to tamper-resistant storage.
- During provider outages, preserve drafts and queue safe work. Do not report successful payment without evidence. During database outages, stop financial mutations and fail verification visibly.

## Scaling and trade-offs

| Stage | Likely pressure | Response |
|---|---|---|
| Baseline | PDF rendering and large imports | Separate worker pools, upload limits, bounded batches and per-agency quotas |
| 10x | Reporting and audit growth; provider throttling | Read replicas for reports, archival/partitioning based on measured queries, broker-backed delivery, per-provider limits |
| 100x | Database write volume and shared-tenant contention | Isolate reporting, document and integration services; partition high-volume append tables; evaluate sharding from measured bottlenecks |

Keep payment, issuance identity and finance authoritative in one write boundary until extraction is justified. A modular monolith lowers deployment and transaction complexity. Asynchronous PDFs/integrations improve resilience but require visible pending states and exception tooling. Portable containers/PostgreSQL/object interfaces support Laos/cloud hosting, at the cost of operating more infrastructure than an all-managed platform. Avoid active-active financial writes across sites initially; use controlled failover and fencing.

## Implementation gates and validation

Before build completion, approve: insurer agreements/delegated issuance authority; product matrix and coverage clock; fee/rounding/refund rules; group versus per-traveller contract structure; commission eligibility and settlement basis; approved payment provider capabilities; telex approval owner; hosting/data location/retention; electronic endorsement requirements; SLOs and actual volume estimates.

Required scenario tests: concurrent issuance gives one policy; duplicate/out-of-order payment events give one financial effect; timeout-after-charge recovers without charging twice; overpayments reconcile; expired/revoked quotes and agreements enter approved exception handling; PDF restart retains policy identity; cancellation reverses appropriate commission; cross-agency access is denied; manifest edits do not alter submitted/issued snapshots; backup restoration meets measured RPO/RTO. Load tests validate the peak assumptions and large group imports.

Recommended delivery: (1) agency/KYC/catalog and insurer agreement controls; (2) complete one-insurer/one-provider purchase-to-PDF path and reconciliation; (3) telex and finance approvals; (4) additional insurers/payment methods, operational certification and production rollout. Architect for multiple providers from day one; enable each only after contract and integration acceptance.

## Primary technical references

- Proposed implementation stack and hosting decision matrices: [eTravel tech-stack recommendation](eTravel-tech-stack.md)
- Laos operator shortlist and required service boundary: [hosting option review](eTravel-laos-hosting-review-2026-11-06.md)
- Whole-design gaps and research sequence: [architecture gap review](eTravel-architecture-gap-review-2026-11-06.md)
- Transactional outbox: https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html
- Database row security and bypass behavior: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- Webhook duplicate/order/signature considerations (pattern reference, not a proposed Lao payment provider): https://docs.stripe.com/webhooks

## Not verified

No provider integration, legal/authority validation, production infrastructure, capacity benchmark, recovery drill, application UI or generated PDF was implemented or tested in this design task.
