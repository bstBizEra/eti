-- Phase 3 step 4: hospital guarantee of payment (GOP), ADR-042. Synthetic demonstration only.
--
-- A hospital asks the insurer of an admitted traveller (found by the hospital portal's QR
-- lookup, migration 032) to guarantee a treatment budget. Three separate state machines on
-- one row: the hospital's request, the insurer's decision and the post-discharge invoice.
-- NOTHING here moves money, promises payment or binds cover: an "approved" GOP is a
-- demonstration record, never a real guarantee (no hospital billing agreement or insurer
-- GOP authority exists, ADR-042 PENDING). Ships dark behind `gop` (ADR-021).
INSERT INTO feature_flags(key,description) VALUES
 ('gop','Hospital guarantee of payment requests, insurer decisions and invoices (ADR-042, Phase 3). Synthetic: not a real guarantee or payment.');

-- 1. Which insurer tenant answers GOP requests for a placeholder insurer brand (ADR-013).
--    Written by the migration/operations identity only (the dev seed maps demo-a..demo-e);
--    no production route exists until an insurer's GOP authority is evidenced. The runtime
--    role cannot read it: gop_route() below is the only reader.
CREATE TABLE gop_insurer_routes (
 insurer_id text PRIMARY KEY CHECK(insurer_id ~ '^[a-z0-9-]{1,40}$'),
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id)
);
ALTER TABLE gop_insurer_routes ENABLE ROW LEVEL SECURITY;

-- True when the actor acts, in the selected hospital tenant, for this facility.
CREATE FUNCTION actor_gop_hospital(p_tenant uuid, p_facility uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT p_tenant::text=current_setting('app.tenant_id',true)
  AND p_facility IN (SELECT actor_facility_ids()) $$;
GRANT EXECUTE ON FUNCTION actor_gop_hospital(uuid,uuid) TO etravel_runtime;

-- The insurer tenant for the case a lookup found: the brand of the case's paid quote (latest
-- simulated success), mapped through gop_insurer_routes. Only for the actor's own FOUND
-- lookup in the selected tenant within the last 30 minutes (as visit notices). NULL when no
-- route exists. Crosses into the case tenant for this one value only.
CREATE FUNCTION gop_route(p_check uuid) RETURNS uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT r.insurer_tenant_id
 FROM public.hospital_cover_checks k
 JOIN public.quotes q ON q.case_id=k.case_id AND q.tenant_id=k.case_tenant_id
 JOIN public.payments p ON p.quote_id=q.id AND p.tenant_id=q.tenant_id
  AND p.status='SIMULATED_SUCCEEDED'
 JOIN public.gop_insurer_routes r ON r.insurer_id=q.insurer_id
 WHERE k.id=p_check AND k.outcome='FOUND'
  AND k.actor_id::text=current_setting('app.user_id',true)
  AND k.tenant_id::text=current_setting('app.tenant_id',true)
  AND k.created_at > now()-interval '30 minutes'
  AND EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=k.actor_id
   AND m.tenant_id=k.tenant_id AND m.active AND m.role='hospital')
 ORDER BY q.accepted_at DESC NULLS LAST, p.id
 LIMIT 1 $$;
REVOKE ALL ON FUNCTION gop_route(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gop_route(uuid) TO etravel_runtime;

-- 2. The request. Facts are fixed when the hospital creates it; the three status columns move
--    only along the transitions in gop_request_guard(), which also stamps every time.
CREATE TABLE gop_requests (
 id uuid PRIMARY KEY,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^GOP-[0-9A-F]{8}$'),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 facility_id uuid NOT NULL REFERENCES facilities(id),
 created_by uuid NOT NULL REFERENCES users(id),
 check_id uuid NOT NULL REFERENCES hospital_cover_checks(id),
 case_id uuid NOT NULL,
 case_tenant_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 admission_date date NOT NULL,
 urgency text NOT NULL CHECK(urgency IN ('emergency','planned')),
 -- Coarse synthetic category only: never a free-text diagnosis.
 diagnosis_category text NOT NULL CHECK(diagnosis_category IN
  ('accident_injury','acute_illness','infection','surgical_procedure','observation','other')),
 estimated_cost_minor bigint NOT NULL CHECK(estimated_cost_minor BETWEEN 100 AND 100000000),
 currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 request_status text NOT NULL DEFAULT 'draft' CHECK(request_status IN
  ('draft','submitted','info_requested','resubmitted','closed','withdrawn')),
 decision_status text NOT NULL DEFAULT 'pending' CHECK(decision_status IN
  ('pending','approved','partially_approved','declined')),
 invoice_status text NOT NULL DEFAULT 'none' CHECK(invoice_status IN
  ('none','invoice_uploaded','reconciled_synthetic')),
 -- The gop_thresholds rule applied at first submission (ADR-039): the approved version, or
 -- the labelled synthetic default when none is approved.
 rule_source text CHECK(rule_source IN ('approved','synthetic_default')),
 rule_version_id uuid REFERENCES rule_set_versions(id),
 rule_version integer CHECK(rule_version >= 1),
 sla_hours integer CHECK(sla_hours BETWEEN 1 AND 168),
 review_tier text CHECK(review_tier IN ('standard','review','senior')),
 submitted_at timestamptz,
 last_submitted_at timestamptz,
 decision_due_at timestamptz,
 approved_limit_minor bigint CHECK(approved_limit_minor BETWEEN 1 AND 100000000),
 decision_reason text CHECK(length(decision_reason) <= 300),
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 discharge_date date,
 invoice_amount_minor bigint CHECK(invoice_amount_minor BETWEEN 1 AND 100000000),
 invoice_uploaded_at timestamptz,
 reconciled_amount_minor bigint,
 reconciled_at timestamptz,
 closed_at timestamptz,
 idempotency_key uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,case_tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(tenant_id,created_by,idempotency_key),
 CHECK((submitted_at IS NULL) = (rule_source IS NULL)),
 CHECK((rule_source IS NULL) = (sla_hours IS NULL)),
 CHECK((rule_source IS NULL) = (review_tier IS NULL)),
 CHECK((rule_source = 'approved') = (rule_version_id IS NOT NULL)),
 CHECK((rule_version_id IS NULL) = (rule_version IS NULL)),
 CHECK(request_status IN ('draft','withdrawn') OR submitted_at IS NOT NULL),
 CHECK((decision_status = 'pending') = (decided_at IS NULL)),
 CHECK((decision_status = 'pending') = (decided_by IS NULL)),
 CHECK((decision_status IN ('approved','partially_approved')) = (approved_limit_minor IS NOT NULL)),
 CHECK(decision_status <> 'approved' OR approved_limit_minor >= estimated_cost_minor),
 CHECK(decision_status <> 'partially_approved' OR approved_limit_minor < estimated_cost_minor),
 CHECK(decision_status NOT IN ('partially_approved','declined')
  OR length(btrim(coalesce(decision_reason,''))) >= 5),
 CHECK(invoice_status = 'none' OR decision_status IN ('approved','partially_approved')),
 CHECK((invoice_status = 'none') = (invoice_amount_minor IS NULL)),
 CHECK((invoice_status = 'none') = (discharge_date IS NULL)),
 CHECK(discharge_date IS NULL OR discharge_date >= admission_date),
 CHECK((invoice_status = 'reconciled_synthetic') = (reconciled_amount_minor IS NOT NULL))
);
CREATE INDEX gop_requests_hospital ON gop_requests(tenant_id,facility_id,created_at DESC);
CREATE INDEX gop_requests_insurer ON gop_requests(insurer_tenant_id,decision_due_at)
 WHERE submitted_at IS NOT NULL;
CREATE INDEX gop_requests_case ON gop_requests(case_id);

-- 3. Documents: an own clean-or-pending upload (ADR-023, purpose supporting_document) or the
--    hospital's own short document reference. Upload metadata is copied by the trigger, never
--    supplied by the client. The insurer sees metadata only (uploads stay in the hospital
--    tenant; insurer document access is ADR-042 PENDING). Append-only.
CREATE TABLE gop_documents (
 id uuid PRIMARY KEY,
 gop_id uuid NOT NULL REFERENCES gop_requests(id),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 kind text NOT NULL CHECK(kind IN
  ('admission_note','cost_estimate','medical_report','invoice','other')),
 upload_id uuid REFERENCES uploads(id),
 reference_label text CHECK(length(btrim(reference_label)) BETWEEN 2 AND 60),
 media_type text,
 byte_size integer,
 sha256 text CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 added_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(upload_id IS NOT NULL OR reference_label IS NOT NULL),
 CHECK((upload_id IS NULL) = (sha256 IS NULL))
);
CREATE INDEX gop_documents_gop ON gop_documents(gop_id,created_at);
CREATE TRIGGER gop_documents_immutable BEFORE UPDATE OR DELETE ON gop_documents
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

CREATE FUNCTION gop_document_fill() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 u record;
BEGIN
 NEW.media_type := NULL; NEW.byte_size := NULL; NEW.sha256 := NULL;
 IF NEW.upload_id IS NOT NULL THEN
  -- uploads RLS (migration 017) limits this to the actor's own tenant.
  SELECT media_type,byte_size,sha256 INTO u FROM uploads
   WHERE id=NEW.upload_id AND uploaded_by=NEW.added_by AND tenant_id=NEW.tenant_id
    AND deleted_at IS NULL AND purpose='supporting_document';
  IF NOT FOUND THEN RAISE EXCEPTION 'GOP_UPLOAD'; END IF;
  NEW.media_type := u.media_type; NEW.byte_size := u.byte_size; NEW.sha256 := u.sha256;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gop_documents_fill BEFORE INSERT ON gop_documents
 FOR EACH ROW EXECUTE FUNCTION gop_document_fill();

-- 4. Event log: status changes are written by the guard (below, as the table owner), so the
--    trail cannot be skipped; the runtime role adds only `message` rows (info request, reply,
--    withdrawal reason) whose text the API seals with AES-256-GCM (gop id:event id). Append-only.
CREATE TABLE gop_events (
 id uuid PRIMARY KEY,
 gop_id uuid NOT NULL REFERENCES gop_requests(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 side text NOT NULL CHECK(side IN ('hospital','insurer')),
 kind text NOT NULL CHECK(kind IN ('created','submitted','info_requested','resubmitted',
  'approved','partially_approved','declined','withdrawn','invoice_uploaded','reconciled',
  'closed','message')),
 note_cipher text CHECK(note_cipher IS NULL OR length(note_cipher) BETWEEN 20 AND 4000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(kind <> 'message' OR note_cipher IS NOT NULL)
);
CREATE INDEX gop_events_gop ON gop_events(gop_id,created_at,id);
CREATE TRIGGER gop_events_immutable BEFORE UPDATE OR DELETE ON gop_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Which side the actor is on for a request; NULL when neither.
CREATE FUNCTION gop_actor_side(p_tenant uuid, p_facility uuid, p_insurer uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT CASE WHEN actor_gop_hospital(p_tenant,p_facility) THEN 'hospital'
  WHEN actor_is_insurer_of(p_insurer) THEN 'insurer' END $$;
GRANT EXECUTE ON FUNCTION gop_actor_side(uuid,uuid,uuid) TO etravel_runtime;

-- 5. Transitions. Hospital: draft→submitted, info_requested→resubmitted, any open state→
--    withdrawn while undecided, decided→closed (not while an invoice awaits reconciliation),
--    invoice none→invoice_uploaded after an approval. Insurer: submitted|resubmitted→
--    info_requested while undecided, pending→approved|partially_approved|declined while
--    submitted|resubmitted, invoice_uploaded→reconciled_synthetic (closes the request).
--    Withdrawn and closed are terminal. The SLA rule is checked against rules_active_for_actor().
CREATE FUNCTION gop_request_guard() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
DECLARE
 side text := gop_actor_side(OLD.tenant_id,OLD.facility_id,OLD.insurer_tenant_id);
 rule record;
 want_hours integer;
 want_tier text;
 req_move boolean := NEW.request_status IS DISTINCT FROM OLD.request_status;
 dec_move boolean := NEW.decision_status IS DISTINCT FROM OLD.decision_status;
 inv_move boolean := NEW.invoice_status IS DISTINCT FROM OLD.invoice_status;
BEGIN
 IF (NEW.id,NEW.reference,NEW.tenant_id,NEW.facility_id,NEW.created_by,NEW.check_id,NEW.case_id,
     NEW.case_tenant_id,NEW.membership_id,NEW.insurer_tenant_id,NEW.admission_date,NEW.urgency,
     NEW.diagnosis_category,NEW.estimated_cost_minor,NEW.currency,NEW.idempotency_key,
     NEW.request_hash,NEW.synthetic,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.reference,OLD.tenant_id,OLD.facility_id,OLD.created_by,OLD.check_id,OLD.case_id,
     OLD.case_tenant_id,OLD.membership_id,OLD.insurer_tenant_id,OLD.admission_date,OLD.urgency,
     OLD.diagnosis_category,OLD.estimated_cost_minor,OLD.currency,OLD.idempotency_key,
     OLD.request_hash,OLD.synthetic,OLD.created_at) THEN
  RAISE EXCEPTION 'GOP_FACTS_IMMUTABLE';
 END IF;
 IF side IS NULL THEN RAISE EXCEPTION 'GOP_ACTOR'; END IF;
 IF OLD.request_status IN ('withdrawn','closed') THEN RAISE EXCEPTION 'GOP_CLOSED'; END IF;
 IF NOT (req_move OR dec_move OR inv_move) THEN RAISE EXCEPTION 'GOP_NO_CHANGE'; END IF;
 -- Rule columns move only with the first submission; decision columns only with a decision;
 -- invoice columns only with the invoice upload.
 IF (NEW.rule_source,NEW.rule_version_id,NEW.rule_version,NEW.sla_hours,NEW.review_tier)
    IS DISTINCT FROM
    (OLD.rule_source,OLD.rule_version_id,OLD.rule_version,OLD.sla_hours,OLD.review_tier)
    AND NOT (OLD.request_status='draft' AND NEW.request_status='submitted') THEN
  RAISE EXCEPTION 'GOP_RULE_FIXED';
 END IF;
 IF (NEW.approved_limit_minor,NEW.decision_reason,NEW.decided_by)
    IS DISTINCT FROM (OLD.approved_limit_minor,OLD.decision_reason,OLD.decided_by)
    AND NOT dec_move THEN
  RAISE EXCEPTION 'GOP_DECISION_FIXED';
 END IF;
 IF (NEW.discharge_date,NEW.invoice_amount_minor) IS DISTINCT FROM
    (OLD.discharge_date,OLD.invoice_amount_minor)
    AND NOT (OLD.invoice_status='none' AND NEW.invoice_status='invoice_uploaded') THEN
  RAISE EXCEPTION 'GOP_INVOICE_FIXED';
 END IF;

 IF req_move THEN
  IF side='hospital' AND (OLD.request_status,NEW.request_status) IN
     (('draft','submitted'),('info_requested','resubmitted')) THEN
   NULL;
  ELSIF side='hospital' AND NEW.request_status='withdrawn' AND OLD.decision_status='pending'
     AND NOT dec_move THEN
   NULL;
  ELSIF side='hospital' AND NEW.request_status='closed'
     AND OLD.request_status IN ('submitted','resubmitted') AND OLD.decision_status<>'pending'
     AND OLD.invoice_status<>'invoice_uploaded' AND NOT inv_move THEN
   NULL;
  ELSIF side='insurer' AND NEW.request_status='info_requested'
     AND OLD.request_status IN ('submitted','resubmitted') AND OLD.decision_status='pending'
     AND NOT dec_move THEN
   NULL;
  ELSIF side='insurer' AND NEW.request_status='closed'
     AND (OLD.invoice_status,NEW.invoice_status)=('invoice_uploaded','reconciled_synthetic') THEN
   NULL;
  ELSE
   RAISE EXCEPTION 'GOP_REQUEST_TRANSITION';
  END IF;
 END IF;

 IF dec_move THEN
  IF side<>'insurer' OR OLD.decision_status<>'pending'
     OR OLD.request_status NOT IN ('submitted','resubmitted') OR req_move OR inv_move
     OR NEW.decided_by::text IS DISTINCT FROM current_setting('app.user_id',true) THEN
   RAISE EXCEPTION 'GOP_DECISION_TRANSITION';
  END IF;
  NEW.decided_at := now();
 END IF;

 IF inv_move THEN
  IF side='hospital' AND (OLD.invoice_status,NEW.invoice_status)=('none','invoice_uploaded')
     AND OLD.request_status IN ('submitted','resubmitted') AND NOT req_move
     AND OLD.decision_status IN ('approved','partially_approved')
     AND NEW.discharge_date <= (now() AT TIME ZONE 'Asia/Vientiane')::date
     AND EXISTS(SELECT 1 FROM gop_documents d WHERE d.gop_id=NEW.id AND d.kind='invoice') THEN
   NEW.invoice_uploaded_at := now();
  ELSIF side='insurer' AND (OLD.invoice_status,NEW.invoice_status)=
     ('invoice_uploaded','reconciled_synthetic') AND NEW.request_status='closed' THEN
   -- Synthetic reconciliation: the lower of invoice and approved limit. No money moves.
   NEW.reconciled_amount_minor := least(OLD.invoice_amount_minor,OLD.approved_limit_minor);
   NEW.reconciled_at := now();
  ELSE
   RAISE EXCEPTION 'GOP_INVOICE_TRANSITION';
  END IF;
 ELSIF NEW.reconciled_amount_minor IS DISTINCT FROM OLD.reconciled_amount_minor THEN
  RAISE EXCEPTION 'GOP_INVOICE_FIXED';
 END IF;

 IF OLD.request_status='draft' AND NEW.request_status='submitted' THEN
  SELECT a.id,a.version,a.body INTO rule FROM rules_active_for_actor() a WHERE a.kind='gop_thresholds';
  IF rule.id IS NULL THEN
   IF NEW.rule_source IS DISTINCT FROM 'synthetic_default' THEN
    RAISE EXCEPTION 'GOP_RULE_MISMATCH';
   END IF;
  ELSE
   want_hours := CASE WHEN NEW.urgency='emergency' THEN (rule.body->>'emergencySlaHours')::int
    ELSE (rule.body->>'decisionSlaHours')::int END;
   want_tier := CASE
    WHEN NEW.estimated_cost_minor >= (rule.body->>'seniorReviewAbove')::bigint*100 THEN 'senior'
    WHEN NEW.estimated_cost_minor < (rule.body->>'autoReviewBelow')::bigint*100 THEN 'standard'
    ELSE 'review' END;
   IF NEW.rule_source IS DISTINCT FROM 'approved' OR NEW.rule_version_id IS DISTINCT FROM rule.id
      OR NEW.rule_version IS DISTINCT FROM rule.version
      OR NEW.sla_hours IS DISTINCT FROM want_hours OR NEW.review_tier IS DISTINCT FROM want_tier THEN
    RAISE EXCEPTION 'GOP_RULE_MISMATCH';
   END IF;
  END IF;
  NEW.submitted_at := now();
 END IF;
 IF NEW.request_status IN ('submitted','resubmitted') AND req_move THEN
  -- The decision clock restarts from each (re)submission with the hours fixed at the first.
  NEW.last_submitted_at := now();
  NEW.decision_due_at := now() + make_interval(hours => NEW.sla_hours);
 END IF;
 IF NEW.request_status IN ('closed','withdrawn') AND req_move THEN NEW.closed_at := now(); END IF;
 -- Times are the database's only.
 NEW.submitted_at := coalesce(NEW.submitted_at, OLD.submitted_at);
 IF NOT (OLD.request_status='draft' AND NEW.request_status='submitted') THEN
  NEW.submitted_at := OLD.submitted_at;
 END IF;
 IF NOT (NEW.request_status IN ('submitted','resubmitted') AND req_move) THEN
  NEW.last_submitted_at := OLD.last_submitted_at;
  NEW.decision_due_at := OLD.decision_due_at;
 END IF;
 IF NOT dec_move THEN NEW.decided_at := OLD.decided_at; END IF;
 IF NOT (inv_move AND NEW.invoice_status='invoice_uploaded') THEN
  NEW.invoice_uploaded_at := OLD.invoice_uploaded_at;
 END IF;
 IF NOT (inv_move AND NEW.invoice_status='reconciled_synthetic') THEN
  NEW.reconciled_at := OLD.reconciled_at;
 END IF;
 IF NOT (NEW.request_status IN ('closed','withdrawn') AND req_move) THEN
  NEW.closed_at := OLD.closed_at;
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER gop_requests_guard BEFORE UPDATE ON gop_requests
 FOR EACH ROW EXECUTE FUNCTION gop_request_guard();
CREATE TRIGGER gop_requests_no_delete BEFORE DELETE ON gop_requests
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Writes the status events of a change (as the table owner, so the runtime role cannot skip
-- or forge them). Text never goes here; only the kind, actor and side.
CREATE FUNCTION gop_request_log() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 side text;
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO public.gop_events(id,gop_id,actor_id,side,kind)
   VALUES(gen_random_uuid(),NEW.id,NEW.created_by,'hospital','created');
  RETURN NEW;
 END IF;
 side := CASE WHEN NEW.tenant_id::text=current_setting('app.tenant_id',true) THEN 'hospital'
  ELSE 'insurer' END;
 IF NEW.request_status IS DISTINCT FROM OLD.request_status THEN
  INSERT INTO public.gop_events(id,gop_id,actor_id,side,kind)
   VALUES(gen_random_uuid(),NEW.id,actor,side,NEW.request_status);
 END IF;
 IF NEW.decision_status IS DISTINCT FROM OLD.decision_status THEN
  INSERT INTO public.gop_events(id,gop_id,actor_id,side,kind)
   VALUES(gen_random_uuid(),NEW.id,actor,side,NEW.decision_status);
 END IF;
 IF NEW.invoice_status IS DISTINCT FROM OLD.invoice_status THEN
  INSERT INTO public.gop_events(id,gop_id,actor_id,side,kind)
   VALUES(gen_random_uuid(),NEW.id,actor,side,
    CASE NEW.invoice_status WHEN 'reconciled_synthetic' THEN 'reconciled' ELSE NEW.invoice_status END);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gop_requests_log AFTER INSERT OR UPDATE ON gop_requests
 FOR EACH ROW EXECUTE FUNCTION gop_request_log();

-- 6. RLS. The hospital reads and writes requests of its own facilities in its own tenant; the
--    routed insurer reads and moves submitted requests only. Nobody else (agency, border,
--    government, other hospitals, other insurers, travellers) reads a row: the traveller side
--    gets a status-only view through gop_for_case_owner() below.
ALTER TABLE gop_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY gop_requests_read ON gop_requests FOR SELECT USING(
 actor_gop_hospital(tenant_id,facility_id)
 OR (submitted_at IS NOT NULL AND actor_is_insurer_of(insurer_tenant_id)));
CREATE POLICY gop_requests_insert ON gop_requests FOR INSERT WITH CHECK(
 actor_gop_hospital(tenant_id,facility_id)
 AND created_by::text=current_setting('app.user_id',true)
 AND insurer_tenant_id=gop_route(check_id)
 AND EXISTS(SELECT 1 FROM hospital_cover_checks k WHERE k.id=gop_requests.check_id
  AND k.actor_id=gop_requests.created_by AND k.tenant_id=gop_requests.tenant_id
  AND k.facility_id=gop_requests.facility_id AND k.outcome='FOUND'
  AND k.case_id=gop_requests.case_id AND k.case_tenant_id=gop_requests.case_tenant_id
  AND k.membership_id=gop_requests.membership_id
  AND k.created_at > now()-interval '30 minutes'));
CREATE POLICY gop_requests_move ON gop_requests FOR UPDATE USING(
 actor_gop_hospital(tenant_id,facility_id)
 OR (submitted_at IS NOT NULL AND actor_is_insurer_of(insurer_tenant_id)))
 WITH CHECK(
 actor_gop_hospital(tenant_id,facility_id)
 OR (submitted_at IS NOT NULL AND actor_is_insurer_of(insurer_tenant_id)));
GRANT SELECT ON gop_requests TO etravel_runtime;
GRANT INSERT(id,reference,tenant_id,facility_id,created_by,check_id,case_id,case_tenant_id,
 membership_id,insurer_tenant_id,admission_date,urgency,diagnosis_category,estimated_cost_minor,
 currency,idempotency_key,request_hash) ON gop_requests TO etravel_runtime;
GRANT UPDATE(request_status,decision_status,invoice_status,rule_source,rule_version_id,rule_version,sla_hours,
 review_tier,approved_limit_minor,decision_reason,decided_by,discharge_date,invoice_amount_minor)
 ON gop_requests TO etravel_runtime;

ALTER TABLE gop_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY gop_documents_read ON gop_documents FOR SELECT USING(
 EXISTS(SELECT 1 FROM gop_requests g WHERE g.id=gop_documents.gop_id));
CREATE POLICY gop_documents_insert ON gop_documents FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND added_by::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM gop_requests g WHERE g.id=gop_documents.gop_id
  AND g.tenant_id=gop_documents.tenant_id AND actor_gop_hospital(g.tenant_id,g.facility_id)
  AND g.request_status NOT IN ('closed','withdrawn')));
GRANT SELECT, INSERT(id,gop_id,tenant_id,kind,upload_id,reference_label,added_by)
 ON gop_documents TO etravel_runtime;

ALTER TABLE gop_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY gop_events_read ON gop_events FOR SELECT USING(
 EXISTS(SELECT 1 FROM gop_requests g WHERE g.id=gop_events.gop_id));
CREATE POLICY gop_events_message ON gop_events FOR INSERT WITH CHECK(
 kind='message' AND actor_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM gop_requests g WHERE g.id=gop_events.gop_id
  AND gop_actor_side(g.tenant_id,g.facility_id,g.insurer_tenant_id)=gop_events.side));
GRANT SELECT, INSERT(id,gop_id,actor_id,side,kind,note_cipher) ON gop_events TO etravel_runtime;

-- 7. Traveller side: the case owner (an active member of the case tenant) sees status only:
--    reference, facility, dates, request status and approved/declined. No category, amounts,
--    documents, messages or reasons.
CREATE FUNCTION gop_for_case_owner(p_case uuid)
 RETURNS TABLE(id uuid, reference text, facility_name_en text, facility_name_lo text,
  admission_date date, discharge_date date, request_status text, outcome text,
  submitted_at timestamptz, decided_at timestamptz, updated_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT g.id,g.reference,f.name_en,f.name_lo,g.admission_date,g.discharge_date,g.request_status,
  CASE g.decision_status WHEN 'pending' THEN 'pending' WHEN 'declined' THEN 'declined'
   ELSE 'approved' END,
  g.submitted_at,g.decided_at,g.updated_at
 FROM public.gop_requests g
 JOIN public.cases c ON c.id=g.case_id AND c.tenant_id=g.case_tenant_id
 JOIN public.facilities f ON f.id=g.facility_id
 WHERE g.case_id=p_case AND g.submitted_at IS NOT NULL
  AND c.owner_id::text=current_setting('app.user_id',true)
  AND c.tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=c.owner_id
   AND m.tenant_id=c.tenant_id AND m.active AND m.role='customer')
 ORDER BY g.submitted_at DESC LIMIT 20 $$;
REVOKE ALL ON FUNCTION gop_for_case_owner(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gop_for_case_owner(uuid) TO etravel_runtime;
