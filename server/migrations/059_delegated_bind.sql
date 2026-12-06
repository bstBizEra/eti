-- Issue after payment under delegated insurer authority (ADR-034 amendment, 6 Dec 2026).
-- Vily's flow: once an agency, partner or traveller buys a package with the selected insurer
-- and the payment succeeds, the ePolicy is issued at once; a group still waits for its
-- TeleTour approval. The insurer then sees a bound case, and an insurer decline becomes an
-- exception (cancellation and refund), not a gate. SYNTHETIC: a delegated demo bind is a
-- demonstration record only. Live use needs a signed insurer delegation (binding authority)
-- agreement, which does not exist yet (PENDING). Ships dark behind `bind.delegated`.
INSERT INTO feature_flags(key,description) VALUES
 ('bind.delegated','Issue the demo ePolicy right after a successful payment (groups after TeleTour approval) under delegated insurer authority (ADR-034).');

-- Who recorded a bind: the earlier simulator choice, or the delegated demo authority.
ALTER TABLE bind_attempts ADD COLUMN authority text NOT NULL DEFAULT 'simulated'
 CHECK(authority IN ('simulated','delegated_demo'));

-- When the last TeleTour stage approves a version, the reviewer's request issues the paid
-- case's demo bind for the agency. The reviewer cannot read the agency's case, so this
-- returns only the case, its tenant and the submitter who sent that TeleTour version (the
-- case owner for a version sent before teletour.v2), and only to a reviewer holding an
-- active grant on a fully approved TeleTour version.
CREATE FUNCTION delegated_bind_scope(p_tour uuid)
 RETURNS TABLE(case_id uuid, tenant_id uuid, actor_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.case_id,s.tenant_id,coalesce(t.submitted_by,c.owner_id)
  FROM public.snapshots s JOIN public.cases c ON c.id=s.case_id AND c.tenant_id=s.tenant_id
  LEFT JOIN public.teletour_submissions t ON t.snapshot_id=s.id
 WHERE s.id=p_tour AND s.purpose='teletour'
  AND EXISTS(SELECT 1 FROM public.review_grants g WHERE g.snapshot_id=s.id AND g.active
   AND g.reviewer_id::text=current_setting('app.user_id',true)
   AND g.reviewer_tenant_id::text=current_setting('app.tenant_id',true))
  AND (SELECT count(DISTINCT d.stage) FROM public.decisions d WHERE d.snapshot_id=s.id
   AND d.outcome='DEMO_APPROVED')=2 $$;
REVOKE ALL ON FUNCTION delegated_bind_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delegated_bind_scope(uuid) TO etravel_runtime;
