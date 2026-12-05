-- Phase 2 step 4: TeleTour contract upgrade (ADR-036), synthetic only, behind `teletour.v2`.
-- A version submitted while the flag is on for the agency gets a teletour_submissions row
-- that freezes the review policy it was submitted under (stage order and SLA hours) plus
-- the non-personal facts later steps need without decrypting the snapshot: trip dates and
-- the planned entry and exit checkpoint catalog IDs. Versions without that row keep the
-- current behaviour exactly (tourism first, then security, no SLA, no field comments).
--
-- Nothing here is a government permit, ministry decision or insurance coverage. Stage
-- order, SLA hours, the passport-validity margin and the insurance gate are configuration
-- awaiting ADR-004 / ADR-017; the seeded row reproduces today's behaviour.

INSERT INTO feature_flags(key,description) VALUES
 ('teletour.v2','TeleTour upgrade: readiness checklist, review policy with SLA, field-level return comments and demonstration contract view (ADR-036).');

-- Review policy (configuration, not authority). One row today; ADR-004 decides real values.
CREATE TABLE teletour_review_policies (
 id text PRIMARY KEY CHECK(id ~ '^[a-z0-9-]{1,40}$'),
 stage_order text NOT NULL CHECK(stage_order IN ('tourism_then_security','security_then_tourism','parallel')),
 tourism_sla_hours integer NOT NULL CHECK(tourism_sla_hours BETWEEN 1 AND 2160),
 security_sla_hours integer NOT NULL CHECK(security_sla_hours BETWEEN 1 AND 2160),
 passport_margin_days integer NOT NULL CHECK(passport_margin_days BETWEEN 0 AND 366),
 insurance_gate text NOT NULL CHECK(insurance_gate IN ('advisory','paid_before_submit')),
 decision_status text NOT NULL DEFAULT 'PENDING_ADR_004' CHECK(decision_status IN ('PENDING_ADR_004','ACCEPTED')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Defaults keep today's order (tourism, then security). 72 h and 180 days are placeholders;
-- the insurance gate stays advisory (ADR-017) because a paid group cannot resubmit today.
INSERT INTO teletour_review_policies(id,stage_order,tourism_sla_hours,security_sla_hours,passport_margin_days,insurance_gate)
 VALUES('default','tourism_then_security',72,72,180,'advisory');
ALTER TABLE teletour_review_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY teletour_policy_read ON teletour_review_policies FOR SELECT USING(true);
GRANT SELECT ON teletour_review_policies TO etravel_runtime;

CREATE TABLE teletour_submissions (
 snapshot_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 policy_id text NOT NULL REFERENCES teletour_review_policies(id),
 stage_order text NOT NULL CHECK(stage_order IN ('tourism_then_security','security_then_tourism','parallel')),
 tourism_sla_hours integer NOT NULL CHECK(tourism_sla_hours BETWEEN 1 AND 2160),
 security_sla_hours integer NOT NULL CHECK(security_sla_hours BETWEEN 1 AND 2160),
 -- Checklist outcome at submission: item ids and states only, never field values.
 readiness jsonb NOT NULL CHECK(jsonb_typeof(readiness)='array' AND jsonb_array_length(readiness) BETWEEN 1 AND 20),
 start_date date NOT NULL,
 end_date date NOT NULL CHECK(end_date>=start_date),
 entry_checkpoint text CHECK(entry_checkpoint ~ '^[A-Za-z0-9-]{1,40}$'),
 exit_checkpoint text CHECK(exit_checkpoint ~ '^[A-Za-z0-9-]{1,40}$'),
 submitted_by uuid NOT NULL REFERENCES users(id),
 submitted_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(case_id,version)
);
CREATE TRIGGER teletour_submissions_immutable BEFORE UPDATE OR DELETE ON teletour_submissions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE teletour_submissions ENABLE ROW LEVEL SECURITY;
-- The agency sees its own case's rows (case RLS); a reviewer sees a row only while holding
-- an active grant for that version in the selected reviewer tenant.
CREATE POLICY teletour_submission_read ON teletour_submissions FOR SELECT USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=teletour_submissions.case_id)
 OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=teletour_submissions.snapshot_id
  AND g.active AND g.reviewer_id::text=current_setting('app.user_id',true)
  AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true)));
-- Only a submitter of the case's tenant records the row, as themselves, for a TeleTour
-- snapshot of that case and version.
CREATE POLICY teletour_submission_insert ON teletour_submissions FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND submitted_by::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM cases c WHERE c.id=teletour_submissions.case_id)
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id=teletour_submissions.tenant_id AND m.active AND m.role='submitter')
 AND EXISTS(SELECT 1 FROM snapshots s WHERE s.id=teletour_submissions.snapshot_id
  AND s.case_id=teletour_submissions.case_id AND s.purpose='teletour'
  AND s.version=teletour_submissions.version));
GRANT SELECT,INSERT ON teletour_submissions TO etravel_runtime;

-- Field-level return comments: pinned to one field of one returned version.
CREATE TABLE teletour_return_comments (
 id uuid PRIMARY KEY,
 snapshot_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 decision_id uuid NOT NULL REFERENCES decisions(id),
 stage text NOT NULL CHECK(stage IN ('tourism','security')),
 field text NOT NULL CHECK(field ~ '^(startDate|endDate|destination|travellers|entryPoint|exitPoint|companyLicence|guideLicence|vehicles|itinerary)(\.[0-9]{1,3})?$'),
 comment text NOT NULL CHECK(length(comment) BETWEEN 3 AND 500),
 reviewer_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(decision_id,field)
);
CREATE INDEX teletour_return_comments_snapshot ON teletour_return_comments(snapshot_id);
CREATE TRIGGER teletour_return_comments_immutable BEFORE UPDATE OR DELETE ON teletour_return_comments
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE teletour_return_comments ENABLE ROW LEVEL SECURITY;
-- The owning agency (case RLS) and reviewers assigned to that version read the comments;
-- no other tenant does.
CREATE POLICY teletour_comment_read ON teletour_return_comments FOR SELECT USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=teletour_return_comments.case_id)
 OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=teletour_return_comments.snapshot_id
  AND g.active AND g.reviewer_id::text=current_setting('app.user_id',true)
  AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true)));
-- Written only by the reviewer who recorded the RETURNED decision for that stage, while
-- assigned, and only for the snapshot's own case and tenant.
CREATE POLICY teletour_comment_insert ON teletour_return_comments FOR INSERT WITH CHECK(
 reviewer_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=teletour_return_comments.snapshot_id
  AND g.active AND g.reviewer_id=teletour_return_comments.reviewer_id
  AND g.stage=teletour_return_comments.stage
  AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true))
 AND EXISTS(SELECT 1 FROM decisions d WHERE d.id=teletour_return_comments.decision_id
  AND d.snapshot_id=teletour_return_comments.snapshot_id AND d.stage=teletour_return_comments.stage
  AND d.reviewer_id=teletour_return_comments.reviewer_id AND d.outcome='RETURNED')
 AND EXISTS(SELECT 1 FROM snapshots s WHERE s.id=teletour_return_comments.snapshot_id
  AND s.case_id=teletour_return_comments.case_id AND s.tenant_id=teletour_return_comments.tenant_id));
GRANT SELECT,INSERT ON teletour_return_comments TO etravel_runtime;

-- Demonstration contract record. Written only by teletour_issue_demo_contract below.
CREATE TABLE teletour_contracts (
 id uuid PRIMARY KEY,
 snapshot_id uuid NOT NULL UNIQUE,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 contract_number text NOT NULL UNIQUE CHECK(contract_number ~ '^DEMO-TT-[A-Z0-9-]{1,60}$'),
 valid_from date NOT NULL,
 valid_to date NOT NULL CHECK(valid_to>=valid_from),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[0-9a-f]{64}$'),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 issued_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id)
);
CREATE TRIGGER teletour_contracts_immutable BEFORE UPDATE OR DELETE ON teletour_contracts
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE teletour_contracts ENABLE ROW LEVEL SECURITY;
CREATE POLICY teletour_contract_read ON teletour_contracts FOR SELECT USING(
 EXISTS(SELECT 1 FROM cases c WHERE c.id=teletour_contracts.case_id)
 OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=teletour_contracts.snapshot_id
  AND g.active AND g.reviewer_id::text=current_setting('app.user_id',true)
  AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true)));
GRANT SELECT ON teletour_contracts TO etravel_runtime;

-- New in-app notification kinds (ADR-022). Other steps that redefine this CHECK must keep them.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN (
 'application.submitted','quote.offered','insurer.prereview.queued',
 'teletour.returned','teletour.rejected','teletour.approved'));

-- Shared guard: the actor holds an active grant for this version and stage in the
-- selected reviewer tenant and is still an active member there with that role.
CREATE FUNCTION teletour_actor_assigned(target uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.review_grants g JOIN public.memberships m
   ON m.user_id=g.reviewer_id AND m.tenant_id=g.reviewer_tenant_id AND m.active AND m.role=g.stage
  WHERE g.snapshot_id=target AND g.active
   AND g.reviewer_id::text=current_setting('app.user_id',true)
   AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true)) $$;
REVOKE ALL ON FUNCTION teletour_actor_assigned(uuid) FROM PUBLIC;

-- Cross-tenant fan-out. The notification insert policy (migration 016) keeps a reviewer
-- inside the reviewer tenant, so a returned or rejected version reaches the agency only
-- through this function. It does one thing: after checking that the caller is assigned to
-- the version and has recorded that outcome, it writes one informational row per agency
-- member (case owner, submitters, preparers). It returns how many rows it wrote.
CREATE FUNCTION teletour_notify_outcome(target uuid, result text) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.teletour_submissions; c public.cases; k text; n integer;
BEGIN
 IF result NOT IN ('RETURNED','REJECTED') THEN RAISE EXCEPTION 'Unsupported outcome'; END IF;
 IF NOT public.teletour_actor_assigned(target) THEN RAISE EXCEPTION 'Not assigned'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.decisions d WHERE d.snapshot_id=target AND d.outcome=result
   AND d.reviewer_id::text=current_setting('app.user_id',true)) THEN
  RAISE EXCEPTION 'Outcome not recorded';
 END IF;
 SELECT * INTO s FROM public.teletour_submissions WHERE snapshot_id=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Not a TeleTour v2 version'; END IF;
 SELECT * INTO c FROM public.cases WHERE id=s.case_id AND tenant_id=s.tenant_id;
 k := CASE result WHEN 'RETURNED' THEN 'teletour.returned' ELSE 'teletour.rejected' END;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,c.tenant_id,c.id,k,'notifications.'||k,target,
   jsonb_build_object('reference',c.reference)
  FROM public.memberships m
  WHERE m.tenant_id=c.tenant_id AND m.active
   AND (m.user_id=c.owner_id OR m.role IN ('submitter','preparer'))
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION teletour_notify_outcome(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teletour_notify_outcome(uuid,text) TO etravel_runtime;

-- Records the demonstration contract once every stage has approved the latest version, and
-- notifies the agency, the selected insurer's portal members (when a demo payment queued
-- an insurer task) and border officers whose checkpoint is the planned entry or exit.
-- Refuses a stale version: any later TeleTour version of the case means no contract.
CREATE FUNCTION teletour_issue_demo_contract(target uuid)
 RETURNS TABLE(contract_id uuid, contract_number text, agency integer, insurer integer, border integer)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.teletour_submissions; c public.cases; snap public.snapshots;
 cid uuid; num text; insurer_tenant uuid; a integer:=0; i integer:=0; b integer:=0;
BEGIN
 IF NOT public.teletour_actor_assigned(target) THEN RAISE EXCEPTION 'Not assigned'; END IF;
 SELECT * INTO s FROM public.teletour_submissions WHERE snapshot_id=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Not a TeleTour v2 version'; END IF;
 SELECT * INTO snap FROM public.snapshots WHERE id=target;
 IF EXISTS(SELECT 1 FROM public.snapshots x WHERE x.case_id=s.case_id AND x.purpose='teletour'
   AND x.version>s.version) THEN
  RAISE EXCEPTION 'Stale TeleTour version';
 END IF;
 IF EXISTS(SELECT 1 FROM public.decisions d WHERE d.snapshot_id=target AND d.outcome<>'DEMO_APPROVED')
   OR (SELECT count(DISTINCT d.stage) FROM public.decisions d
       WHERE d.snapshot_id=target AND d.outcome='DEMO_APPROVED')<>2 THEN
  RAISE EXCEPTION 'Every stage must approve this version';
 END IF;
 SELECT * INTO c FROM public.cases WHERE id=s.case_id AND tenant_id=s.tenant_id;
 num := 'DEMO-TT-'||regexp_replace(c.reference,'^ET-','')||'-V'||s.version;
 INSERT INTO public.teletour_contracts(id,snapshot_id,tenant_id,case_id,version,contract_number,valid_from,valid_to,snapshot_hash)
  VALUES(gen_random_uuid(),target,s.tenant_id,s.case_id,s.version,num,s.start_date,s.end_date,snap.snapshot_hash)
  ON CONFLICT (snapshot_id) DO NOTHING;
 SELECT t.id INTO cid FROM public.teletour_contracts t WHERE t.snapshot_id=target;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,c.tenant_id,c.id,'teletour.approved','notifications.teletour.approved',cid,
   jsonb_build_object('reference',c.reference)
  FROM public.memberships m WHERE m.tenant_id=c.tenant_id AND m.active
   AND (m.user_id=c.owner_id OR m.role IN ('submitter','preparer'))
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS a = ROW_COUNT;
 -- Insurer and border rows carry no case id: the case belongs to the agency tenant.
 SELECT t.insurer_tenant_id INTO insurer_tenant FROM public.insurer_tasks t
  WHERE t.case_id=c.id ORDER BY t.created_at DESC LIMIT 1;
 IF insurer_tenant IS NOT NULL THEN
  INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
   SELECT gen_random_uuid(),m.user_id,m.tenant_id,NULL,'teletour.approved','notifications.teletour.approved',cid,
    jsonb_build_object('reference',c.reference)
   FROM public.memberships m WHERE m.tenant_id=insurer_tenant AND m.active AND m.role='insurer'
   ON CONFLICT (user_id,kind,source_id) DO NOTHING;
  GET DIAGNOSTICS i = ROW_COUNT;
 END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT DISTINCT ON (m.user_id,m.tenant_id) gen_random_uuid(),m.user_id,m.tenant_id,NULL,'teletour.approved',
   'notifications.teletour.approved',cid,jsonb_build_object('reference',c.reference)
  FROM public.memberships m JOIN public.jurisdiction_assignments j
   ON j.user_id=m.user_id AND j.tenant_id=m.tenant_id AND j.active AND j.scope='checkpoint'
  WHERE m.active AND m.role='border' AND j.code IN (s.entry_checkpoint,s.exit_checkpoint)
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS b = ROW_COUNT;
 RETURN QUERY SELECT cid,num,a,i,b;
END $$;
REVOKE ALL ON FUNCTION teletour_issue_demo_contract(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teletour_issue_demo_contract(uuid) TO etravel_runtime;
