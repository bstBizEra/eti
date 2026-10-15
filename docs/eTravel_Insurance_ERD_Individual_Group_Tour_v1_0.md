# eTravel Insurance Entity Relationship Diagram

**Individual travellers and group tours · Logical data model v1.0 · 15 October 2026**

**Status:** proposed eTravel extension. This is a design artifact aligned to the BRD, PRD, FRD, FSD and TRD v1.0. It is not a representation of tables already deployed in BizTrust. The referenced GitHub repository currently implements a local demonstrator with synthetic payment and insurer outcomes, and its downloaded evidence explicitly has no coverage.

## 1. Model boundary

The system stores one application per individual trip or group tour contract version. A group contract is prepared from a manifest, company and guide/vehicle evidence, and day-by-day itinerary. Submission freezes a version. Ministry decisions attach to that exact version. A quote and accepted terms identify an exact insured set. Payment and insurer bind are independent prerequisites for a real policy. The applicant's organisation owns the business case; agency reviewers receive a scoped grant to a submitted snapshot rather than becoming members of that organisation.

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
    ORGANISATION ||--o{ TOUR_CONTRACT : operates
    TOUR_CONTRACT ||--|{ CONTRACT_VERSION : snapshots
    CONTRACT_VERSION ||--o{ TOUR_TRAVELLER : lists
    INDIVIDUAL_PROFILE ||--o{ TOUR_TRAVELLER : identifies
    CONTRACT_VERSION ||--|{ ITINERARY_DAY : schedules
    CONTRACT_VERSION ||--o{ GUIDE_ASSIGNMENT : assigns
    CONTRACT_VERSION ||--o{ VEHICLE_ASSIGNMENT : assigns
    CONTRACT_VERSION ||--o{ REVIEW_STAGE : routes
    REVIEW_STAGE ||--o{ REVIEW_DECISION : records

    TOUR_CONTRACT {
        uuid contract_id PK
        uuid tenant_id FK
        uuid operator_org_id FK
        text reference
        date departure_date
        date return_date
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
    TOUR_TRAVELLER {
        uuid tour_traveller_id PK
        uuid version_id FK
        uuid profile_id FK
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

The manifest import is a preview/commit workflow. Invalid rows remain in `IMPORT_BATCH` and `IMPORT_ROW_ERROR` staging records and do not appear in `TOUR_TRAVELLER` until an authorised commit. Each submitted `CONTRACT_VERSION` references frozen profile and evidence versions. The Ministry of Culture and Tourism and Ministry of Public Security have separate `REVIEW_STAGE` records with configured ordering and jurisdiction. A corrected tour creates a new version; decisions on an earlier version cannot approve the changed manifest, licences or itinerary. `REVIEW_DECISION` is append-only, including return-for-correction and revocation. Guide and vehicle details require their own master records or verified external references before physical migration design.

## 4. Product, payment and policy

```mermaid
erDiagram
    INSURER ||--o{ PRODUCT_VERSION : offers
    INSURANCE_APPLICATION ||--o{ QUOTE : requests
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
        uuid tenant_id FK
        uuid applicant_user_id FK
        uuid contract_version_id FK
        text application_kind
        text insured_set_hash
        text status
    }
    QUOTE {
        uuid quote_id PK
        uuid application_id FK
        uuid product_version_id FK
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
        uuid insured_profile_id FK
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

An `INSURANCE_APPLICATION` is either `INDIVIDUAL` with an individual trip and insured-person record, or `GROUP` with a non-null `contract_version_id`; enforce the branch through a check or subtype tables. Model insured persons with an `APPLICATION_INSURED` join table (`application_id`, `profile_id`, inclusion state) and calculate a canonical insured-set hash over that frozen set. A `POLICY` represents real insurer-confirmed coverage only. The demo's synthetic evidence remains a separate record type and never populates this proposed real `POLICY` table. A payment may be retried, but a successful bind must reference a verified settled payment and an approval snapshot for the same active contract version. Certificates may be per traveller according to the insurer contract; `POLICY ||--|{ CERTIFICATE` is the target for a fully issued group and should be relaxed if a provider only delivers a master policy.

## 5. Relational constraints and indexes

| Rule | Database and application enforcement |
| --- | --- |
| Tenant isolation | Include `tenant_id` in each owned table and enforce composite foreign keys such as `(quote_id, tenant_id, owner_id)` where applicable; forced RLS and server-side object checks. |
| Version uniqueness | `UNIQUE(contract_id, version_no)` and one current version pointer; submitted version rows and referenced evidence snapshots cannot be updated. |
| Manifest identity | `UNIQUE(version_id, identity_digest)` after documented normalisation; retain import row provenance and resolve legitimate duplicate identity cases explicitly. |
| Itinerary completeness | `UNIQUE(version_id, travel_date)` and transactional validation for every tour date before submission. |
| Review authority | `UNIQUE(version_id, ministry_kind, jurisdiction)` for active stages, with assigned agency and append-only decisions. No inferred approval from silence or timeout. |
| Quote validity | Preserve product version, price, currency, terms digest, insured-set hash, expiry and snapshot hash. Acceptance must match the exact unexpired quote. |
| Event idempotency | Unique provider event ID, payment provider reference, bind idempotency key and insurer policy reference within partner scope. Replays with changed payload conflict. |
| Issuance guard | Transactionally verify current version, both required approvals, settled payment, exact insured-set hash and authoritative insurer bind before creating a policy. |
| Operational access | Index `(tenant_id, status, created_at)`, `(contract_id, version_no)`, `(agency_org_id, status, submitted_at)`, `(payment_id, received_at)`, and `(status, created_at)` on the outbox, adapting after query plans. |

Sensitive identity attributes should be encrypted or tokenised according to the threat model. Store money in integer minor units with an explicit currency, and all event times as timezone-aware UTC. Evidence object keys point to private storage; database rows retain checksum, provenance, verification method, expiry and access history. Retention periods await legal and ministry decisions.

## 6. Reconciliation with the selected GitHub repository

| Current BizTrust demonstrator | Proposed eTravel model | Migration implication |
| --- | --- | --- |
| `memberships(subject, tenant_id, owner_id, role)` | Identity, organisation, multi-membership and scoped case grants | Extend identity and role model without giving agency reviewers a tenant-wide operations role. |
| `quotes` with product snapshot fields | Product version and application-linked immutable quotes | Preserve existing demo contract while designing a distinct versioned domain migration. |
| `applications` with customer/consent JSON | Individual/group application with insured set and optional contract version | Normalise sensitive participants and snapshots; migrate only with provenance and owner decision. |
| `invoices`, `provider_events`, `payment_inbox` | Payment, verified event and reconciliation | Preserve signed, replay-safe processing and composite tenant relationships. |
| `outbox`, `audit_events` | Generic outbox, append-only business and access audit | Extend event kinds and case references; keep least-privilege writes and forced RLS. |
| Explicit insurer simulator and no-coverage evidence | Authoritative bind, real policy and certificates | Never reinterpret synthetic results as real coverage. Production enablement requires insurer agreement and acceptance tests. |
| No tour or ministry tables in inspected migrations | Contract versions, traveller manifest, itinerary, licences, review stages | New bounded context and migrations; ministry transport/legal authority remains a decision gate. |

The repository currently states a React/Vite, Express/TypeScript and PostgreSQL implementation. The TRD's NestJS reference choice is a proposed alternative, not the present codebase; architecture review should select whether to retain Express before implementation. Its APISIX gateway and real integrations are also future work, not deployed components.

## 7. Physical-design decisions to close

1. Select whether eTravel extends the existing BizTrust database/tenancy or uses a separately governed database and API, with migration and isolation proof.
2. Define government case-sharing legal basis, ministry identity and jurisdiction, authoritative licence source and approval/revocation semantics.
3. Confirm insurer product/quote/bind/certificate contract and whether one group policy covers all travellers or produces individual policies.
4. Confirm provider payment settlement, refunds and reconciliation model; never equate QR display with paid status.
5. Resolve personal identity retention, data residency, document encryption and legal audit requirements before locking field types and indexes.

**Repository evidence consulted:** [architecture and release boundary](https://github.com/bstBizEra/biztrust_ib/blob/main/docs/architecture.md), [foundation migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/001-foundation.sql), [payment inbox migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/002-payment-inbox.sql), [tenant link migration](https://github.com/bstBizEra/biztrust_ib/blob/main/server/migrations/004-tenant-links.sql). Repository inspection was read-only.
