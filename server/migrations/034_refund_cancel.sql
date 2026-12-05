-- Phase 3 step 2: refund and cancel (ADR-040). Ships dark behind `refund.cancel`.
-- A refund request is linked to one paid (synthetic) policy: the case, its current insurance
-- snapshot, the quote and the successful demonstration payment. It records the refund-table
-- rule version it was estimated with (or that the labelled synthetic default applied) and
-- the estimate exactly as shown before confirm.
--
-- THREE separate status tracks, stored in separate columns and changed by different actors:
--   request  (requester):  draft -> submitted -> withdrawn / closed; draft -> withdrawn
--   decision (insurer):    pending -> approved / partially_approved / declined (with reason)
--   money    (operations): not_started -> refund_queued_synthetic
--                          -> refunded_synthetic / failed_synthetic; failed -> queued again
-- Money can never move before an insurer approval of a positive amount (CHECK below and the
-- trigger). Every money state is a SIMULATOR state: nothing here calls a payment provider,
-- returns real money, cancels real cover or applies signed refund terms (none exist yet).
INSERT INTO feature_flags(key,description) VALUES
 ('refund.cancel','Refund and cancel requests with separate request, insurer decision and synthetic money tracks (ADR-040). No real payment or cover.');

CREATE TABLE refund_requests (
 id uuid PRIMARY KEY,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^RFD-[0-9A-F]{8}$'),
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 -- Denormalised so the insurer and operations read the request without reading the case.
 case_reference text NOT NULL CHECK(length(case_reference) BETWEEN 1 AND 40),
 case_kind text NOT NULL CHECK(case_kind IN ('individual','group')),
 snapshot_id uuid NOT NULL,
 quote_id uuid NOT NULL,
 payment_id uuid NOT NULL REFERENCES payments(id),
 insurer_id text NOT NULL CHECK(insurer_id ~ '^[a-z0-9-]{1,40}$'),
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 opened_via text NOT NULL CHECK(opened_via IN ('traveller','agency','permit_rejection')),
 requested_by uuid NOT NULL REFERENCES users(id),
 -- Whole trip, or selected insured people (membership ids of the paid snapshot; no names).
 scope text NOT NULL CHECK(scope IN ('trip','people')),
 selected_people uuid[] NOT NULL DEFAULT '{}',
 traveller_count integer NOT NULL CHECK(traveller_count BETWEEN 1 AND 1000),
 selected_count integer NOT NULL CHECK(selected_count >= 1),
 reason text NOT NULL CHECK(reason IN ('traveller_cancel','illness_or_injury',
  'visa_or_entry_refused','permit_rejected','other')),
 -- Proof: a declared document kind (metadata only) and, when uploads are on (ADR-023), the
 -- id of an upload linked to the same case. The file itself stays in the uploads boundary.
 proof_kind text CHECK(proof_kind IS NULL OR proof_kind IN ('rejection_letter',
  'medical_certificate','booking_change','other')),
 proof_upload_id uuid REFERENCES uploads(id),
 -- The refund table used (ADR-039): an approved version, or the labelled synthetic default.
 rule_source text NOT NULL CHECK(rule_source IN ('approved','synthetic_default')),
 rule_version_id uuid REFERENCES rule_set_versions(id),
 rule_version integer CHECK(rule_version IS NULL OR rule_version >= 1),
 -- The estimate snapshot shown before confirm (estimateRefund output, its inputs and the
 -- table body). Never recomputed afterwards.
 estimate jsonb NOT NULL CHECK(jsonb_typeof(estimate)='object' AND octet_length(estimate::text) <= 4000),
 premium_minor bigint NOT NULL CHECK(premium_minor > 0),
 basis_minor bigint NOT NULL CHECK(basis_minor >= 0 AND basis_minor <= premium_minor),
 estimate_percent integer NOT NULL CHECK(estimate_percent BETWEEN 0 AND 100),
 estimate_minor bigint NOT NULL CHECK(estimate_minor >= 0 AND estimate_minor <= basis_minor),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 -- A partial roster cancellation on a group is also an endorsement request (ADR-034).
 endorsement_id uuid REFERENCES insurer_endorsements(id),
 idempotency_key uuid NOT NULL,
 request_status text NOT NULL DEFAULT 'draft'
  CHECK(request_status IN ('draft','submitted','withdrawn','closed')),
 submitted_at timestamptz,
 withdrawn_at timestamptz,
 closed_at timestamptz,
 decision_status text NOT NULL DEFAULT 'pending'
  CHECK(decision_status IN ('pending','approved','partially_approved','declined')),
 decision_reason text CHECK(decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 5 AND 500),
 approved_minor bigint CHECK(approved_minor IS NULL OR approved_minor >= 0),
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 money_status text NOT NULL DEFAULT 'not_started' CHECK(money_status IN ('not_started',
  'refund_queued_synthetic','refunded_synthetic','failed_synthetic')),
 money_reference text CHECK(money_reference IS NULL OR money_reference ~ '^SIM-RFD-[0-9A-F]{8}$'),
 money_by uuid REFERENCES users(id),
 money_at timestamptz,
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(quote_id,tenant_id) REFERENCES quotes(id,tenant_id),
 UNIQUE(tenant_id,idempotency_key),
 CHECK((rule_source='approved') = (rule_version_id IS NOT NULL)),
 CHECK((rule_version_id IS NULL) = (rule_version IS NULL)),
 CHECK((scope='trip') = (cardinality(selected_people)=0)),
 CHECK(selected_count = CASE WHEN scope='trip' THEN traveller_count ELSE cardinality(selected_people) END),
 CHECK(scope='trip' OR selected_count < traveller_count),
 CHECK(opened_via<>'permit_rejection' OR (reason='permit_rejected' AND case_kind='group' AND scope='trip')),
 CHECK(opened_via<>'agency' OR case_kind='group'),
 CHECK(endorsement_id IS NULL OR (scope='people' AND case_kind='group')),
 -- Request track timestamps.
 CHECK((request_status='draft') = (submitted_at IS NULL) OR request_status='withdrawn'),
 CHECK((request_status='withdrawn') = (withdrawn_at IS NOT NULL)),
 CHECK((request_status='closed') = (closed_at IS NOT NULL)),
 -- Decision track: only on a submitted request, once, with a reason unless fully approved.
 CHECK(decision_status='pending' OR request_status IN ('submitted','closed')),
 CHECK((decision_status='pending') = (decided_by IS NULL)),
 CHECK((decision_status='pending') = (decided_at IS NULL)),
 CHECK((decision_status IN ('approved','partially_approved')) = (approved_minor IS NOT NULL)),
 CHECK(decision_status NOT IN ('declined','partially_approved') OR decision_reason IS NOT NULL),
 CHECK(decision_status<>'approved' OR approved_minor=estimate_minor),
 CHECK(decision_status<>'partially_approved' OR approved_minor < estimate_minor),
 -- Money track: NEVER before an insurer approval of a positive amount.
 CHECK(money_status='not_started'
  OR (decision_status IN ('approved','partially_approved') AND approved_minor > 0)),
 CHECK((money_status='not_started') = (money_reference IS NULL)),
 CHECK((money_status='not_started') = (money_by IS NULL)),
 CHECK(request_status NOT IN ('draft','withdrawn')
  OR (decision_status='pending' AND money_status='not_started')),
 -- A request closes when the insurer declines, approves nothing, or the money is refunded.
 CHECK(request_status<>'closed' OR decision_status='declined' OR approved_minor=0
  OR money_status='refunded_synthetic')
);
-- One open (draft or submitted) request per case at a time.
CREATE UNIQUE INDEX refund_requests_one_open ON refund_requests(case_id)
 WHERE request_status IN ('draft','submitted');
CREATE INDEX refund_requests_case ON refund_requests(case_id,created_at DESC);
CREATE INDEX refund_requests_insurer ON refund_requests(insurer_tenant_id,created_at DESC)
 WHERE request_status<>'draft';
CREATE INDEX refund_requests_money ON refund_requests(decision_status,money_status,created_at DESC);

-- Who moves which track. Facts are immutable; the database stamps every time and checks the
-- actor from the request settings, so a missed API check still cannot let a requester decide,
-- an insurer move money, or operations move money before an approval.
CREATE FUNCTION refund_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 request_changed boolean := NEW.request_status IS DISTINCT FROM OLD.request_status;
 decision_changed boolean := (NEW.decision_status,NEW.decision_reason,NEW.approved_minor,NEW.decided_by)
  IS DISTINCT FROM (OLD.decision_status,OLD.decision_reason,OLD.approved_minor,OLD.decided_by);
 money_changed boolean := (NEW.money_status,NEW.money_reference,NEW.money_by)
  IS DISTINCT FROM (OLD.money_status,OLD.money_reference,OLD.money_by);
BEGIN
 IF (NEW.id,NEW.reference,NEW.case_id,NEW.tenant_id,NEW.case_reference,NEW.case_kind,
     NEW.snapshot_id,NEW.quote_id,NEW.payment_id,NEW.insurer_id,NEW.insurer_tenant_id,
     NEW.opened_via,NEW.requested_by,NEW.scope,NEW.selected_people,NEW.traveller_count,
     NEW.selected_count,NEW.reason,NEW.proof_kind,NEW.proof_upload_id,NEW.rule_source,
     NEW.rule_version_id,NEW.rule_version,NEW.estimate,NEW.premium_minor,NEW.basis_minor,
     NEW.estimate_percent,NEW.estimate_minor,NEW.currency,NEW.idempotency_key,NEW.synthetic,
     NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.reference,OLD.case_id,OLD.tenant_id,OLD.case_reference,OLD.case_kind,
     OLD.snapshot_id,OLD.quote_id,OLD.payment_id,OLD.insurer_id,OLD.insurer_tenant_id,
     OLD.opened_via,OLD.requested_by,OLD.scope,OLD.selected_people,OLD.traveller_count,
     OLD.selected_count,OLD.reason,OLD.proof_kind,OLD.proof_upload_id,OLD.rule_source,
     OLD.rule_version_id,OLD.rule_version,OLD.estimate,OLD.premium_minor,OLD.basis_minor,
     OLD.estimate_percent,OLD.estimate_minor,OLD.currency,OLD.idempotency_key,OLD.synthetic,
     OLD.created_at) THEN
  RAISE EXCEPTION 'Refund request facts are immutable';
 END IF;
 IF NEW.endorsement_id IS DISTINCT FROM OLD.endorsement_id AND NOT (OLD.endorsement_id IS NULL
    AND OLD.request_status='draft' AND NEW.request_status='submitted') THEN
  RAISE EXCEPTION 'A refund endorsement link is set once, on submit';
 END IF;
 IF decision_changed THEN
  IF OLD.decision_status<>'pending' THEN
   RAISE EXCEPTION 'A refund decision is final';
  END IF;
  IF OLD.request_status<>'submitted' OR NOT public.actor_is_insurer_of(OLD.insurer_tenant_id)
     OR NEW.decided_by IS DISTINCT FROM actor THEN
   RAISE EXCEPTION 'Only the case insurer decides a submitted refund request';
  END IF;
  NEW.decided_at := now();
 END IF;
 IF money_changed THEN
  IF public.actor_operations_role() IS DISTINCT FROM 'finance'
     AND public.actor_operations_role() IS DISTINCT FROM 'staff' THEN
   RAISE EXCEPTION 'Only operations finance or staff run the refund money simulator';
  END IF;
  IF NEW.money_by IS DISTINCT FROM actor OR OLD.request_status<>'submitted'
     OR OLD.decision_status NOT IN ('approved','partially_approved') THEN
   RAISE EXCEPTION 'Refund money cannot move before an insurer approval';
  END IF;
  IF NOT ((OLD.money_status='not_started' AND NEW.money_status='refund_queued_synthetic')
     OR (OLD.money_status='refund_queued_synthetic'
         AND NEW.money_status IN ('refunded_synthetic','failed_synthetic'))
     OR (OLD.money_status='failed_synthetic' AND NEW.money_status='refund_queued_synthetic')) THEN
   RAISE EXCEPTION 'Refund money status % cannot become %', OLD.money_status, NEW.money_status;
  END IF;
  IF OLD.money_reference IS NOT NULL AND NEW.money_reference IS DISTINCT FROM OLD.money_reference THEN
   RAISE EXCEPTION 'The simulator reference is fixed';
  END IF;
  NEW.money_at := now();
 END IF;
 IF request_changed THEN
  IF OLD.request_status='draft' AND NEW.request_status='submitted' THEN
   IF actor IS DISTINCT FROM OLD.requested_by THEN
    RAISE EXCEPTION 'Only the requester submits a refund request';
   END IF;
   NEW.submitted_at := now();
  ELSIF OLD.request_status IN ('draft','submitted') AND NEW.request_status='withdrawn' THEN
   IF NOT EXISTS(SELECT 1 FROM public.cases c WHERE c.id=OLD.case_id)
      OR OLD.decision_status<>'pending' THEN
    RAISE EXCEPTION 'Only the requesting side withdraws a refund request before a decision';
   END IF;
   NEW.withdrawn_at := now();
  ELSIF OLD.request_status='submitted' AND NEW.request_status='closed'
     AND (decision_changed OR money_changed) THEN
   NEW.closed_at := now();
  ELSE
   RAISE EXCEPTION 'Refund request status % cannot become %', OLD.request_status, NEW.request_status;
  END IF;
 ELSIF NOT decision_changed AND NOT money_changed
    AND NEW.endorsement_id IS NOT DISTINCT FROM OLD.endorsement_id THEN
  RAISE EXCEPTION 'Nothing to change on this refund request';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER refund_requests_guard BEFORE UPDATE ON refund_requests
 FOR EACH ROW EXECUTE FUNCTION refund_request_guard();
CREATE TRIGGER refund_requests_no_delete BEFORE DELETE ON refund_requests
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Append-only history of every track change, written by the trigger below only.
CREATE TABLE refund_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 refund_id uuid NOT NULL REFERENCES refund_requests(id),
 track text NOT NULL CHECK(track IN ('request','decision','money')),
 from_status text,
 to_status text NOT NULL,
 actor_id uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refund_events_refund ON refund_events(refund_id,id);
CREATE TRIGGER refund_events_immutable BEFORE UPDATE OR DELETE ON refund_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE FUNCTION refund_request_log() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'request',NULL,NEW.request_status,actor);
  RETURN NULL;
 END IF;
 IF NEW.request_status IS DISTINCT FROM OLD.request_status THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'request',OLD.request_status,NEW.request_status,actor);
 END IF;
 IF NEW.decision_status IS DISTINCT FROM OLD.decision_status THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'decision',OLD.decision_status,NEW.decision_status,actor);
 END IF;
 IF NEW.money_status IS DISTINCT FROM OLD.money_status THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'money',OLD.money_status,NEW.money_status,actor);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION refund_request_log() FROM PUBLIC;
CREATE TRIGGER refund_requests_log AFTER INSERT OR UPDATE ON refund_requests
 FOR EACH ROW EXECUTE FUNCTION refund_request_log();

-- Who reads: the requesting side (anyone who can see the case under case RLS: the owning
-- traveller, or the agency's preparers and submitters); the case insurer and operations
-- admin/staff/finance once the request is submitted. Hospital, border, government and other
-- insurers read nothing.
ALTER TABLE refund_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY refund_requests_read ON refund_requests FOR SELECT USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=refund_requests.case_id)
 OR (request_status<>'draft' AND (actor_is_insurer_of(insurer_tenant_id)
  OR actor_operations_role() IS NOT NULL)));
-- Only a customer (own case) or an agency submitter (own group case) opens a draft, as
-- themselves, against the successful demonstration payment of a quote on that case.
CREATE POLICY refund_requests_insert ON refund_requests FOR INSERT WITH CHECK(
 requested_by::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true)
 AND request_status='draft'
 AND EXISTS(SELECT 1 FROM cases c WHERE c.id=refund_requests.case_id)
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id=refund_requests.tenant_id AND m.active
  AND m.role=CASE refund_requests.opened_via WHEN 'traveller' THEN 'customer'
   WHEN 'agency' THEN 'submitter' END)
 AND EXISTS(SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id
  WHERE p.id=refund_requests.payment_id AND q.id=refund_requests.quote_id
   AND q.case_id=refund_requests.case_id AND q.snapshot_id=refund_requests.snapshot_id
   AND q.insurer_id=refund_requests.insurer_id AND p.status='SIMULATED_SUCCEEDED'
   AND p.amount_minor=refund_requests.premium_minor)
 AND (proof_upload_id IS NULL OR EXISTS(SELECT 1 FROM uploads u
  WHERE u.id=refund_requests.proof_upload_id AND u.case_id=refund_requests.case_id
   AND u.deleted_at IS NULL)));
-- Updates: the requesting side, the case insurer and operations finance/staff reach the row;
-- the guard trigger decides which track each of them may move.
CREATE POLICY refund_requests_update ON refund_requests FOR UPDATE USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=refund_requests.case_id)
 OR (request_status<>'draft' AND (actor_is_insurer_of(insurer_tenant_id)
  OR actor_operations_role() IN ('finance','staff'))))
 WITH CHECK(true);
GRANT SELECT ON refund_requests TO etravel_runtime;
GRANT INSERT(id,reference,case_id,tenant_id,case_reference,case_kind,snapshot_id,quote_id,
 payment_id,insurer_id,insurer_tenant_id,opened_via,requested_by,scope,selected_people,
 traveller_count,selected_count,reason,proof_kind,proof_upload_id,rule_source,rule_version_id,
 rule_version,estimate,premium_minor,basis_minor,estimate_percent,estimate_minor,currency,
 idempotency_key) ON refund_requests TO etravel_runtime;
GRANT UPDATE(request_status,endorsement_id,decision_status,decision_reason,approved_minor,
 decided_by,money_status,money_reference,money_by) ON refund_requests TO etravel_runtime;

ALTER TABLE refund_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY refund_events_read ON refund_events FOR SELECT USING(
 EXISTS(SELECT 1 FROM refund_requests r WHERE r.id=refund_events.refund_id));
GRANT SELECT ON refund_events TO etravel_runtime;

-- `refund.cancel` resolved for an agency tenant (as its submitters see it), mirroring
-- resolveFlags in server/flags.ts: tenant+role, tenant, role, then the default.
CREATE FUNCTION refund_flag_on_for_agency(p_tenant uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(
  (SELECT r.enabled FROM public.feature_flag_rules r
   WHERE r.flag_key='refund.cancel' AND (r.tenant_id IS NULL OR r.tenant_id=p_tenant)
    AND (r.role IS NULL OR r.role='submitter')
   ORDER BY (r.tenant_id IS NOT NULL)::int*2 + (r.role IS NOT NULL)::int DESC LIMIT 1),
  (SELECT f.default_enabled FROM public.feature_flags f WHERE f.key='refund.cancel'),
  false) $$;
REVOKE ALL ON FUNCTION refund_flag_on_for_agency(uuid) FROM PUBLIC;

-- Permit rejection hook. A tourism or security reviewer who rejects a TeleTour version of a
-- group case cannot read the agency's case, quote or payment, so these two functions read
-- the facts and open the assessment for them. Both act only for an active reviewer of that
-- version with a REJECTED decision on it, only when `refund.cancel` is on for the agency,
-- only when the current insurance version has a successful demonstration payment and no
-- other request is open. The API computes the estimate from the returned refund table.
CREATE FUNCTION refund_permit_facts(p_snapshot uuid)
 RETURNS TABLE(case_id uuid, tenant_id uuid, case_reference text, snapshot_id uuid,
  quote_id uuid, payment_id uuid, insurer_id text, premium_minor bigint, currency text,
  rule_version_id uuid, rule_version integer, rule_body jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.id,c.tenant_id,c.reference,q.snapshot_id,q.id,p.id,q.insurer_id,p.amount_minor,
  p.currency,v.id,v.version,v.body
 FROM public.snapshots t
 JOIN public.cases c ON c.id=t.case_id
 JOIN public.quotes q ON q.snapshot_id=c.current_snapshot
 JOIN public.payments p ON p.quote_id=q.id AND p.status='SIMULATED_SUCCEEDED'
 LEFT JOIN public.rule_set_versions v ON v.kind='refund_table' AND v.status='approved'
  AND v.tenant_id=(SELECT r.tenant_id FROM public.rules_publisher r)
 WHERE t.id=p_snapshot AND t.purpose='teletour' AND c.kind='group'
  AND EXISTS(SELECT 1 FROM public.review_grants g WHERE g.snapshot_id=t.id AND g.active
   AND g.reviewer_id::text=current_setting('app.user_id',true))
  AND EXISTS(SELECT 1 FROM public.decisions d WHERE d.snapshot_id=t.id AND d.outcome='REJECTED')
  AND public.refund_flag_on_for_agency(c.tenant_id)
  AND NOT EXISTS(SELECT 1 FROM public.refund_requests o WHERE o.case_id=c.id
   AND o.request_status IN ('draft','submitted')) $$;
REVOKE ALL ON FUNCTION refund_permit_facts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refund_permit_facts(uuid) TO etravel_runtime;

CREATE FUNCTION refund_open_permit_assessment(p_snapshot uuid, p_id uuid, p_reference text,
 p_insurer_tenant uuid, p_traveller_count integer, p_estimate jsonb, p_percent integer,
 p_amount bigint) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 f record;
BEGIN
 SELECT * INTO f FROM public.refund_permit_facts(p_snapshot) LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organisations o WHERE o.id=p_insurer_tenant AND o.kind='insurer') THEN
  RAISE EXCEPTION 'Unknown insurer tenant';
 END IF;
 INSERT INTO public.refund_requests(id,reference,case_id,tenant_id,case_reference,case_kind,
  snapshot_id,quote_id,payment_id,insurer_id,insurer_tenant_id,opened_via,requested_by,scope,
  traveller_count,selected_count,reason,rule_source,rule_version_id,rule_version,estimate,
  premium_minor,basis_minor,estimate_percent,estimate_minor,currency,idempotency_key,
  request_status,submitted_at)
 VALUES(p_id,p_reference,f.case_id,f.tenant_id,f.case_reference,'group',f.snapshot_id,
  f.quote_id,f.payment_id,f.insurer_id,p_insurer_tenant,'permit_rejection',
  current_setting('app.user_id',true)::uuid,'trip',p_traveller_count,p_traveller_count,
  'permit_rejected',CASE WHEN f.rule_version_id IS NULL THEN 'synthetic_default' ELSE 'approved' END,
  f.rule_version_id,f.rule_version,p_estimate,f.premium_minor,f.premium_minor,p_percent,p_amount,
  f.currency,p_id,'submitted',now());
 RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION refund_open_permit_assessment(uuid,uuid,text,uuid,integer,jsonb,integer,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refund_open_permit_assessment(uuid,uuid,text,uuid,integer,jsonb,integer,bigint)
 TO etravel_runtime;
