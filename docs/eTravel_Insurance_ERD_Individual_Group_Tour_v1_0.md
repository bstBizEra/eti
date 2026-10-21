# eTravel Insurance Entity Relationship Diagram

**Individual travellers and group tours · Logical data model v1.0 with two-entry review · 16 October 2026**

**Status:** proposed logical model derived from the BRD, PRD, FRD, FSD and TRD v1.0, updated for the selected two-entry journey where those baselines differ. Current eTravel tables are defined by `server/migrations/`. The separate `bstBizEra/biztrust_ib` reference demonstrator uses synthetic payment and insurer outcomes that provide no coverage.

## 1. Model boundary

The system stores a shared trip and roster independently of its insurance application and TeleTour contract. A retail purchaser may insure several named people, including friends, without creating a TeleTour case; purchaser identity, each insured membership and each person's private-service access remain distinct (ADR-012). For tour groups, the operator may begin with either insurance or TeleTour. Each path references the same stable trip and traveller memberships, and freezes the relevant roster version on quote or TeleTour submission. TeleTour submission also freezes company, guide/vehicle evidence and itinerary. Ministry decisions attach to that exact version. A quote and accepted terms identify an exact insured set. Verified payment produces only a provisional confirmation before applicable permit approval and authoritative insurer bind; no signed pre-permit issuance exception exists (ADR-011). The applicant's organisation owns the business case; agency reviewers receive a scoped grant to a submitted snapshot rather than becoming members of that organisation.

Insurance and TeleTour keep separate records, state machines and decision authorities; they share stable trip and traveller references rather than one status or mutable roster copy. The proposed verification handle belongs to one traveller-trip membership. For a tour group, the same handle resolves current insurer and TeleTour source records and returns their statuses separately with freshness and permitted disclosure. The opaque QR value is not a certificate, permit or authorization token; a scan does not change either source status or confirm an entry event. Individual purchases have no TeleTour application even when the purchaser insures several friends. QR schema, source contracts and privacy rules remain proposed, not implemented.

Identifiers in diagrams are logical keys, not commitments to a database type. `PK` and `FK` annotate candidate primary and foreign keys. `tenant_id` appears on owned records and must participate in enforceable composite keys where cross-tenant references are possible. Cardinality shows the intended business relation; conditional application paths are described below each diagram.

## 2. Identity, profile and evidence

```mermaid
erDiagram
    IDENTITY_USER ||--o{ MEMBERSHIP : holds
    ORGANISATION ||--o{ MEMBERSHIP : grants
    IDENTITY_USER ||--o{ INDIVIDUAL_PROFILE : maintains
    ORGANISATION ||--o{ COMPANY_PROFILE : maintains
    INDIVIDUAL_PROFILE ||--o{ EVIDENCE : supplies
    COMPANY_PROFILE ||--o{ EVIDENCE : supplies
    ORGANISATION ||--o{ CASE_GRANT : receives

    IDENTITY_USER {
        uuid user_id PK
        text provider_id
        text provider_subject
        text status
    }
    ORGANISATION {
        uuid org_id PK
        text org_type
        text jurisdiction
        text status
    }
    MEMBERSHIP {
        uuid membership_id PK
        uuid user_id FK
        uuid org_id FK
        text role
        timestamptz valid_until
    }
    INDIVIDUAL_PROFILE {
        uuid profile_id PK
        uuid owner_user_id FK
        integer version
        text legal_name
    }
    COMPANY_PROFILE {
        uuid profile_id PK
        uuid owner_org_id FK
        integer version
        text legal_name
    }
    EVIDENCE {
        uuid evidence_id PK
        text owner_type
        uuid owner_id
        text evidence_type
        text object_key
        text checksum
        date expires_on
        text verification_status
    }
    CASE_GRANT {
        uuid grant_id PK
        uuid reviewer_org_id FK
        uuid contract_version_id FK
        text purpose
        timestamptz valid_until
    }
```

`EVIDENCE.owner_type + owner_id` is a compact logical abstraction; physical implementation should use typed association tables or separate foreign keys with an exactly-one-owner constraint. The `CASE_GRANT.contract_version_id` points to `CONTRACT_VERSION` below. Each social provider subject is unique within its issuer; email is not an identity key. Profile versions and source evidence referenced by a submitted case are immutable. An uploaded licence is not marked ministry-verified unless an authorised verification source or reviewer confirms it.

## 3. Tour contract and ministry review

```mermaid
erDiagram
    ORGANISATION ||--o{ TRIP : operates
    TRIP ||--o| TOUR_CONTRACT : may_apply
    TRIP ||--o{ TRIP_TRAVELLER : includes
    INDIVIDUAL_PROFILE ||--o{ TRIP_TRAVELLER : identifies
    TOUR_CONTRACT ||--|{ CONTRACT_VERSION : snapshots
    CONTRACT_VERSION ||--|{ CONTRACT_ROSTER_MEMBER : freezes
    TRIP_TRAVELLER ||--o{ CONTRACT_ROSTER_MEMBER : referenced_by
    CONTRACT_VERSION ||--|{ ITINERARY_DAY : schedules
    CONTRACT_VERSION ||--o{ GUIDE_ASSIGNMENT : assigns
    CONTRACT_VERSION ||--o{ VEHICLE_ASSIGNMENT : assigns
    VEHICLE_ASSIGNMENT ||--|{ VEHICLE_TRAVELLER : carries
    CONTRACT_ROSTER_MEMBER ||--o| VEHICLE_TRAVELLER : rides_in
    CONTRACT_VERSION ||--o{ REVIEW_STAGE : routes
    REVIEW_STAGE ||--o{ REVIEW_DECISION : records

    TRIP {
        uuid trip_id PK
        uuid tenant_id FK
        uuid operator_org_id FK
        date departure_date
        date return_date
        integer roster_version
    }
    TRIP_TRAVELLER {
        uuid trip_traveller_id PK
        uuid trip_id FK
        uuid profile_id FK
        text participation_status
    }
    TOUR_CONTRACT {
        uuid contract_id PK
        uuid trip_id FK
        uuid tenant_id FK
        text reference
        integer current_version
        text status
    }
    CONTRACT_VERSION {
        uuid version_id PK
        uuid contract_id FK
        integer version_no
        text manifest_hash
        text evidence_set_hash
        text itinerary_hash
        text snapshot_hash
        timestamptz submitted_at
    }
    CONTRACT_ROSTER_MEMBER {
        uuid roster_member_id PK
        uuid version_id FK
        uuid trip_traveller_id FK
        text identity_digest
        text inclusion_status
    }
    ITINERARY_DAY {
        uuid itinerary_day_id PK
        uuid version_id FK
        date travel_date
        text route
        text meal_shop_stay_ref
    }
    GUIDE_ASSIGNMENT {
        uuid assignment_id PK
        uuid version_id FK
        uuid guide_profile_id FK
        uuid licence_evidence_id FK
        date from_date
        date to_date
    }
    VEHICLE_ASSIGNMENT {
        uuid assignment_id PK
        uuid version_id FK
        uuid vehicle_id FK
        uuid licence_evidence_id FK
        integer capacity
    }
    VEHICLE_TRAVELLER {
        uuid assignment_id FK
        uuid roster_member_id FK
    }
    REVIEW_STAGE {
        uuid stage_id PK
        uuid version_id FK
        uuid agency_org_id FK
        text ministry_kind
        text status
    }
    REVIEW_DECISION {
        uuid decision_id PK
        uuid stage_id FK
        uuid actor_user_id FK
        text outcome
        text reason
        timestamptz decided_at
    }
```

The manifest import is a preview/commit workflow. Invalid rows remain in staging and do not appear in `TRIP_TRAVELLER` until an authorised commit. A committed import increments the shared roster version; each submitted `CONTRACT_VERSION` references the exact membership IDs and frozen profile/evidence versions. The Ministry of Culture and Tourism and Ministry of Public Security have separate `REVIEW_STAGE` records with configured ordering and jurisdiction. A corrected tour creates a new version; decisions on an earlier version cannot approve the changed manifest, licences or itinerary. `REVIEW_DECISION` is append-only, including return-for-correction and revocation. Guide and vehicle details require their own master records or verified external references before physical migration design.

## 4. Product, payment and policy

```mermaid
erDiagram
    INSURER ||--o{ PRODUCT_VERSION : offers
    TRIP ||--o{ INSURANCE_APPLICATION : requests
    INSURANCE_APPLICATION ||--o{ QUOTE : requests
    INSURANCE_APPLICATION ||--o{ APPLICATION_INSURED : freezes
    TRIP_TRAVELLER ||--o{ APPLICATION_INSURED : included_in
    PRODUCT_VERSION ||--o{ QUOTE : prices
    QUOTE ||--o| TERMS_ACCEPTANCE : accepts
    TERMS_ACCEPTANCE ||--o{ PAYMENT : initiates
    PAYMENT ||--o{ PAYMENT_EVENT : receives
    INSURANCE_APPLICATION ||--o{ BIND_ATTEMPT : requests
    BIND_ATTEMPT ||--o| POLICY : confirms
    POLICY ||--|{ CERTIFICATE : covers
    INSURANCE_APPLICATION ||--o{ OUTBOX_EVENT : emits

    INSURER {
        uuid insurer_id PK
        text legal_name
        text integration_status
    }
    PRODUCT_VERSION {
        uuid product_version_id PK
        uuid insurer_id FK
        text product_code
        integer version_no
        text terms_digest
        text status
    }
    INSURANCE_APPLICATION {
        uuid application_id PK
        uuid trip_id FK
        uuid tenant_id FK
        uuid applicant_user_id FK
        text application_kind
        text insured_set_hash
        text status
    }
    APPLICATION_INSURED {
        uuid application_id FK
        uuid trip_traveller_id FK
        text insured_identity_digest
        text inclusion_status
    }
    QUOTE {
        uuid quote_id PK
        uuid application_id FK
        uuid product_version_id FK
        integer roster_version
        text insured_set_hash
        bigint premium_minor
        text currency
        timestamptz expires_at
    }
    TERMS_ACCEPTANCE {
        uuid acceptance_id PK
        uuid quote_id FK
        uuid actor_user_id FK
        text terms_digest
        timestamptz accepted_at
    }
    PAYMENT {
        uuid payment_id PK
        uuid acceptance_id FK
        text provider_ref
        bigint amount_minor
        text currency
        text status
    }
    PAYMENT_EVENT {
        text provider_event_id PK
        uuid payment_id FK
        text payload_hash
        text outcome
        timestamptz received_at
    }
    BIND_ATTEMPT {
        uuid bind_id PK
        uuid application_id FK
        uuid payment_id FK
        uuid approved_contract_version_id FK
        text idempotency_key
        text insurer_ref
        text status
    }
    POLICY {
        uuid policy_id PK
        uuid bind_id FK
        text insurer_policy_ref
        text insured_set_hash
        timestamptz issued_at
    }
    CERTIFICATE {
        uuid certificate_id PK
        uuid policy_id FK
        uuid trip_traveller_id FK
        text object_key
    }
    OUTBOX_EVENT {
        uuid event_id PK
        uuid application_id FK
        text event_type
        text status
        timestamptz created_at
    }
```

An `INSURANCE_APPLICATION` is either `INDIVIDUAL` for a retail purchase with one purchaser and one or more insured people, or `GROUP` for an authorized tour operator. Both reference a trip; a group application may start before any TeleTour contract version exists. The applicable approved version is referenced by the later `BIND_ATTEMPT`, without mutating a submitted insurance application. An individual purchase never requires or creates a TeleTour version solely because several friends are insured. `APPLICATION_INSURED` freezes stable trip-traveller membership IDs, their identity digests and inclusion state for the quote; the canonical insured-set hash covers this exact set. A provisional payment confirmation is a distinct record or view of verified payment and issuance-request state, never a `POLICY`. A `POLICY` represents real coverage bound by the selected risk-bearing insurer and issued/published by eTravel only under approved delegation. The proposed live model must retain the Ministry of Finance central package and coverage version, selected insurer, authoritative bind reference, eTravel issuance authority/version, document number and provenance; no schema change is made by this clarification. The demo's synthetic evidence remains separate and never populates this proposed real `POLICY` table. A successful group bind must reference verified settled payment, the current insured-set hash and the applicable approved TeleTour version under the current guard. A later roster or material itinerary change requires a new version and explicit insurer impact assessment, not relinking an old approval. Certificates may be per traveller according to the insurer contract; `POLICY ||--|{ CERTIFICATE` is the target for a fully issued group and should be relaxed if a provider only delivers a master policy.

## 5. Relational constraints and indexes

| Rule | Database and application enforcement |
| --- | --- |
| Tenant isolation | Include `tenant_id` in each owned table and enforce composite foreign keys such as `(quote_id, tenant_id, owner_id)` where applicable; forced RLS and server-side object checks. |
| Version uniqueness | `UNIQUE(contract_id, version_no)` and one current version pointer; submitted version rows and referenced evidence snapshots cannot be updated. |
| Manifest identity | Use immutable `trip_traveller_id` across both workflows and `UNIQUE(version_id, trip_traveller_id)` for frozen membership; retain import row provenance and resolve legitimate duplicate identity cases explicitly. A row position or document number is not a stable membership key. |
| Itinerary completeness | `UNIQUE(version_id, travel_date)` and transactional validation for every tour date before submission. |
| Review authority | `UNIQUE(version_id, ministry_kind, jurisdiction)` for active stages, with assigned agency and append-only decisions. No inferred approval from silence or timeout. |
| Quote validity | Preserve product version, price, currency, terms digest, insured-set hash, expiry and snapshot hash. Acceptance must match the exact unexpired quote. |
| Event idempotency | Unique provider event ID, payment provider reference, bind idempotency key and insurer policy reference within partner scope. Replays with changed payload conflict. |
| Issuance guard | Transactionally verify the applicable approved TeleTour version for a group, settled payment, exact insured-set hash, authoritative bind by the selected insurer and valid eTravel issuance delegation before creating an ePolicy. Individual purchases follow their applicable insurer guard without TeleTour. |
| Operational access | Index `(tenant_id, status, created_at)`, `(contract_id, version_no)`, `(agency_org_id, status, submitted_at)`, `(payment_id, received_at)`, and `(status, created_at)` on the outbox, adapting after query plans. |

Sensitive identity attributes should be encrypted or tokenised according to the threat model. Store money in integer minor units with an explicit currency, and all event times as timezone-aware UTC. Evidence object keys point to private storage; database rows retain checksum, provenance, verification method, expiry and access history. Retention periods await legal and ministry decisions.

## 6. Reference demonstrator context

| Current BizTrust demonstrator | Proposed eTravel model | Migration implication |
| --- | --- | --- |
| `memberships(subject, tenant_id, owner_id, role)` | Identity, organisation, multi-membership and scoped case grants | Extend identity and role model without giving agency reviewers a tenant-wide operations role. |
| `quotes` with product snapshot fields | Product version and application-linked immutable quotes | Preserve existing demo contract while designing a distinct versioned domain migration. |
| `applications` with customer/consent JSON | Individual/group application with insured set and optional contract version | Normalise sensitive participants and snapshots; migrate only with provenance and owner decision. |
| `invoices`, `provider_events`, `payment_inbox` | Payment, verified event and reconciliation | Preserve signed, replay-safe processing and composite tenant relationships. |
| `outbox`, `audit_events` | Generic outbox, append-only business and access audit | Extend event kinds and case references; keep least-privilege writes and forced RLS. |
| Explicit insurer simulator and no-coverage evidence | Authoritative bind, real policy and certificates | Never reinterpret synthetic results as real coverage. Production enablement requires insurer agreement and acceptance tests. |
| No tour or ministry tables in inspected migrations | Contract versions, traveller manifest, itinerary, licences, review stages | New bounded context and migrations; ministry transport/legal authority remains a decision gate. |

The separate `bstBizEra/biztrust_ib` demonstrator describes React/Vite, Express/TypeScript and PostgreSQL. eTravel uses the independently selected React/NestJS/PostgreSQL application recorded in ADR-001. The BizTrust observations below are reference context and do not describe deployed eTravel services or live integrations.

## 7. Physical-design decisions to close

1. Define a compatible eTravel migration from `cases.payload` and index-based `verification_handles` to stable trip membership and per-workflow snapshots, preserving synthetic history and tenant isolation.
2. Define government case-sharing legal basis, ministry identity and jurisdiction, authoritative licence source and approval/revocation semantics.
3. Confirm insurer product/quote/bind/certificate contract and whether one group policy covers all travellers or produces individual policies.
4. Confirm provider payment settlement, refunds and reconciliation model; never equate QR display with paid status.
5. Resolve personal identity retention, data residency, document encryption and legal audit requirements before locking field types and indexes.

**Repository evidence consulted:** [architecture and release boundary](https://github.com/bstBizEra/biztrust_ib/blob/main/docs/architecture.md), [foundation migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/001-foundation.sql), [payment inbox migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/002-payment-inbox.sql), [tenant link migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/004-tenant-links.sql). Repository inspection was read-only.
