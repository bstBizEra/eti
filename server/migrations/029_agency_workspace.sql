-- Phase 2 step 3: agency workspace (ADR-035). A dashboard of the agency's own cases, roster
-- copies, the agency side of endorsements and a synthetic commission estimate. Applying an
-- insurer-accepted endorsement makes a NEW immutable insurance snapshot of the case: a new
-- insured-set hash and roster version, with no quote, payment, bind or ministry approval
-- carried from the earlier version. Everything is SYNTHETIC. Ships dark behind
-- `agency.workspace` (ADR-021).
INSERT INTO feature_flags(key,description) VALUES
 ('agency.workspace','Agency home with case stages, roster copies, endorsement requests and apply, and a synthetic commission estimate (ADR-035). Off: the current travel desk.');

-- True when the actor holds an active submitter membership in the selected tenant `tenant`.
-- Memberships RLS (migration 001) shows the actor only their own rows.
CREATE FUNCTION actor_is_submitter_of(tenant uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT tenant::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM memberships m
   WHERE m.user_id::text=current_setting('app.user_id',true)
    AND m.tenant_id=tenant AND m.active AND m.role='submitter') $$;
GRANT EXECUTE ON FUNCTION actor_is_submitter_of(uuid) TO etravel_runtime;

-- One applied endorsement: the accepted insured-set version `endorsement_id` became the case's
-- insurance snapshot `to_snapshot` (case version `to_case_version`), replacing `from_snapshot`.
-- An endorsement is applied at most once; a request key is used once per tenant.
CREATE TABLE agency_endorsement_applications (
 id uuid PRIMARY KEY,
 endorsement_id uuid NOT NULL UNIQUE REFERENCES insurer_endorsements(id),
 task_id uuid NOT NULL REFERENCES insurer_tasks(id),
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 from_snapshot uuid NOT NULL,
 to_snapshot uuid NOT NULL UNIQUE,
 from_case_version integer NOT NULL CHECK(from_case_version > 0),
 to_case_version integer NOT NULL CHECK(to_case_version = from_case_version + 1),
 insured_hash text NOT NULL CHECK(length(insured_hash) BETWEEN 1 AND 128),
 idempotency_key uuid NOT NULL,
 request_hash text NOT NULL,
 applied_by uuid NOT NULL REFERENCES users(id),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(from_snapshot <> to_snapshot),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(from_snapshot,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(to_snapshot,tenant_id) REFERENCES snapshots(id,tenant_id),
 UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX agency_endorsement_applications_case ON agency_endorsement_applications(case_id,created_at);
CREATE TRIGGER agency_endorsement_applications_immutable
 BEFORE UPDATE OR DELETE ON agency_endorsement_applications
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
-- Read: whoever can see the case (agency preparers and submitters of its tenant, or its owner;
-- migration 002). Insert: only an active submitter of the case tenant, as themselves, for an
-- endorsement of that case whose insurer decision on that exact version and hash is a final
-- ACCEPTED_DEMO and which is still the task's latest version, onto a snapshot of the case
-- holding the endorsement's insured-set hash.
ALTER TABLE agency_endorsement_applications ENABLE ROW LEVEL SECURITY;
CREATE POLICY agency_endorsement_applications_read ON agency_endorsement_applications
 FOR SELECT USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=agency_endorsement_applications.case_id));
CREATE POLICY agency_endorsement_applications_insert ON agency_endorsement_applications
 FOR INSERT WITH CHECK(
 applied_by::text=current_setting('app.user_id',true)
 AND actor_is_submitter_of(tenant_id)
 AND EXISTS(SELECT 1 FROM cases c WHERE c.id=agency_endorsement_applications.case_id)
 AND EXISTS(SELECT 1 FROM insurer_endorsements e
  JOIN insurer_decisions d ON d.task_id=e.task_id AND d.set_version=e.set_version
   AND d.endorsement_id=e.id AND d.outcome='ACCEPTED_DEMO' AND d.insured_hash=e.insured_hash
  WHERE e.id=agency_endorsement_applications.endorsement_id
   AND e.task_id=agency_endorsement_applications.task_id
   AND e.case_id=agency_endorsement_applications.case_id
   AND e.insured_hash=agency_endorsement_applications.insured_hash
   AND e.set_version=insurer_task_latest_version(e.task_id))
 AND EXISTS(SELECT 1 FROM snapshots s WHERE s.id=agency_endorsement_applications.to_snapshot
  AND s.case_id=agency_endorsement_applications.case_id AND s.purpose='insurance'
  AND s.insured_hash=agency_endorsement_applications.insured_hash));
GRANT SELECT,INSERT ON agency_endorsement_applications TO etravel_runtime;
