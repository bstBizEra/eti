-- True actor of a delegated demo issue in the admin console's case audit (12 Dec 2026 UX test
-- N3; ADR-034 amendment). With `bind.delegated` on, eTravel issues the demo ePolicy itself:
-- at the successful payment of an individual trip, or at the last TeleTour approval of a group
-- (bound as the submitter who sent the approved version, migration 059). The audit row keeps
-- the session user in `actor_id` (RLS WITH CHECK, unchanged), but the trail showed that person
-- as if they had issued it. Every viewer now reads "eTravel · delegated issue" with the trigger.
-- Rows stay immutable; only how they are shown changes. Synthetic only (ADR-011).
DROP FUNCTION operations_case_audit(uuid,text[],timestamptz,uuid,integer);
CREATE FUNCTION operations_case_audit(p_case uuid, p_groups text[], p_before_at timestamptz,
 p_before_id uuid, p_limit integer)
 RETURNS TABLE(id uuid, action text, created_at timestamptz, actor text, system_trigger text,
  cursor_at text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT a.id,a.action,a.created_at,
  CASE WHEN a.action='bind.delegated_demo.simulated_confirmed' THEN 'eTravel · delegated issue'
   ELSE u.name END,
  CASE WHEN a.action='bind.delegated_demo.simulated_confirmed' THEN
   CASE c.kind WHEN 'group' THEN 'teletour_approval' WHEN 'individual' THEN 'payment' END END,
  to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
 FROM public.audit_events a JOIN public.users u ON u.id=a.actor_id
  JOIN public.cases c ON c.id=a.case_id
 WHERE a.case_id=p_case AND public.actor_operations_role() IN ('admin','staff')
  AND (p_groups IS NULL OR split_part(a.action,'.',1)=ANY(p_groups))
  AND (p_before_at IS NULL OR (a.created_at,a.id)<(p_before_at,p_before_id))
 ORDER BY a.created_at DESC,a.id DESC LIMIT least(greatest(p_limit,1),101) $$;
REVOKE ALL ON FUNCTION operations_case_audit(uuid,text[],timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_case_audit(uuid,text[],timestamptz,uuid,integer)
 TO etravel_runtime;
