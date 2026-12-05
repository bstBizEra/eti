-- Phase 3 step 5: SOS desk console (ADR-043). Ships dark behind `sos.desk`; the traveller's
-- live alert has its own flag `sos.live_alert`, also off. No staffed 24/7 desk exists: every
-- desk case is a synthetic drill (CHECK below) until the desk, its operating procedure and a
-- migration that lifts the check are accepted. Desk access: active `admin` or `staff`
-- members of an eTravel operations organisation (migration 027), in their own tenant only.
-- Location (coarse, two decimals) and notes (sealed by the API) never go to audit payloads.

-- True when the selected membership is an active operations admin or staff member.
CREATE FUNCTION actor_sos_desk() RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce(public.actor_operations_role() IN ('admin','staff'),false) $$;
REVOKE ALL ON FUNCTION actor_sos_desk() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_sos_desk() TO etravel_runtime;

-- Synthetic responder directory per operations tenant. No phone numbers: a real directory
-- needs an owner-approved source (ADR-043 PENDING). Written by migrations or the seed only.
CREATE TABLE sos_responders (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 160),
 kind text NOT NULL CHECK(kind IN ('hospital','police','tourist_police','insurer_assistance')),
 area text NOT NULL CHECK(area IN ('vientiane','luang_prabang','vang_vieng','pakse')),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 active boolean NOT NULL DEFAULT true,
 UNIQUE(id,tenant_id)
);
ALTER TABLE sos_responders ENABLE ROW LEVEL SECURITY;
CREATE POLICY sos_responders_desk ON sos_responders FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk());
GRANT SELECT ON sos_responders TO etravel_runtime;

-- One desk case. Facts are fixed at opening; only the status moves, along the transitions in
-- sos_case_guard(), and the database stamps the times.
CREATE TABLE sos_desk_cases (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 reference text NOT NULL UNIQUE CHECK(reference ~ '^(DRILL|SOS)-[0-9A-F]{8}$'),
 -- Live cases need `sos.live_alert`, a staffed desk and an accepted procedure (ADR-043).
 drill boolean NOT NULL CHECK(drill),
 traveller_user_id uuid REFERENCES users(id),
 case_id uuid REFERENCES cases(id),
 case_reference text CHECK(case_reference IS NULL OR length(case_reference) <= 40),
 category text NOT NULL CHECK(category IN ('medical','accident','security','lost','other')),
 priority text NOT NULL CHECK(priority IN ('critical','high','normal')),
 status text NOT NULL DEFAULT 'open'
  CHECK(status IN ('open','acknowledged','responder_assigned','escalated','resolved')),
 area text CHECK(area IN ('vientiane','luang_prabang','vang_vieng','pakse')),
 -- Last-known location, coarse (two decimals, about 1 km). Synthetic for drills.
 location_lat numeric(5,2) CHECK(location_lat BETWEEN -90 AND 90),
 location_lng numeric(5,2) CHECK(location_lng BETWEEN -180 AND 180),
 opened_by uuid NOT NULL REFERENCES users(id),
 opened_at timestamptz NOT NULL DEFAULT now(),
 acknowledged_at timestamptz,
 escalated_at timestamptz,
 resolved_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((location_lat IS NULL) = (location_lng IS NULL)),
 CHECK((case_id IS NULL) = (case_reference IS NULL)),
 UNIQUE(id,tenant_id)
);
CREATE INDEX sos_desk_cases_queue ON sos_desk_cases(tenant_id,status,opened_at);
CREATE INDEX sos_desk_cases_traveller ON sos_desk_cases(traveller_user_id)
 WHERE traveller_user_id IS NOT NULL;

CREATE FUNCTION sos_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.reference,NEW.drill,NEW.traveller_user_id,NEW.case_id,
     NEW.case_reference,NEW.category,NEW.priority,NEW.area,NEW.location_lat,NEW.location_lng,
     NEW.opened_by,NEW.opened_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.reference,OLD.drill,OLD.traveller_user_id,OLD.case_id,
     OLD.case_reference,OLD.category,OLD.priority,OLD.area,OLD.location_lat,OLD.location_lng,
     OLD.opened_by,OLD.opened_at) THEN
  RAISE EXCEPTION 'SOS case facts are immutable';
 END IF;
 IF OLD.status='resolved' THEN
  RAISE EXCEPTION 'A resolved SOS case is closed';
 END IF;
 IF NEW.status<>OLD.status AND (OLD.status,NEW.status) NOT IN (
   ('open','acknowledged'),
   ('acknowledged','responder_assigned'),('acknowledged','escalated'),('acknowledged','resolved'),
   ('responder_assigned','escalated'),('responder_assigned','resolved'),
   ('escalated','responder_assigned'),('escalated','resolved')) THEN
  RAISE EXCEPTION 'Invalid SOS status transition' USING ERRCODE='check_violation';
 END IF;
 IF NEW.status='responder_assigned' AND OLD.status<>'responder_assigned' AND NOT EXISTS(
   SELECT 1 FROM public.sos_assignments a WHERE a.sos_case_id=NEW.id) THEN
  RAISE EXCEPTION 'Assign a responder first' USING ERRCODE='check_violation';
 END IF;
 NEW.acknowledged_at := coalesce(OLD.acknowledged_at,
  CASE WHEN NEW.status='acknowledged' THEN now() END);
 NEW.escalated_at := coalesce(OLD.escalated_at, CASE WHEN NEW.status='escalated' THEN now() END);
 NEW.resolved_at := CASE WHEN NEW.status='resolved' THEN now() END;
 NEW.updated_at := now();
 RETURN NEW;
END $$;

-- Responder assignments: append-only; the latest one is the current responder.
CREATE TABLE sos_assignments (
 id uuid PRIMARY KEY,
 sos_case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 responder_id uuid NOT NULL,
 assigned_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(sos_case_id,tenant_id) REFERENCES sos_desk_cases(id,tenant_id),
 FOREIGN KEY(responder_id,tenant_id) REFERENCES sos_responders(id,tenant_id)
);
CREATE INDEX sos_assignments_case ON sos_assignments(sos_case_id,created_at);

CREATE TRIGGER sos_desk_cases_guard BEFORE UPDATE ON sos_desk_cases
 FOR EACH ROW EXECUTE FUNCTION sos_case_guard();
CREATE TRIGGER sos_desk_cases_no_delete BEFORE DELETE ON sos_desk_cases
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER sos_assignments_immutable BEFORE UPDATE OR DELETE ON sos_assignments
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Case log: append-only. Note text (desk notes, escalation reasons, resolution notes) is
-- sealed by the API with AES-256-GCM (desk tenant:log id as associated data).
CREATE TABLE sos_case_log (
 id uuid PRIMARY KEY,
 sos_case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL
  CHECK(kind IN ('opened','acknowledged','note','responder_assigned','escalated','resolved')),
 note_cipher text CHECK(note_cipher IS NULL OR length(note_cipher) BETWEEN 20 AND 4000),
 responder_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(sos_case_id,tenant_id) REFERENCES sos_desk_cases(id,tenant_id),
 FOREIGN KEY(responder_id,tenant_id) REFERENCES sos_responders(id,tenant_id),
 CHECK(kind NOT IN ('note','escalated') OR note_cipher IS NOT NULL),
 CHECK((kind='responder_assigned') = (responder_id IS NOT NULL))
);
CREATE INDEX sos_case_log_case ON sos_case_log(sos_case_id,created_at,id);
CREATE TRIGGER sos_case_log_immutable BEFORE UPDATE OR DELETE ON sos_case_log
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Desk staff read and move cases of their own operations tenant only. No INSERT grant on
-- cases: drills open through sos_open_drill(), which derives the traveller from the case.
ALTER TABLE sos_desk_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY sos_desk_cases_read ON sos_desk_cases FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk());
CREATE POLICY sos_desk_cases_move ON sos_desk_cases FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk())
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk());
GRANT SELECT ON sos_desk_cases TO etravel_runtime;
GRANT UPDATE(status) ON sos_desk_cases TO etravel_runtime;

ALTER TABLE sos_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY sos_assignments_read ON sos_assignments FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk());
CREATE POLICY sos_assignments_append ON sos_assignments FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk()
 AND assigned_by::text=current_setting('app.user_id',true));
GRANT SELECT, INSERT(id,sos_case_id,tenant_id,responder_id,assigned_by) ON sos_assignments
 TO etravel_runtime;

ALTER TABLE sos_case_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY sos_case_log_read ON sos_case_log FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk());
CREATE POLICY sos_case_log_append ON sos_case_log FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_sos_desk()
 AND actor_id::text=current_setting('app.user_id',true));
GRANT SELECT, INSERT(id,sos_case_id,tenant_id,actor_id,kind,note_cipher,responder_id)
 ON sos_case_log TO etravel_runtime;

-- Opens a synthetic drill for desk training. Desk staff only. An optional eTravel case
-- reference links the drill to that case and its owner, so the traveller can see the drill's
-- status; returns false when the reference matches no case.
CREATE FUNCTION sos_open_drill(p_id uuid, p_reference text, p_case_reference text,
 p_category text, p_priority text, p_area text, p_lat numeric, p_lng numeric)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 linked public.cases%ROWTYPE;
BEGIN
 IF NOT public.actor_sos_desk() THEN
  RAISE EXCEPTION 'Only SOS desk staff can open a drill';
 END IF;
 IF p_case_reference IS NOT NULL THEN
  SELECT * INTO linked FROM public.cases WHERE reference=p_case_reference;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 INSERT INTO public.sos_desk_cases(id,tenant_id,reference,drill,traveller_user_id,case_id,
  case_reference,category,priority,area,location_lat,location_lng,opened_by)
 VALUES(p_id,current_setting('app.tenant_id',true)::uuid,p_reference,true,linked.owner_id,
  linked.id,linked.reference,p_category,p_priority,p_area,round(p_lat,2),round(p_lng,2),
  current_setting('app.user_id',true)::uuid);
 RETURN true;
END $$;

-- A traveller's own SOS cases: status only. No location, notes, responder or desk staff.
CREATE FUNCTION sos_my_cases()
 RETURNS TABLE(reference text, drill boolean, status text, opened_at timestamptz,
  updated_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.reference,s.drill,s.status,s.opened_at,s.updated_at FROM public.sos_desk_cases s
 WHERE s.traveller_user_id::text=current_setting('app.user_id',true)
 ORDER BY s.opened_at DESC LIMIT 20 $$;

REVOKE ALL ON FUNCTION sos_open_drill(uuid,text,text,text,text,text,numeric,numeric),
 sos_my_cases() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sos_open_drill(uuid,text,text,text,text,text,numeric,numeric),
 sos_my_cases() TO etravel_runtime;

-- Desk transitions join the console audit trail as `sos.*` actions: the action and the SOS
-- reference only, never location, notes or reasons.
-- Every redefinition of this CHECK lists all console audit prefixes (rules: 033, sos: 037), so
-- the result is the same whichever of these migrations a database applies last.
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check
 CHECK(action ~ '^(member|role|pii|rules|sos)\.[a-z_]{2,40}$');

-- Both ship dark (ADR-021). Nothing in this migration turns the traveller's live alert on.
INSERT INTO feature_flags(key,description) VALUES
 ('sos.desk','SOS desk console for eTravel admin/staff, drills only (ADR-043). Hidden while off.'),
 ('sos.live_alert','Traveller live SOS alert to the desk (ADR-043). Off: needs a staffed 24/7 desk and procedure.');
