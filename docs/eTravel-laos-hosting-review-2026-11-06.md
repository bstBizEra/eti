# eTravel Laos hosting option review

Date: 6 November 2026. Status: **market screen; no provider selected or certified**. This review compares public service descriptions with the eTravel architecture's proposed 99.9% monthly availability, recovery point objective (RPO) of at most five minutes, recovery time objective (RTO) of at most 60 minutes, private data storage, and Laos-based production management. Public marketing claims do not establish a contractual SLA or actual recovery capability.

## Service boundary to procure

| Component or operation | Required location/control | Evidence required before selection |
|---|---|---|
| Production compute, PostgreSQL primary/standby, object storage, KYC/traveller files, policy and telex PDFs | In Laos, in approved named facilities; separate failure domains for primary and standby | Facility addresses, architecture, operator and subcontractor list, network/data-flow diagram, encryption and key custody |
| Backups, database transaction logs, object versions, audit archives and disaster recovery environment | In Laos, at a distinct approved location with protected retention | Backup topology, site addresses, retention, immutability/access rules, restore exercise meeting RPO/RTO |
| Management plane, monitoring, logs, support tooling, CI/CD secrets and privileged access | Laos-controlled operations; any offshore access or telemetry requires explicit approval | Support access roster/location, MFA, break-glass process, log destinations, vendor remote-access terms, subcontractors |
| Public edge, WAF/CDN, DNS, payment and insurer connections | Only approved paths may receive sensitive payloads or logs | Endpoint and transit map, cache/log settings, provider data-processing terms and incident contacts |
| Financial/authority recovery after failover | One fenced primary writer; reconcile payment, policy number and telex state before reopening mutations | Failover runbook, provider reconciliation procedure, recovery drill and accountable incident owner |

The service boundary is a **target design**. The exact sites, backup method, key holder, and operating organization remain to be selected and approved. A provider offering servers in Laos may still route backups, support access, or security logs abroad; the contract and technical deployment must settle each path.

## Publicly evidenced options

| Candidate | Publicly described services relevant here | What is still unverified for eTravel | Initial assessment |
|---|---|---|---|
| [Lao National Internet Center (LANIC)](https://pilot.data.gov.la/organization/about/lanic) | The Lao government data portal describes LANIC's national data center and government/commercial cloud role; a [World Bank report](https://documents1.worldbank.org/curated/en/099445010192229771/pdf/P177067071faad02c0b7ec0ec39157cfae9.pdf) also describes its government-cloud function. | Whether this project can procure capacity; the actual contracting/operating entity; named facilities, isolated environments, PostgreSQL/PITR, object storage, second-site recovery, SLA, support hours, cost, and joint ministry access model. | **Priority government-pathway enquiry.** Request an official service proposal and authority/eligibility statement; public institutional descriptions are not a service offer. |
| [GDMS](https://gdms.la/) | Claims in-country VPC/VPS/IaaS, government cloud, Lao team, managed security, and backup/disaster recovery with copies in-country. | Exact facility and second-site separation, PostgreSQL/PITR and S3 compatibility, tested RPO/RTO, SLA, support escalation, key custody, independent certifications, price and contractual data flow. | **Shortlist for detailed request for proposal (RFP).** Strongest published match to government and in-country recovery needs; claims require evidence. |
| [Lao Telecom Cloud](https://laotel.com/la/cloud-computing.php) | Describes compute, containers, database, storage, networking, local availability zone and local object storage. | Exact locality/failure domains, managed PostgreSQL and backup detail, point-in-time restore, S3 API, SLA, support coverage, prices, security and data-flow terms. | **Shortlist for RFP.** Broad platform surface publicly listed, but recovery and operations evidence is sparse. |
| [Unitel Cloud](https://ucloudserver.unitel.com.la/) | Describes virtual compute, cloud backup, storage, WAF/DDoS and Lao support contact. Its [backup page](https://ucloudserver.unitel.com.la/Home/CloudBackup) says backup is on a system separate from the VM; its [storage page](https://ucloudserver.unitel.com.la/Home/CloudStorage) describes S3 support. | Proof of Laos-only location for every service and backup, whether separate system also means separate site, PostgreSQL/PITR, RPO/RTO, SLA, support response and contractual access/log terms. | **Shortlist for RFP.** Useful infrastructure features; second-site and database recovery need proof. |
| [LaoDC](https://laodc.com/) | States it operates a Vientiane data center with virtual/dedicated servers, colocation, backups, redundant fiber/power and local contact. Its [VPS catalogue](https://laodc.com/products/vps) offers **LA or SG** location choices. | Guaranteed LA placement of all resources and backups, separate Laos recovery site, managed database/object storage, SLA, 24/7 response, RPO/RTO and public-sector operating arrangements. | **Consider for VM/colocation route or independent Laos backup site.** The LA/SG choice requires explicit contract placement and data-path control. |
| [DigitalOcean](https://docs.digitalocean.com/platform/regional-availability/) | Its published compute regions include Singapore (`sgp1`) and other foreign regions, with managed PostgreSQL and support plans. No Laos compute region is listed. | No in-country production compute/storage/management option is evidenced. Regional support, backup and restore features do not establish Laos residency. | **Does not meet the stated production boundary.** Possible development with synthetic data only under a separate approved tooling policy; do not use for production, standby, backups, logs or sensitive test data. |

These are candidates, not claims of equivalence or verified compliance. Public pages do not establish whether any provider can meet a five-minute RPO, 60-minute RTO, or 99.9% availability for this specific application. Prices and capacity are deliberately unscored until written proposals use the same workload and SLA.

DigitalOcean's [regional availability](https://docs.digitalocean.com/platform/regional-availability/) is the location evidence; a Vientiane CDN edge listing is not a Laos compute or storage region. Its [managed database documentation](https://docs.digitalocean.com/products/databases/) describes backups/PITR, but those capabilities remain in a selected foreign region. [Spaces backups](https://docs.digitalocean.com/support/how-do-i-back-up-spaces-buckets/) require a separate copy process. The [support plans](https://docs.digitalocean.com/platform/support-plans/) publish response tiers, but offshore support cannot replace the required Laos-controlled production management.

## Comparable proposal and recovery evidence register

No written proposal, priced SLA, contractual data-flow appendix or witnessed recovery result has been supplied for any candidate. The fields below remain **PENDING**, rather than treating public pages as signed evidence.

**Execution check, 6 November 2026:** The project source inventory did not identify a provider response to the common eTravel RFP or an operator-controlled, independently witnessed Laos recovery report. No recipient/date/deadline for an issued RFP, qualifying primary/secondary site pair, measured RPO/RTO, or sponsor acceptance can therefore be recorded. Sponsor/procurement must issue the identical request through approved channels, obtain written offers, and arrange a witnessed synthetic recovery with a qualifying operator. The local PostgreSQL restore drill in the activation pack is engineering evidence and does not satisfy this provider selection gate.

Public contact leads checked 6 November 2026 for procurement verification; none is a confirmed formal RFP channel or evidence that the request was issued:

| Candidate | Public lead | Procurement check |
|---|---|---|
| LANIC / authorized government operator | [APNIC organization record](https://wq.apnic.net/apnic-bin/whois.pl?form_type=advanced&searchtext=ORG-LNIC1-AP) lists `cooperation@lanic.gov.la` | Confirm the government procurement route and legal service operator; APNIC contact is not a bid-submission designation. |
| GDMS | [GDMS contact page](https://www.gdms.la/#contact) lists `sales@gdms.la` | Confirm legal contracting entity and formal proposal recipient. |
| Lao Telecom Cloud | [Lao Telecom contact site](https://ltc.laotel.com/Home/Index) lists `contactcenter101@laotel.com` | Ask for its enterprise cloud/procurement channel; the listed address is a general contact. |
| Unitel Cloud | [Unitel Cloud site](https://ucloudserver.unitel.com.la/) lists `tsc@unitel.com.la` | Ask for its authorized commercial proposal channel; the listed address is support. |
| LaoDC | [LaoDC site](https://laodc.com/) lists `support+inquiries@laodc.com` | Confirm whether it can bid for the complete workload or only a distinct Laos recovery facility. |

Use the same [hosting request and recovery protocol](eTravel-hosting-rfp-and-recovery-protocol.md) for each qualifying candidate. Its procurement outcome table is also unfilled; drafting a request does not create a provider proposal.

| Operator | Written proposal / date | Laos primary + secondary facility evidence | Support contract and incident hours | PostgreSQL/object backup and measured RPO/RTO | Procurement disposition |
|---|---|---|---|---|---|
| LANIC / authorized government operator | PENDING | PENDING | PENDING | PENDING | Government route enquiry |
| GDMS | PENDING | PENDING | PENDING | PENDING | Commercial RFP |
| Lao Telecom Cloud | PENDING | PENDING | PENDING | PENDING | Commercial RFP |
| Unitel Cloud | PENDING | PENDING | PENDING | PENDING | Commercial RFP |
| LaoDC | PENDING | PENDING | PENDING | PENDING | VM/second-site RFP if needed |
| DigitalOcean | No qualifying Laos production region published | Does not meet boundary | Published foreign-provider tiers only | Not eligible for this production boundary | Excluded from production procurement |

## Provider selection gate

Ask every shortlisted provider for the same written response and evidence:

1. **Location:** named Laos facilities for primary, standby, backups, logs, support tools and key management; any external processing, cross-border network path, subcontractor or remote administrator.
2. **Recovery:** PostgreSQL replication and point-in-time recovery, object versioning, protected backup retention, secondary Laos site, restore ownership, tested RPO/RTO and drill report. VM snapshots alone do not prove transactional recovery for paid-but-unissued policies.
3. **Operations:** 24/7 incident contact and response targets, named platform versus operator responsibilities, change windows, patching, database on-call, security incident notifications and escalation.
4. **Network/security:** private database and object endpoints, TLS, WAF capabilities, DDoS protection, secrets and encryption key custody, audit-log export, vulnerability handling and penetration-test terms.
5. **Commercial/exit:** full workload quote, storage growth and egress charges, support fees, service credits, data and object export format, termination assistance and deletion certificate.
6. **Acceptance demonstration:** deploy an isolated sample workload; fail the primary site and restore from the backup site; show actual RPO/RTO; prove authorized support access and audit trail; reconcile payment and policy identifiers after failover.

## Architecture review scorecard

Score is for the **proposed architecture**, not a deployed system (1 weak to 5 strong).

| Attribute | Score | Reason |
|---|---:|---|
| Modularity/maintainability | 4 | Domain modules and a single transactional write boundary fit the initial scope; ownership and code quality remain unproven. |
| Data integrity | 4 | PostgreSQL transactions, idempotency and outbox are specified; provider protocols and recovery behavior are untested. |
| Security/privacy | 3 | Scoped roles, encryption and data-minimizing verification are designed; hosting, support access and authority evidence are unresolved. |
| Availability/recovery | 2 | RPO/RTO and standby are targets only; no provider or distinct Laos recovery site is evidenced. |
| Operability | 3 | In-house operations are confirmed; named DB/security/on-call owners and 24/7 coverage are not. |
| Cost/exit | 3 | Portable interfaces and containers help; no comparable quotes or exit terms exist. |

## Review findings and sequence

| Priority | Finding and impact | Smallest useful next action |
|---|---|---|
| High, before procurement | No operator or recovery site is selected. A VM backup on the same site may be lost with the primary site and cannot demonstrate RPO/RTO. | Obtain the same evidence-backed RFP response and a recovery demonstration from each shortlisted operator. |
| High, before production | Management, logs, backup and support paths may leave Laos even when the VM is local. That breaks the requested service boundary. | Approve a complete data-flow and privileged-access map as a contract appendix. |
| Medium, before implementation | The team confirmed TypeScript/Node.js and in-house operations, but database, security, identity, and on-call coverage are unnamed. Outages may have no accountable responder. | Record named primary and substitute owners and their support hours in the operating agreement. |
| Medium, before production | The proposed 99.9% availability and five-minute/60-minute recovery targets have no priced provider commitment. | Use identical SLO/RPO/RTO, workload, and responsibility assumptions in all bids; contract only supported targets. |

**Operator path:** ask LANIC or its authorized government-cloud operator first whether the project is eligible for an in-country service proposal. GDMS remains the provisional commercial lead, conditional on written evidence and a recovery demonstration. Send the same technical/RPO/RTO request to Lao Telecom Cloud and Unitel Cloud; consider LaoDC for VM/colocation or a second Laos site. No production operator is selected because none has supplied a comparable proposal or demonstrated recovery. DigitalOcean's published regions do not qualify for this production boundary. Keep the TypeScript/NestJS proposal with the confirmed team and the VM/container deployment baseline until an operator proves a managed alternative.

## In-house operating ownership register

The user confirmed in-house operations and requested role placeholders on 6 November 2026. `UNASSIGNED` means no person, substitute or coverage commitment has been provided; it is not an appointment. The platform operations lead is accountable for filling the register and arranging coverage with the selected operator.

| Responsibility | Primary role to nominate | Named primary | Named substitute | Coverage hours/time zone | Escalation and evidence |
|---|---|---|---|---|---|
| PostgreSQL administration, replication, patching and incident diagnosis | Database operations lead | UNASSIGNED | UNASSIGNED | PENDING (Asia/Vientiane) | DBA runbook, access grant, operator handoff and on-call rota PENDING |
| Security monitoring, incident response and key custody | Security operations lead | UNASSIGNED | UNASSIGNED | PENDING (Asia/Vientiane) | Incident plan, key-custody record and escalation path PENDING |
| OIDC/Keycloak account lifecycle, MFA and federation | Identity operations lead | UNASSIGNED | UNASSIGNED | PENDING (Asia/Vientiane) | Identity runbook, privileged-access approval and recovery owner PENDING |
| Backup verification, restore drills and financial-state reconciliation | Recovery lead | UNASSIGNED | UNASSIGNED | PENDING (Asia/Vientiane) | Restore runbook, drill report and RPO/RTO acceptance PENDING |
| First-response alert triage, provider escalation and major-incident command | Platform on-call lead | UNASSIGNED | UNASSIGNED | PENDING (Asia/Vientiane) | Rota, response target, contact tree and substitute coverage PENDING |

At the service handoff, record which tasks belong to the in-house team and which to the hosting operator, including database failover authority, backup execution, security alert triage, and after-hours incident response. A shared team may fill several roles, but each role still needs a named primary, substitute and coverage schedule before production activation.
