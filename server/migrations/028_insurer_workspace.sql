-- Phase 2 step 2: insurer workspace (ADR-034). A work queue for the insurer role on the
-- synthetic case record: demonstration bind and endorsement decisions per insured-set
-- version, and the insurer's own hospital network marks. Everything here is SYNTHETIC: a
-- decision never binds cover, never issues an ePolicy and never changes bind_attempts or
-- the ADR-011 issuance guard. Ships dark behind `insurer.workspace` (ADR-021).
INSERT INTO feature_flags(key,description) VALUES
 ('insurer.workspace','Insurer work queue with SLA timers, synthetic bind/endorse decisions and a demo hospital network (ADR-034). Off: the read-only pre-review list.');

-- True when the actor's selected tenant is `tenant` and the actor holds an active insurer
-- membership there. Memberships RLS (migration 001) shows the actor only their own rows.
CREATE FUNCTION actor_is_insurer_of(tenant uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT tenant::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM memberships m
   WHERE m.user_id::text=current_setting('app.user_id',true)
    AND m.tenant_id=tenant AND m.active AND m.role='insurer') $$;
GRANT EXECUTE ON FUNCTION actor_is_insurer_of(uuid) TO etravel_runtime;

-- The insurer decides on an insured set it cannot read (snapshots and quotes belong to the
-- agency tenant), so each task carries the insured-set hash of the quote it was paid for.
-- Existing tasks are backfilled once; the table stays append-only afterwards.
ALTER TABLE insurer_tasks ADD COLUMN insured_hash text;
ALTER TABLE insurer_tasks DISABLE TRIGGER insurer_tasks_immutable;
UPDATE insurer_tasks t SET insured_hash=q.insured_hash FROM quotes q WHERE q.id=t.quote_id;
ALTER TABLE insurer_tasks ENABLE TRIGGER insurer_tasks_immutable;
ALTER TABLE insurer_tasks ALTER COLUMN insured_hash SET NOT NULL;

-- An endorsement request: a proposed change (for example a roster change) to a paid group
-- case whose bind the insurer accepted in the demonstration. It is a new insured-set
-- version of the task (version 1 is the paid bind; requests count up from 2) and needs its
-- own insurer decision. The case itself is unchanged: applying an accepted change belongs
-- to the future amendment/reconciliation workflow (PAYMENT_LOCK). The proposed roster is
-- encrypted like a snapshot; the insurer sees only counts and the hash.
CREATE TABLE insurer_endorsements (
 id uuid PRIMARY KEY,
 task_id uuid NOT NULL REFERENCES insurer_tasks(id),
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 set_version integer NOT NULL CHECK(set_version >= 2),
 insured_hash text NOT NULL CHECK(length(insured_hash) BETWEEN 1 AND 128),
 traveller_count integer NOT NULL CHECK(traveller_count > 0),
 previous_count integer NOT NULL CHECK(previous_count > 0),
 payload text NOT NULL,
 idempotency_key uuid NOT NULL,
 request_hash text NOT NULL,
 requested_by uuid NOT NULL REFERENCES users(id),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(task_id,set_version),
 UNIQUE(id,task_id,set_version),
 UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX insurer_endorsements_inbox ON insurer_endorsements(insurer_tenant_id,created_at DESC);
CREATE TRIGGER insurer_endorsements_immutable BEFORE UPDATE OR DELETE ON insurer_endorsements
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
-- The agency that owns the case (case RLS, migration 002) and the assigned insurer read it;
-- only the agency writes it, for a task of its own case and that task's insurer.
ALTER TABLE insurer_endorsements ENABLE ROW LEVEL SECURITY;
CREATE POLICY insurer_endorsements_read ON insurer_endorsements FOR SELECT USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=insurer_endorsements.case_id)
 OR actor_is_insurer_of(insurer_tenant_id));
CREATE POLICY insurer_endorsements_insert ON insurer_endorsements FOR INSERT WITH CHECK(
 requested_by::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM cases c WHERE c.id=insurer_endorsements.case_id)
 AND EXISTS(SELECT 1 FROM insurer_tasks t WHERE t.id=insurer_endorsements.task_id
  AND t.case_id=insurer_endorsements.case_id
  AND t.insurer_tenant_id=insurer_endorsements.insurer_tenant_id));
GRANT SELECT,INSERT ON insurer_endorsements TO etravel_runtime;

-- The latest insured-set version of a task: 1 (the paid bind) or its newest endorsement.
-- SECURITY INVOKER, so RLS on endorsements still applies to the caller.
CREATE FUNCTION insurer_task_latest_version(task uuid) RETURNS integer
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT greatest(1, coalesce(max(e.set_version), 1)) FROM insurer_endorsements e
  WHERE e.task_id=task $$;
GRANT EXECUTE ON FUNCTION insurer_task_latest_version(uuid) TO etravel_runtime;

-- One synthetic insurer decision on one insured-set version. ACCEPTED_DEMO and
-- DECLINED_DEMO are final, at most one per version; REFERRED_DEMO (needs information) may
-- come first. Decline and refer carry a reason. A decision names the exact version and hash
-- it was made on and is never carried to another version.
CREATE TABLE insurer_decisions (
 id uuid PRIMARY KEY,
 task_id uuid NOT NULL REFERENCES insurer_tasks(id),
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 set_version integer NOT NULL CHECK(set_version >= 1),
 endorsement_id uuid,
 kind text NOT NULL CHECK(kind IN ('bind','endorse')),
 outcome text NOT NULL CHECK(outcome IN ('ACCEPTED_DEMO','DECLINED_DEMO','REFERRED_DEMO')),
 reason text NOT NULL DEFAULT '' CHECK(length(reason) <= 500),
 insured_hash text NOT NULL,
 idempotency_key uuid NOT NULL,
 request_hash text NOT NULL,
 decided_by uuid NOT NULL REFERENCES users(id),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((set_version = 1) = (endorsement_id IS NULL)),
 CHECK((kind = 'bind') = (set_version = 1)),
 CHECK(outcome = 'ACCEPTED_DEMO' OR length(btrim(reason)) >= 5),
 FOREIGN KEY(endorsement_id,task_id,set_version)
  REFERENCES insurer_endorsements(id,task_id,set_version),
 UNIQUE(insurer_tenant_id,idempotency_key)
);
CREATE UNIQUE INDEX insurer_decisions_final ON insurer_decisions(task_id,set_version)
 WHERE outcome <> 'REFERRED_DEMO';
CREATE INDEX insurer_decisions_task ON insurer_decisions(task_id,set_version,created_at);
CREATE TRIGGER insurer_decisions_immutable BEFORE UPDATE OR DELETE ON insurer_decisions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
-- The deciding insurer reads its own decisions; the agency reads those on its own cases.
-- Only an active insurer member of the task's insurer tenant inserts, for itself, on the
-- task's latest version and with that version's exact insured-set hash.
ALTER TABLE insurer_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY insurer_decisions_read ON insurer_decisions FOR SELECT USING(
 actor_is_insurer_of(insurer_tenant_id)
 OR EXISTS(SELECT 1 FROM insurer_tasks t JOIN cases c ON c.id=t.case_id
  WHERE t.id=insurer_decisions.task_id));
CREATE POLICY insurer_decisions_insert ON insurer_decisions FOR INSERT WITH CHECK(
 actor_is_insurer_of(insurer_tenant_id)
 AND decided_by::text=current_setting('app.user_id',true)
 AND set_version=insurer_task_latest_version(task_id)
 AND (
  (set_version=1 AND EXISTS(SELECT 1 FROM insurer_tasks t WHERE t.id=insurer_decisions.task_id
    AND t.insurer_tenant_id=insurer_decisions.insurer_tenant_id
    AND t.insured_hash=insurer_decisions.insured_hash))
  OR EXISTS(SELECT 1 FROM insurer_endorsements e WHERE e.id=insurer_decisions.endorsement_id
    AND e.insurer_tenant_id=insurer_decisions.insurer_tenant_id
    AND e.insured_hash=insurer_decisions.insured_hash)));
GRANT SELECT,INSERT ON insurer_decisions TO etravel_runtime;

-- Hospital network manager: which hospital directory rows (migration 021) an insurer marks
-- as in its demonstration network. A mark is not a contract, a direct-billing agreement or
-- verified cover. `insurer_id` is the placeholder brand (A–E, ADR-013) the API derives from
-- the insurer tenant; the client never chooses it.
CREATE TABLE insurer_network_facilities (
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 insurer_id text NOT NULL CHECK(insurer_id ~ '^[a-z0-9-]{1,40}$'),
 facility_id uuid NOT NULL REFERENCES facilities(id),
 added_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(insurer_tenant_id,facility_id)
);
CREATE INDEX insurer_network_by_brand ON insurer_network_facilities(insurer_id,facility_id);
-- The insurer reads and changes its own marks. Anyone else reads only the marks of an
-- insurer chosen on a successfully paid (synthetic) quote of a case they can see, so a
-- traveller sees their trip insurer's marks and nobody else's (quote and payment RLS).
ALTER TABLE insurer_network_facilities ENABLE ROW LEVEL SECURITY;
CREATE POLICY insurer_network_read ON insurer_network_facilities FOR SELECT USING(
 actor_is_insurer_of(insurer_tenant_id)
 OR EXISTS(SELECT 1 FROM quotes q JOIN payments p ON p.quote_id=q.id
  WHERE q.insurer_id=insurer_network_facilities.insurer_id
   AND p.status='SIMULATED_SUCCEEDED'));
CREATE POLICY insurer_network_insert ON insurer_network_facilities FOR INSERT WITH CHECK(
 actor_is_insurer_of(insurer_tenant_id)
 AND added_by::text=current_setting('app.user_id',true));
CREATE POLICY insurer_network_delete ON insurer_network_facilities FOR DELETE USING(
 actor_is_insurer_of(insurer_tenant_id));
GRANT SELECT,INSERT,DELETE ON insurer_network_facilities TO etravel_runtime;
