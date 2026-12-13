-- Notification recipients (ADR-092; 13 December 2026 retest findings NT4 and NT5, Vily asked to
-- batch the Medium items). Informational rows only, as ever (ADR-022).
--
-- NT4: a queued insurer pre-review told the agency side (owner and actor) but not the insurer
-- who has to act. A new kind `insurer.prereview.assigned` goes to the active insurer-role
-- members of the task's insurer tenant, through a definer function (the insert policy of
-- migration 016 keeps rows inside the actor's tenant). case_id stays empty there: the case
-- belongs to the agency tenant. The agency-side `insurer.prereview.queued` row is unchanged.
--
-- NT5: TeleTour outcomes (returned, rejected, approved) went to every submitter and preparer
-- of the agency, so all staff saw every case. They now go to the case owner and the member
-- who submitted that TeleTour version only (when still active in the tenant).
-- Rollback: re-create the two TeleTour functions from migration 030, drop
-- insurer_prereview_fanout, restore the kind CHECK of migration 032 after deleting
-- `insurer.prereview.assigned` rows.

-- Keeps every kind of migration 032; a later redefinition must keep every kind listed here.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN (
 'application.submitted','quote.offered','insurer.prereview.queued',
 'teletour.returned','teletour.rejected','teletour.approved','hospital.notice.recorded',
 'insurer.prereview.assigned'));

-- For one insurer task of a case in the caller's tenant: one row per active insurer member of
-- the task's insurer tenant. Repeating it adds nothing. Returns how many rows it wrote.
CREATE FUNCTION insurer_prereview_fanout(p_task uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t public.insurer_tasks%ROWTYPE; n integer;
BEGIN
 SELECT * INTO t FROM public.insurer_tasks WHERE id=p_task
  AND tenant_id::text=current_setting('app.tenant_id',true);
 IF NOT FOUND THEN RAISE EXCEPTION 'TASK_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.memberships m
   WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=t.tenant_id AND m.active) THEN
  RAISE EXCEPTION 'TASK_NOT_FOUND';
 END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,m.tenant_id,NULL::uuid,'insurer.prereview.assigned',
   'notifications.insurer.prereview.assigned',t.id,jsonb_build_object('reference',t.case_reference)
  FROM public.memberships m
  WHERE m.tenant_id=t.insurer_tenant_id AND m.active AND m.role='insurer'
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION insurer_prereview_fanout(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurer_prereview_fanout(uuid) TO etravel_runtime;

CREATE OR REPLACE FUNCTION teletour_notify_outcome(target uuid, result text) RETURNS integer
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
  WHERE m.tenant_id=c.tenant_id AND m.active AND m.user_id IN (c.owner_id, s.submitted_by)
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION teletour_issue_demo_contract(target uuid)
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
   AND m.user_id IN (c.owner_id, s.submitted_by)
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
