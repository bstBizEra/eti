-- 089: refund steps on the case audit trail (gap G4) and payment outcome notifications (gap G8)
-- (ADR-104; scenario test 18 December 2026).
--
-- The insurer and operations finance cannot read the traveller's or agency's case (case RLS),
-- so the application cannot write their steps to audit_events itself. The refund log trigger
-- (034) already runs as definer on every status change; it now also writes one case audit event
-- for each insurer decision and each simulator money step. The viewer sees the role, not the
-- insurer's or finance officer's name (shared/audit.ts auditActorSql).
--
-- Synthetic runtime (ADR-011): no money moves and no cover changes here.
-- G8: the purchaser is told when a (synthetic) payment succeeds or an attempt is declined:
-- two new notification kinds, written by the application in the payer's own tenant.
--
-- Rollback: CREATE OR REPLACE refund_request_log() with the 034 body; delete notifications of
-- kinds payment.succeeded and payment.failed, then restore the kind CHECK of 081.
CREATE OR REPLACE FUNCTION refund_request_log() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 case_tenant uuid;
 money_action text;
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
 SELECT c.tenant_id INTO case_tenant FROM public.cases c WHERE c.id=NEW.case_id;
 IF NEW.decision_status IS DISTINCT FROM OLD.decision_status THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'decision',OLD.decision_status,NEW.decision_status,actor);
  IF actor IS NOT NULL AND case_tenant IS NOT NULL
     AND NEW.decision_status IN ('approved','partially_approved','declined') THEN
   INSERT INTO public.audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action)
    VALUES(gen_random_uuid(),case_tenant,NEW.case_id,NEW.snapshot_id,actor,
     'refund.insurer_'||NEW.decision_status||'.demo');
  END IF;
 END IF;
 IF NEW.money_status IS DISTINCT FROM OLD.money_status THEN
  INSERT INTO public.refund_events(refund_id,track,from_status,to_status,actor_id)
   VALUES(NEW.id,'money',OLD.money_status,NEW.money_status,actor);
  money_action := CASE NEW.money_status
   WHEN 'refund_queued_synthetic' THEN 'refund.money_queued.demo'
   WHEN 'refunded_synthetic' THEN 'refund.money_paid.demo'
   WHEN 'failed_synthetic' THEN 'refund.money_failed.demo' END;
  IF actor IS NOT NULL AND case_tenant IS NOT NULL AND money_action IS NOT NULL THEN
   INSERT INTO public.audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action)
    VALUES(gen_random_uuid(),case_tenant,NEW.case_id,NEW.snapshot_id,actor,money_action);
  END IF;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION refund_request_log() FROM PUBLIC;

-- G8: keeps every kind of migration 081; a later redefinition must keep every kind listed here.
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
 'ops.job.failed.rollup','ops.job.failed.delivery','ops.delivery.exhausted',
 'setting.contacts.published',
 'payment.succeeded','payment.failed'));
