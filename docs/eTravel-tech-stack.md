# eTravel platform: proposed technology stack

Decision status: **proposed for technical review**. This is a technology recommendation, not a hosting, procurement, security, or data-residency approval. It aligns with the current system design and business rules: insurance issuance under insurer agreements; five insurer integrations over time; distinct insurance and telex workflows; parallel MoCT/MoPS telex review with joint issuance as the proposed route; and telex availability without eTravel insurance.

## Decision criteria and assumptions

- Production data and platform management must be hosted in Laos and cloud hosting is desired. The exact provider, region, cross-border support access, backup location, and data classification are not yet approved.
- Start with agency-assisted sales and moderate traffic. Optimize for correctness, auditability, predictable operating effort, local maintainability, and exit options before extreme scale.
- The user confirmed a TypeScript/Node.js implementation team with in-house operations on 6 November 2026. PostgreSQL, Linux container, security, and incident-response depth; staffing levels; 24/7 coverage; budget; target traffic; and the selected cloud operator still need evidence.
- Keep policy issuance, payment confirmation, ledger postings, commission calculations, and telex decisions in a modular application with explicit database transactions. Move a module to a separate service only when a measured scaling, team ownership, or isolation need justifies it.

## Recommended stack

| Layer | Recommended choice | Why it fits | Alternative |
|---|---|---|---|
| Agency, ministry, insurer and operations portals | Next.js App Router, React, TypeScript; Lao/English localization; responsive browser app | One web delivery model for public, agency and staff experiences; broad hiring pool; suitable for forms, tables and dashboards. Keep role-specific navigation and authorization in the API. Self-host behind a reverse proxy. | Vue/Nuxt if the team already operates Vue; server-rendered templates for a very small internal-only pilot |
| Backend/API | NestJS on Node.js 24 LTS, TypeScript; modular monolith; REST/JSON with OpenAPI | Shared language and validation types with the web team; clear modules and guards for agency scopes and government roles; good fit for payment webhooks and asynchronous jobs. Nest's current docs support TypeScript and Node.js. | Spring Boot/Java or ASP.NET Core/C# if the available team has stronger experience in those stacks or requires an established government enterprise platform |
| Primary data store | PostgreSQL, current supported major release selected at implementation; managed by the approved operator or self-managed in Laos | Relational constraints and transactions suit policy number uniqueness, payment reconciliation, ledger entries, immutable submissions, and dual ministry approvals. PostgreSQL major releases receive five years of support; plan upgrades and use the latest minor in the selected major. | Commercially supported PostgreSQL distribution where local support needs it; do not choose a NoSQL primary store for these workflows |
| Database access | Prisma or TypeORM behind explicit domain services and reviewed migrations; use SQL directly for critical locking/ledger queries | Developer productivity with a clear schema and migrations; retain database constraints and transaction semantics as the authority for money and issuance. Pick one ORM, do not mix competing migration owners. | `pg`/SQL-first with a migration tool if the team is SQL-heavy |
| Background jobs | PostgreSQL transactional outbox plus a worker process; add RabbitMQ when durable queue throughput or independent consumers justify it | Avoids introducing a broker before scale requires one. Outbox ensures committed payments/issues are not lost between database state and asynchronous PDFs, insurer reporting, notifications, and exports. RabbitMQ is a portable upgrade path. | Managed AMQP broker if available inside the approved Laos boundary |
| Cache/rate limit | Start with PostgreSQL/reference data and in-process caching where safe; add Valkey for shared cache and throttling if needed | Keeps initial operations smaller. Cache is never authoritative for payment, cover, policy status, or approvals. Valkey is a Redis-compatible option; verify its current license and support terms before adopting. | Redis only after a license review and an explicit support choice; Redis 8 has AGPLv3 as an option as well as source-available licenses, so assess use and obligations before procurement. |
| Identity and access | OIDC identity provider; Keycloak is the portable self-hosted candidate; MFA for privileged ministry, finance, insurer and platform accounts; application-level organization and role scopes | Supports federation and keeps authentication concerns out of business modules. Ministry affiliation alone must not grant every telex action. Keycloak has a documented production configuration. | Government identity provider or a contracted IAM provider if approved and interoperable; verify residency and recovery control |
| File storage | Private S3-compatible object storage in Laos for KYC files, uploads, policy PDFs, and telex documents; versioning, encryption, malware scanning, checksums, short-lived downloads | Supports large documents without making PostgreSQL backups balloon; S3 API gives a migration boundary between providers. | Provider-native blob storage if it is inside the approved data boundary and supports versioning and export |
| PDF and QR | Dedicated worker using a tested HTML-to-PDF or PDF library with embedded Lao fonts; QR points to a revocable, high-entropy verification token | The worker can retry without creating another policy. Keep insurance policy verification separate from telex authorization verification; never put passport data in QR URLs. | Insurer-supplied document renderer if agreements require it |
| Edge and ingress | Laos-approved reverse proxy/WAF/load balancer; TLS termination, payload limits, rate limits, private dynamic responses | Protects self-hosted web and APIs; lets deployment remain portable. Confirm where edge logs and request inspection are processed before enabling a foreign CDN/WAF. | In-country managed WAF/load balancer if operator capabilities meet the requirements |
| Deployment | OCI containers; managed Kubernetes only if the Laos operator has mature operations and support. Otherwise two or more VMs with systemd/container runtime, reverse proxy and repeatable deployment. Infrastructure as code with Terraform/OpenTofu where supported. | Avoid making Kubernetes a prerequisite for launch. Keep images and deployment manifests portable and source-controlled. | Managed application platform inside an approved Laos region |
| Observability | OpenTelemetry instrumentation; Prometheus-compatible metrics, Grafana dashboards, centralized structured logs, trace backend; redact or tokenize passport/payment data | Gives correlated monitoring across checkout, issuance, document generation and telex deadlines. OpenTelemetry JS traces and metrics are documented stable; JS logs are listed as development, so use structured application logs with an explicit collector pipeline. | Operator's existing monitoring stack, if it supports export, access controls and Laos data location |
| Delivery and security | Git-based CI/CD, dependency and container scanning, signed images, secrets manager, staged approvals, database migration checks, tested backup restores | Repeatable releases and restricted production access reduce accidental policy/finance changes. | Existing government CI platform if it meets these controls |

## Weighted comparison: backend platform

Scores are 1 (weak) to 5 (strong). Weights favor the platform's local talent and operating fit; adjust after reviewing the actual delivery team and hosting operator.

| Criterion | Weight | NestJS/TypeScript | Spring Boot/Java | ASP.NET Core/C# |
|---|---:|---:|---:|---:|
| Confirmed team fit and shared skills with web | 25% | 5 | 2 | 2 |
| Workflow, transaction and integration ecosystem | 25% | 4 | 5 | 5 |
| Local deployment portability | 15% | 5 | 5 | 5 |
| Delivery speed for a modular web platform | 15% | 5 | 3 | 4 |
| Long-term support and enterprise tooling | 10% | 4 | 5 | 5 |
| Runtime/operations simplicity for initial scale | 10% | 4 | 3 | 4 |
| **Weighted score** | **100%** | **4.55/5** | **3.75/5** | **4.00/5** |

The confirmed TypeScript/Node.js team supports NestJS as the backend proposal. In-house operations does not yet establish PostgreSQL, identity, security, or 24/7 production support capability. Confirm named ownership and coverage before treating the operational model as ready.

## Decision matrix: hosting model

| Criterion | Weight | Laos-operated VMs/containers | Laos-managed Kubernetes | Foreign-region public cloud |
|---|---:|---:|---:|---:|
| Keeps data/management in Laos | 30% | 5 | 5 | 1 |
| Operational simplicity at launch | 25% | 3 | 2 | 5 |
| Portability and exit options | 20% | 5 | 4 | 3 |
| High availability and recovery features | 15% | 3 | 4 | 5 |
| Cost predictability and local control | 10% | 4 | 3 | 2 |
| **Weighted score** | **100%** | **4.10/5** | **3.70/5** | **3.10/5** |

These are deployment-model scores, not vendor scores. Given the current requirement, use the first option unless the in-country cloud operator demonstrates managed Kubernetes and database operations with acceptable support, backup, and restore evidence. Foreign public cloud is not a default while Laos hosting and permitted cross-border access remain conditions to resolve. See the [Laos hosting option review](eTravel-laos-hosting-review-2026-11-06.md) for provider evidence and the proposed service boundary.

## Build, buy, and open-source boundaries

- **Build:** quote/product rules, insurer agreement and activation controls, policy issuance, payment reconciliation, commission ledger, telex workflow, ministry authorization records, and public verification. These contain the project's differentiating and regulated business rules.
- **Buy/contract:** payment processing, SMS/email delivery, local cloud/hosting, managed security edge, and insurer or government connectivity when approved contracts exist. Use adapters so one provider's API does not become the domain model.
- **Use open source:** PostgreSQL, NestJS, Next.js, Keycloak, OpenTelemetry, and container tooling, with a software bill of materials and license review. Review operational burden and security maintenance before self-hosting.
- **Keep an exit path:** PostgreSQL logical backups, S3-compatible object export, portable OCI images, OpenAPI contracts, infrastructure definitions, and provider-neutral payment/identity interfaces. Provider adapters still incur migration work; portability is not zero-cost.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| TypeScript recommendation does not fit the eventual delivery team | Validate team skills before procurement; re-score with actual team and support capacity. Prefer Java/C# if that is the maintainable local choice. |
| Laos operator cannot offer resilient managed database/object storage | Run a discovery and recovery proof with the operator; document RPO/RTO, failure domains, replication location, privileged support access and restore ownership before production. |
| Data crosses borders through backups, edge logs, telemetry, support tools, or payment callbacks | Inventory all data paths, minimize sensitive fields, redact logs, and require approval for each external endpoint and backup location. |
| Adding microservices or Kubernetes too early increases operational load | Begin with one modular API deployment plus worker deployment; extract only after measured scaling, isolation, or ownership needs. |
| Queue or provider retries duplicate money/policy effects | Idempotency keys, unique constraints, transactional outbox, verified payment events, and reconciliation remain mandatory regardless of chosen broker. |
| Cache or queue is mistaken for the source of truth | PostgreSQL remains authoritative for payment, policy, commission and ministry decision state. Cache and jobs may be rebuilt from authoritative records. |
| OSS license or version changes create unexpected obligations | Pin versions, track end-of-support dates and license notices, review Redis/Valkey choice, and include dependency review in procurement and release gates. |

## Decision gates before implementation

1. Record the confirmed TypeScript/Node.js and in-house operations team; confirm named PostgreSQL, Linux, security, identity, on-call and restore owners, staffing and coverage. Re-score again if the operating team changes.
2. Confirm Laos hosting operator, service regions, data location, permitted support access, backup geography, network connectivity and RPO/RTO.
3. Select the identity provider and integration route for ministry/agency accounts; decide account recovery and MFA policy.
4. Confirm contracted banks/gateways, callback reachability, QR method, settlement reporting, refund operations and test environments.
5. Confirm insurer connectivity and whether each insurer needs synchronous issuance acknowledgment or only reporting.
6. Confirm telex final joint endorsement method, certificate/signature requirements, verification audience and retention policy.
7. At procurement, pin then-current supported framework/runtime/database releases and review licenses, patches and vendor support. Node 24 is currently LTS; choose a supported LTS line and validate all libraries together at build time.

## References checked 6 November 2026

- [Next.js self-hosting guide](https://nextjs.org/docs/app/guides/self-hosting) — recommends a reverse proxy for a self-hosted Node deployment and discusses shared cache coordination across instances.
- [NestJS first steps](https://docs.nestjs.com/first-steps) — TypeScript/Node requirements and framework baseline.
- [Node.js release page](https://nodejs.org/en/blog/release) — Node 24 LTS is currently available; verify again when implementation starts.
- [PostgreSQL versioning policy](https://www.postgresql.org/support/versioning/) — major version support period and minor upgrade guidance.
- [Keycloak production configuration](https://www.keycloak.org/server/configuration-production) — production configuration guidance for self-hosted identity.
- [OpenTelemetry JavaScript](https://opentelemetry.io/docs/languages/js/) — current signal maturity and supported Node LTS policy.
- [Redis license overview](https://redis.io/de/legal/licenses/) — current Redis licensing options and their distinctions.

This document recommends a stack. It does not establish a hosting/data-residency approval, provider contract, production configuration, performance benchmark, security assessment, or deployment acceptance.
