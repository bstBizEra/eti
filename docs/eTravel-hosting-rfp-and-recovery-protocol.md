# Comparable Laos hosting request and recovery protocol

Prepared 6 November 2026. **Ready for procurement review; not sent to providers. No offer, SLA or recovery result has been received.** Use the same request and acceptance protocol for LANIC or its authorized government-cloud operator, GDMS, Lao Telecom Cloud, Unitel Cloud, and any LaoDC VM/second-site offer. Record actual answers in the [hosting review evidence register](eTravel-laos-hosting-review-2026-11-06.md). DigitalOcean has no published Laos compute region and is outside this production comparison.

## Identical workload and service boundary for every respondent

- Government-related eTravel insurance and telex platform, operated by an in-house TypeScript/Node.js team in Laos; two or more API instances and independent workers, PostgreSQL, private object storage, OIDC identity, public verification, payment/bank and insurer links.
- Planning load, **not measured demand**: 10,000 policies/day, average five travellers/policy, 500 dynamic HTTP requests/second peak; PDF growth about 0.91 TB/year before replication and backups. Include KYC uploads, telex documents, logs, audit and database growth as separately quoted capacities.
- Proposed targets: 99.9% monthly core API availability, database RPO at most five minutes and recovery RTO at most 60 minutes. Respondents must say what they can contract and demonstrate; do not silently accept these as offered service levels.
- Production compute, databases, objects, transaction logs, backups, management plane, security logs and privileged operations remain in approved locations in Laos. Any foreign processing, CDN inspection or remote support access must be itemized for separate approval; do not assume permission.

## Provider response form

| Required answer | Evidence to attach | Response/identifier |
|---|---|---|
| Legal contracting entity, authority to serve this project, subcontractors | Registration/license or government service mandate; draft agreement | PENDING |
| Physical primary and separate recovery facility in Laos; power/network failure domains | Named addresses, diagrams and site assurance reports | PENDING |
| Compute/container services, load balancing, private networking and DDoS/WAF | Service design and capability list | PENDING |
| PostgreSQL operating model, failover, point-in-time recovery and patching | Database architecture, responsibility matrix and supported versions | PENDING |
| Object storage, S3 compatibility if offered, versioning, encryption and export | API/storage specification and sample export | PENDING |
| Backups: interval, immutability, retention, second-site copy and restore ownership | Backup policy, topology and last drill report | PENDING |
| Keys, secrets, administrator location, MFA, break-glass and audit | Access and key-custody design; support/subcontractor roster | PENDING |
| Incident support hours, severity/response/restoration times, escalation and credits | SLA and named support organization | PENDING |
| Monitoring, logs, telemetry and CDN destinations | Data-flow map including every external processor | PENDING |
| Capacity/pricing at baseline and 2× load; storage/egress/backup/support costs | Itemized monthly and one-time price schedule, assumptions and validity | PENDING |
| Exit: database and object export, migration assistance, data deletion and contract termination | Exit schedule and sample deliverables | PENDING |

Every proposal must identify the exact covered service boundary and any exclusions. Marketing pages or a VM snapshot alone do not constitute an accepted proposal or recovery result. Procurement records the respondent, contact, submission date, document version, reviewer and evidence reference in the hosting review. The project sponsor then compares only offers that satisfy the Laos location and management gate.

## Witnessed recovery exercise, same script for each qualifying operator

1. Deploy an isolated sample application and a PostgreSQL database in the proposed Laos primary facility. Put only synthetic traveller, payment and telex records into it. Record location, build/configuration and starting transaction sequence.
2. Commit a payment-confirmed record, one policy number, one balanced illustrative journal and one MoCT-approved/MoPS-pending telex case. Record timestamps, object checksums, provider-reference substitutes and last acknowledged transaction.
3. Trigger a controlled primary-facility or primary-database outage under the operator's normal procedure. Start independent timers at the last acknowledged write and incident declaration.
4. Recover at the named Laos secondary facility using the proposed transaction-log and object-backup path. Fence the old primary before reopening writes. Record who performed each step and which tools or administrators accessed the data.
5. Measure actual data loss window against the last acknowledged transaction (RPO) and time until verified read and safe write service (RTO). Confirm one policy identity, no duplicate payment or commission, balanced journal, valid telex decision versions and matching policy/document checksums.
6. Verify provider and bank reconciliation procedure for any paid-but-unissued or ambiguous transactions. Demonstrate public verification's behavior during and after outage. Export logs and a signed/witnessed report with observed results, exceptions and remediation.

Acceptance requires recorded **actual** RPO ≤5 minutes and RTO ≤60 minutes if the sponsor adopts those proposed targets, plus a service boundary that keeps required production data and management in Laos. A failed or unrun exercise leaves the provider selection gate open. Contracted targets may be revised only by an authorized sponsor decision recorded with rationale, cost and business impact.

## Procurement outcome record

| Candidate | Proposal ID/date | Location and management gate | SLA and support gate | Witnessed recovery result | Total cost basis | Decision / approver / evidence |
|---|---|---|---|---|---|---|
| LANIC / authorized government operator | PENDING | PENDING | PENDING | NOT RUN | PENDING | PENDING |
| GDMS | PENDING | PENDING | PENDING | NOT RUN | PENDING | PENDING |
| Lao Telecom Cloud | PENDING | PENDING | PENDING | NOT RUN | PENDING | PENDING |
| Unitel Cloud | PENDING | PENDING | PENDING | NOT RUN | PENDING | PENDING |
| LaoDC, if proposed | PENDING | PENDING | PENDING | NOT RUN | PENDING | PENDING |
