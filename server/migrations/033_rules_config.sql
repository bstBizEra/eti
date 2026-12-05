-- Phase 3 step 1: rules as configuration (ADR-039). Ships dark behind `rules.config`.
-- Versioned, approval-gated rule sets that later Phase 3 steps read: the refund table,
-- the claim types with their required documents, and guarantee-of-payment thresholds.
-- Every value is a SYNTHETIC PLACEHOLDER: no terms are signed with the Ministry of Finance
-- or any insurer, and the `synthetic` column cannot be false until an ADR changes that.
-- Bodies are validated by the zod contracts in shared/rules.ts before they reach here.
--
-- Lifecycle: draft -> submitted -> approved -> retired, or submitted -> rejected.
-- Only the author edits and submits a draft; a different operations admin or finance
-- member decides (four-eyes, CHECKs below and the trigger). Approving a version retires
-- the kind's previous approved version in the same transaction, so each operations tenant
-- holds at most one approved (active) version per kind (partial unique index).
CREATE TABLE rule_set_versions (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 kind text NOT NULL CHECK(kind IN ('refund_table','claim_types','gop_thresholds')),
 version integer NOT NULL CHECK(version BETWEEN 1 AND 100000),
 status text NOT NULL DEFAULT 'draft'
  CHECK(status IN ('draft','submitted','approved','rejected','retired')),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text) <= 20000),
 note text CHECK(note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
 -- Optimistic concurrency for draft edits: the API sends the revision it read.
 revision integer NOT NULL DEFAULT 1 CHECK(revision >= 1),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 submitted_by uuid REFERENCES users(id),
 submitted_at timestamptz,
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 decision_reason text CHECK(decision_reason IS NULL
  OR length(btrim(decision_reason)) BETWEEN 10 AND 500),
 retired_at timestamptz,
 UNIQUE(tenant_id,kind,version),
 CHECK((status='draft') = (submitted_by IS NULL)),
 CHECK((status IN ('draft','submitted')) = (decided_by IS NULL)),
 CHECK((status='retired') = (retired_at IS NOT NULL)),
 CHECK(status<>'rejected' OR decision_reason IS NOT NULL),
 -- Four-eyes: the decider is never the author or the submitter.
 CHECK(decided_by IS NULL OR (decided_by<>created_by AND decided_by<>submitted_by))
);
CREATE UNIQUE INDEX rule_set_versions_one_active ON rule_set_versions(tenant_id,kind)
 WHERE status='approved';
CREATE INDEX rule_set_versions_history ON rule_set_versions(tenant_id,kind,version DESC);

-- Transitions and who may make them. Approved, rejected and retired versions are frozen:
-- the one change left is approved -> retired, made by an approver. The database stamps
-- every time and checks the actor from the request settings, so a missed API check still
-- cannot edit an approved version or let an author approve their own draft.
CREATE FUNCTION rule_set_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 role text := public.actor_operations_role();
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.kind,NEW.version,NEW.synthetic,NEW.created_by,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.kind,OLD.version,OLD.synthetic,OLD.created_by,OLD.created_at) THEN
  RAISE EXCEPTION 'Rule version identity is immutable';
 END IF;
 IF OLD.status='draft' AND NEW.status='draft' THEN
  IF actor IS DISTINCT FROM OLD.created_by OR role NOT IN ('admin','staff') THEN
   RAISE EXCEPTION 'Only the author edits a draft rule version';
  END IF;
  IF NEW.decision_reason IS NOT NULL THEN
   RAISE EXCEPTION 'A draft rule version carries no decision';
  END IF;
  NEW.revision := OLD.revision + 1;
  NEW.updated_at := now();
  RETURN NEW;
 END IF;
 IF (NEW.body,NEW.note) IS DISTINCT FROM (OLD.body,OLD.note) THEN
  RAISE EXCEPTION 'Only a draft rule version can change';
 END IF;
 IF OLD.status='draft' AND NEW.status='submitted' THEN
  IF actor IS DISTINCT FROM OLD.created_by OR NEW.submitted_by IS DISTINCT FROM actor
     OR role NOT IN ('admin','staff') THEN
   RAISE EXCEPTION 'Only the author submits a draft rule version';
  END IF;
  NEW.submitted_at := now();
 ELSIF OLD.status='submitted' AND NEW.status IN ('approved','rejected') THEN
  IF NEW.decided_by IS DISTINCT FROM actor OR role NOT IN ('admin','finance')
     OR actor=OLD.created_by OR actor=OLD.submitted_by THEN
   RAISE EXCEPTION 'A second admin or finance member decides a rule version';
  END IF;
  NEW.decided_at := now();
 ELSIF OLD.status='approved' AND NEW.status='retired' THEN
  IF role NOT IN ('admin','finance') THEN
   RAISE EXCEPTION 'Only an approver retires a rule version';
  END IF;
  NEW.retired_at := now();
 ELSE
  RAISE EXCEPTION 'Rule version status % cannot become %', OLD.status, NEW.status;
 END IF;
 IF (NEW.submitted_by IS DISTINCT FROM OLD.submitted_by AND OLD.status<>'draft')
    OR (NEW.decided_by IS DISTINCT FROM OLD.decided_by AND OLD.status<>'submitted')
    OR (NEW.decision_reason IS DISTINCT FROM OLD.decision_reason AND OLD.status<>'submitted') THEN
  RAISE EXCEPTION 'Rule version decisions are immutable';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER rule_set_versions_guard BEFORE UPDATE ON rule_set_versions
 FOR EACH ROW EXECUTE FUNCTION rule_set_version_guard();
CREATE TRIGGER rule_set_versions_no_delete BEFORE DELETE ON rule_set_versions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Operations admin, staff and finance of the selected operations tenant read its versions;
-- admin and staff write drafts as themselves; the trigger decides every later change.
ALTER TABLE rule_set_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY rule_set_versions_read ON rule_set_versions FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role() IS NOT NULL);
CREATE POLICY rule_set_versions_insert ON rule_set_versions FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND created_by::text=current_setting('app.user_id',true)
 AND actor_operations_role() IN ('admin','staff') AND status='draft');
CREATE POLICY rule_set_versions_update ON rule_set_versions FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role() IS NOT NULL)
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON rule_set_versions TO etravel_runtime;
GRANT INSERT(id,tenant_id,kind,version,body,note,created_by) ON rule_set_versions
 TO etravel_runtime;
GRANT UPDATE(body,note,status,submitted_by,decided_by,decision_reason) ON rule_set_versions
 TO etravel_runtime;

-- The operations tenant whose approved versions other roles read. One row at most; set
-- by the operations identity (local seed only for now). Which organisation publishes in
-- production is an owner decision (ADR-039, PENDING).
CREATE TABLE rules_publisher (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 tenant_id uuid NOT NULL REFERENCES organisations(id)
);
ALTER TABLE rules_publisher ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON rules_publisher TO etravel_runtime;
CREATE POLICY rules_publisher_read ON rules_publisher FOR SELECT USING(true);

-- Rule kinds each role may read: only what its later Phase 3 screens need. Mirrors
-- `ruleReaders` in shared/rules.ts (tests compare the two).
CREATE FUNCTION rule_kinds_for_role(p_role text) RETURNS text[]
 LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE
  WHEN p_role IN ('admin','staff','finance','insurer')
   THEN ARRAY['refund_table','claim_types','gop_thresholds']
  WHEN p_role='customer' THEN ARRAY['refund_table','claim_types']
  WHEN p_role IN ('preparer','submitter') THEN ARRAY['refund_table']
  WHEN p_role='hospital' THEN ARRAY['claim_types','gop_thresholds']
  ELSE ARRAY[]::text[] END $$;

-- The approved version per kind for the actor's role. Operations actors read their own
-- tenant; every other role reads the publisher's. Bodies only, never author identities.
CREATE FUNCTION rules_active_for_actor()
 RETURNS TABLE(kind text, id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH actor AS (
  SELECT m.role,m.tenant_id FROM public.memberships m
  WHERE m.user_id::text=current_setting('app.user_id',true)
   AND m.tenant_id::text=current_setting('app.tenant_id',true) AND m.active),
 source AS (
  SELECT CASE WHEN public.actor_operations_role() IS NOT NULL THEN (SELECT tenant_id FROM actor)
   ELSE (SELECT p.tenant_id FROM public.rules_publisher p) END AS tenant_id)
 SELECT v.kind,v.id,v.version,v.body,v.decided_at
 FROM public.rule_set_versions v, source s, actor a
 WHERE v.tenant_id=s.tenant_id AND v.status='approved'
  AND v.kind=ANY(public.rule_kinds_for_role(a.role))
 ORDER BY v.kind $$;
REVOKE ALL ON FUNCTION rules_active_for_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rules_active_for_actor() TO etravel_runtime;

-- Console audit: rule transitions join role changes and reveals in admin_audit_events.
-- Every redefinition of this CHECK lists all console audit prefixes (rules: 033, sos: 037), so
-- the result is the same whichever of these migrations a database applies last.
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check
 CHECK(action ~ '^(member|role|pii|rules|sos)\.[a-z_]{2,40}$');
ALTER TABLE admin_audit_events ADD COLUMN rule_version_id uuid REFERENCES rule_set_versions(id);
GRANT INSERT(rule_version_id) ON admin_audit_events TO etravel_runtime;

-- Ships dark (ADR-021).
INSERT INTO feature_flags(key,description) VALUES
 ('rules.config','Versioned rule sets with four-eyes approval (ADR-039, Phase 3). Synthetic placeholder values.');
