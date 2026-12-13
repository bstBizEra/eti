-- Notifications for core state changes (ADR-094; 13 December 2026 retest finding NT3, Vily
-- approved the notification bundle). Informational rows only, as ever (ADR-022): writing one
-- never changes a claim, guarantee, refund, ticket, SOS case, bind or setting.
--
-- Most of these events cross a tenant (an insurer decides a traveller's claim; a hospital asks
-- an insurer for a guarantee), which the insert policy of migration 016 rightly refuses. One
-- definer function, notify_event(kind, object, event), writes them instead. For each kind it
-- loads the object, checks that the caller is the party that just acted on it (an active
-- member of the acting tenant, with the acting role where one is required), and writes rows
-- only for the party the event concerns. Params hold only the object's own reference; no
-- traveller, clinical or money detail is copied. A repeated call adds nothing (one row per
-- recipient, kind and event). A caller who is not that party, or an object it does not hold,
-- writes nothing and gets 0: a notification must never fail the transition it reports.
--
-- Merge order: after migration 076 (PR 135), whose kind list this keeps.
-- Rollback: drop notify_event; delete rows of the new kinds; restore the kind CHECK of 076.

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN (
 'application.submitted','quote.offered','insurer.prereview.queued',
 'teletour.returned','teletour.rejected','teletour.approved','hospital.notice.recorded',
 'insurer.prereview.assigned',
 'claim.submitted','claim.info.requested','claim.decided','claim.paid',
 'gop.submitted','gop.info.requested','gop.decided',
 'refund.submitted','refund.decided','refund.paid',
 'support.replied','support.status',
 'sos.acknowledged','sos.resolved',
 'policy.issued','bind.accepted','bind.declined',
 'approval.setting.pending','approval.admin.pending'));

-- Params still hold one display value only: now the reference of a case (ET-), claim (CLM-),
-- guarantee (GOP-), refund (RFD-), ticket (TKT-) or SOS case (SOS-). Never personal data.
ALTER TABLE notifications DROP CONSTRAINT notifications_params_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_params_check CHECK(
 jsonb_typeof(params)='object'
 AND params-'reference'='{}'::jsonb
 AND (NOT params ? 'reference'
  OR params->>'reference' ~ '^(ET|CLM|GOP|RFD|TKT|SOS)-[A-Z0-9-]{1,40}$'));

CREATE FUNCTION notify_event(p_kind text, p_object uuid, p_event uuid DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 me uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 here uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
 src uuid := coalesce(p_event,p_object);
 ref text; target_tenant uuid; target_case uuid;
 recipients uuid[] := '{}';
 n integer;
BEGIN
 IF me IS NULL OR here IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships m
   WHERE m.user_id=me AND m.tenant_id=here AND m.active) THEN
  RETURN 0;
 END IF;

 IF p_kind='claim.submitted' THEN
  -- The traveller sent their own claim: the insurer's members are told.
  SELECT c.reference,c.insurer_tenant_id INTO ref,target_tenant FROM public.claims c
   WHERE c.id=p_object AND c.tenant_id=here AND c.owner_id=me;
  SELECT coalesce(array_agg(m.user_id),'{}') INTO recipients FROM public.memberships m
   WHERE m.tenant_id=target_tenant AND m.active AND m.role='insurer';
 ELSIF p_kind IN ('claim.info.requested','claim.decided','claim.paid') THEN
  -- The insurer acted on a claim it holds: the traveller who owns the claim is told.
  SELECT c.reference,c.tenant_id,c.case_id,ARRAY[c.owner_id] INTO ref,target_tenant,target_case,recipients
   FROM public.claims c WHERE c.id=p_object AND c.insurer_tenant_id=here;
 ELSIF p_kind='gop.submitted' THEN
  SELECT g.reference,g.insurer_tenant_id INTO ref,target_tenant FROM public.gop_requests g
   WHERE g.id=p_object AND g.tenant_id=here;
  SELECT coalesce(array_agg(m.user_id),'{}') INTO recipients FROM public.memberships m
   WHERE m.tenant_id=target_tenant AND m.active AND m.role='insurer';
 ELSIF p_kind IN ('gop.info.requested','gop.decided') THEN
  -- The hospital member who raised the guarantee is told of the insurer's answer.
  SELECT g.reference,g.tenant_id,ARRAY[g.created_by] INTO ref,target_tenant,recipients
   FROM public.gop_requests g WHERE g.id=p_object AND g.insurer_tenant_id=here;
 ELSIF p_kind='refund.submitted' THEN
  SELECT r.reference,r.insurer_tenant_id INTO ref,target_tenant FROM public.refund_requests r
   WHERE r.id=p_object AND r.tenant_id=here AND r.requested_by=me;
  SELECT coalesce(array_agg(m.user_id),'{}') INTO recipients FROM public.memberships m
   WHERE m.tenant_id=target_tenant AND m.active AND m.role='insurer';
 ELSIF p_kind='refund.decided' THEN
  SELECT r.reference,r.tenant_id,r.case_id,ARRAY[r.requested_by] INTO ref,target_tenant,target_case,recipients
   FROM public.refund_requests r WHERE r.id=p_object AND r.insurer_tenant_id=here;
 ELSIF p_kind='refund.paid' THEN
  -- Operations finance or staff ran the (synthetic) money step.
  IF coalesce(public.actor_operations_role(),'') NOT IN ('finance','staff') THEN
   RETURN 0;
  END IF;
  SELECT r.reference,r.tenant_id,r.case_id,ARRAY[r.requested_by] INTO ref,target_tenant,target_case,recipients
   FROM public.refund_requests r WHERE r.id=p_object;
 ELSIF p_kind IN ('support.replied','support.status') THEN
  IF coalesce(public.actor_operations_role(),'') NOT IN ('admin','staff') THEN
   RETURN 0;
  END IF;
  SELECT t.reference,t.tenant_id,ARRAY[t.requester_id] INTO ref,target_tenant,recipients
   FROM public.support_tickets t WHERE t.id=p_object;
 ELSIF p_kind IN ('sos.acknowledged','sos.resolved') THEN
  -- Drills and cases with no trip tell nobody; the traveller hears in their own tenant.
  SELECT s.reference,c.tenant_id,c.id,ARRAY[s.traveller_user_id] INTO ref,target_tenant,target_case,recipients
   FROM public.sos_desk_cases s JOIN public.cases c ON c.id=s.case_id
   WHERE s.id=p_object AND s.tenant_id=here AND NOT s.drill AND s.traveller_user_id IS NOT NULL;
 ELSIF p_kind IN ('bind.accepted','bind.declined') THEN
  SELECT t.case_reference,t.tenant_id,t.case_id,ARRAY[c.owner_id] INTO ref,target_tenant,target_case,recipients
   FROM public.insurer_tasks t JOIN public.cases c ON c.id=t.case_id
   WHERE t.id=p_object AND t.insurer_tenant_id=here;
 ELSIF p_kind='policy.issued' THEN
  -- Issued inside the case's own tenant (payment, bind or delegated issue): its owner.
  SELECT c.reference,c.tenant_id,c.id,ARRAY[c.owner_id] INTO ref,target_tenant,target_case,recipients
   FROM public.cases c WHERE c.id=p_object AND c.tenant_id=here;
 ELSIF p_kind='approval.setting.pending' THEN
  -- A second admin of the same tenant must approve (four-eyes): every other active admin.
  SELECT v.section,v.tenant_id INTO ref,target_tenant FROM public.setting_versions v
   WHERE v.id=p_object AND v.tenant_id=here AND v.submitted_by=me AND v.status='submitted';
  SELECT coalesce(array_agg(m.user_id),'{}') INTO recipients FROM public.memberships m
   WHERE m.tenant_id=target_tenant AND m.active AND m.role='admin' AND m.user_id<>me;
  ref := NULL; -- a section name is not a reference; the title says what waits
 ELSIF p_kind='approval.admin.pending' THEN
  SELECT a.tenant_id INTO target_tenant FROM public.admin_role_requests a
   WHERE a.id=p_object AND a.tenant_id=here AND a.requested_by=me AND a.status='PENDING';
  SELECT coalesce(array_agg(m.user_id),'{}') INTO recipients FROM public.memberships m
   WHERE m.tenant_id=target_tenant AND m.active AND m.role='admin' AND m.user_id<>me;
 ELSE
  RAISE EXCEPTION 'NOTIFY_KIND';
 END IF;

 IF target_tenant IS NULL THEN RETURN 0; END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,m.tenant_id,target_case,p_kind,'notifications.'||p_kind,src,
   CASE WHEN ref IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reference',ref) END
  FROM public.memberships m
  WHERE m.tenant_id=target_tenant AND m.active AND m.user_id=ANY(recipients)
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION notify_event(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_event(text,uuid,uuid) TO etravel_runtime;
