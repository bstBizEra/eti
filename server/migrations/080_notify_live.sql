-- Live notification delivery preparation and notification fixes (ADR-098; 13 December 2026
-- retest findings NT6 and NT8; owner request item 4, "real email, SMS and push connections so
-- only credentials are missing").
--
-- 1. NT6: job failures alert operations. Three staff-only notification kinds and one definer
--    function, ops_job_failed(job), that the delivery worker (etravel_notify_job) and the gov
--    nightly job (etravel_gov_job) call when a run fails or deliveries run out of retries. It
--    writes one informational notice to every active admin of an operations organisation, at
--    most one per job per hour (the hour is part of the source id), and nothing else.
-- 2. NT8: the hospital visit notice reaches only the insurer of the bound task (accepted bind),
--    else of the latest task that was not declined; a superseded or declining insurer is no
--    longer told.
-- 3. Push receipts (Expo): each push ticket is kept for at most two days so the worker can read
--    its receipt about 15 minutes later and revoke a device the receipt reports gone.
--
-- Merge order: after migration 078 (PR 140), whose kind list this keeps in full.
-- Rollback: DROP the four new functions and push_receipts; delete rows of the three ops.*
-- kinds; restore the kind CHECK of migration 077; restore hospital_notice_fanout from 032.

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
 'approval.setting.pending','approval.admin.pending',
 'ops.job.failed.rollup','ops.job.failed.delivery','ops.delivery.exhausted'));

-- 1. Operations notice for a failed job. p_job is one of a closed set; anything else raises.
--    The source id is derived from the job and the hour, so a job failing every few seconds
--    still writes one notice per admin per hour. Returns the number of notices written.
CREATE FUNCTION ops_job_failed(p_job text) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 k text := CASE p_job
  WHEN 'rollup' THEN 'ops.job.failed.rollup'
  WHEN 'delivery' THEN 'ops.job.failed.delivery'
  WHEN 'delivery.exhausted' THEN 'ops.delivery.exhausted' END;
 src uuid;
 n integer;
BEGIN
 IF k IS NULL THEN RAISE EXCEPTION 'OPS_JOB_UNKNOWN'; END IF;
 src := md5('ops-job:'||k||':'||to_char(date_trunc('hour',now() AT TIME ZONE 'UTC'),
  'YYYY-MM-DD"T"HH24'))::uuid;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,m.tenant_id,NULL,k,'notifications.'||k,src,'{}'::jsonb
  FROM public.memberships m JOIN public.organisations o ON o.id=m.tenant_id
  WHERE o.kind='operations' AND m.active AND m.role='admin'
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION ops_job_failed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops_job_failed(text) TO etravel_notify_job, etravel_gov_job;

-- 2. NT8. Same function as migration 032 except the insurer recipients.
CREATE OR REPLACE FUNCTION hospital_notice_fanout(p_notice uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 n public.hospital_notices%ROWTYPE;
 c public.cases%ROWTYPE;
 insurer uuid;
 sent integer := 0;
 added integer;
BEGIN
 SELECT * INTO n FROM public.hospital_notices WHERE id=p_notice
  AND author_id::text=current_setting('app.user_id',true)
  AND tenant_id::text=current_setting('app.tenant_id',true);
 IF NOT FOUND THEN RAISE EXCEPTION 'NOTICE_NOT_FOUND'; END IF;
 SELECT * INTO c FROM public.cases WHERE id=n.case_id AND tenant_id=n.case_tenant_id;
 IF NOT EXISTS(SELECT 1 FROM public.audit_events a WHERE a.case_id=n.case_id
   AND a.action='hospital.notice.recorded.demo' AND a.created_at=n.created_at
   AND a.actor_id=n.author_id) THEN
  INSERT INTO public.audit_events(id,tenant_id,case_id,actor_id,action,created_at)
   VALUES(gen_random_uuid(),n.case_tenant_id,n.case_id,n.author_id,
    'hospital.notice.recorded.demo',n.created_at);
 END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),c.owner_id,c.tenant_id,c.id,'hospital.notice.recorded',
   'notifications.hospital.notice.recorded',n.id,jsonb_build_object('reference',c.reference)
  WHERE EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=c.owner_id
   AND m.tenant_id=c.tenant_id AND m.active)
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS added = ROW_COUNT;
 sent := sent + added;
 -- The insurer that holds the cover: the task with an accepted bind, else the newest task
 -- whose bind was not declined. Earlier or declining insurers are not told.
 SELECT t.insurer_tenant_id INTO insurer FROM public.insurer_tasks t
  WHERE t.case_id=n.case_id
   AND NOT EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=t.id
    AND d.kind='bind' AND d.outcome='DECLINED_DEMO')
  ORDER BY EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=t.id
    AND d.kind='bind' AND d.outcome='ACCEPTED_DEMO') DESC, t.created_at DESC, t.id DESC
  LIMIT 1;
 IF insurer IS NULL THEN RETURN sent; END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,m.tenant_id,NULL::uuid,
   'hospital.notice.recorded','notifications.hospital.notice.recorded',n.id,
   jsonb_build_object('reference',c.reference)
  FROM public.memberships m
  WHERE m.tenant_id=insurer AND m.active AND m.role='insurer'
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS added = ROW_COUNT;
 RETURN sent + added;
END $$;

-- 3. Push tickets awaiting their receipt. A ticket id is the provider's opaque id, never a
--    device token. No runtime grant and no policy: only the worker's definer functions.
CREATE TABLE push_receipts (
 ticket_id text PRIMARY KEY CHECK(ticket_id ~ '^[A-Za-z0-9-]{8,64}$'),
 delivery_id uuid NOT NULL REFERENCES notification_deliveries(id),
 device_id uuid NOT NULL REFERENCES push_devices(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz,
 outcome text CHECK(outcome ~ '^[a-z][a-z_]{0,39}$'),
 CHECK((checked_at IS NULL)=(outcome IS NULL))
);
CREATE INDEX push_receipts_due ON push_receipts(created_at) WHERE checked_at IS NULL;
ALTER TABLE push_receipts ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION notify_push_ticket(p_delivery uuid, p_device uuid, p_ticket text)
 RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH added AS (INSERT INTO public.push_receipts(ticket_id,delivery_id,device_id)
  VALUES(p_ticket,p_delivery,p_device) ON CONFLICT DO NOTHING RETURNING 1)
 SELECT EXISTS(SELECT 1 FROM added) $$;
REVOKE ALL ON FUNCTION notify_push_ticket(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_push_ticket(uuid,uuid,text) TO etravel_notify_job;

-- Tickets old enough to have a receipt (p_min_age_seconds, at least 60). Expo keeps receipts
-- for 24 hours, so an older unchecked ticket is closed as `no_receipt`; settled tickets are
-- removed after two days.
CREATE FUNCTION notify_push_receipts_due(p_limit integer, p_min_age_seconds integer)
 RETURNS TABLE(ticket_id text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.push_receipts r SET checked_at=now(), outcome='no_receipt'
  WHERE r.checked_at IS NULL AND r.created_at<now()-interval '24 hours';
 DELETE FROM public.push_receipts r WHERE r.checked_at<now()-interval '2 days';
 RETURN QUERY SELECT r.ticket_id FROM public.push_receipts r
  WHERE r.checked_at IS NULL
   AND r.created_at<=now()-make_interval(secs=>greatest(coalesce(p_min_age_seconds,900),60))
  ORDER BY r.created_at LIMIT least(greatest(p_limit,1),1000);
END $$;
REVOKE ALL ON FUNCTION notify_push_receipts_due(integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_push_receipts_due(integer,integer) TO etravel_notify_job;

-- Records a receipt; when it reports the device gone, the device is revoked.
CREATE FUNCTION notify_push_receipt_settle(p_ticket text, p_outcome text, p_device_gone boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE device uuid;
BEGIN
 UPDATE public.push_receipts SET checked_at=now(), outcome=p_outcome
  WHERE ticket_id=p_ticket AND checked_at IS NULL RETURNING device_id INTO device;
 IF device IS NULL THEN RETURN false; END IF;
 IF p_device_gone THEN
  UPDATE public.push_devices SET revoked_at=now() WHERE id=device AND revoked_at IS NULL;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION notify_push_receipt_settle(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_push_receipt_settle(text,text,boolean) TO etravel_notify_job;
