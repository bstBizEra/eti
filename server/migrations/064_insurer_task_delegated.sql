-- The insurer sees that a case was already issued under delegated authority (7 Dec 2026
-- retest; ADR-034 amendment). With `bind.delegated` on, the demo ePolicy is issued at payment
-- (groups at the last TeleTour approval) and the insurer reviews afterwards, but the insurer
-- workspace still read "Awaiting decision ... issues no ePolicy". bind_attempts belongs to the
-- agency tenant, so the insurer cannot read it under RLS. This definer function answers one
-- fact per task the caller's insurer tenant holds: whether a delegated demo bind exists for
-- the task's quote. Same guard as insurer_task_teletour (migration 047). Synthetic only.
CREATE FUNCTION insurer_task_delegated(p_tasks uuid[])
 RETURNS TABLE(task_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
SELECT t.id
 FROM public.insurer_tasks t
 WHERE t.id=ANY(p_tasks)
  AND t.insurer_tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
   AND m.tenant_id=t.insurer_tenant_id AND m.active AND m.role='insurer')
  AND EXISTS(SELECT 1 FROM public.bind_attempts b WHERE b.quote_id=t.quote_id AND b.tenant_id=t.tenant_id
   AND b.status='SIMULATED_CONFIRMED' AND b.authority='delegated_demo') $$;
REVOKE ALL ON FUNCTION insurer_task_delegated(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurer_task_delegated(uuid[]) TO etravel_runtime;
