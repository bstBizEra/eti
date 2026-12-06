-- Admin Settings, step 5 (ADR-063): the government dashboard disclosure policy.
--
-- Migration 053 keeps the policy in the one-row table gov_dashboard_policy (min_cell,
-- months_shown) and the gov dashboard reads it there. The `gov_dashboard_policy` section of
-- setting_versions (migration 049 lifecycle, four-eyes: the author never decides) is how an
-- operations admin changes it. Approving a version writes the row in the same transaction, so
-- the dashboard and the approved version cannot disagree. The runtime role still cannot write
-- the table directly; the bounds are the table's own CHECKs (3-50 and 3-24).

-- 1. A new section name (the CHECK that lists sections without the four-eyes columns).
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.setting_versions'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%signin_providers%'
    AND pg_get_constraintdef(oid) NOT LIKE '%decided_by%' LOOP
  EXECUTE format('ALTER TABLE public.setting_versions DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE setting_versions ADD CONSTRAINT setting_versions_section_check
 CHECK(section IN ('contacts','signin_providers','insurer_partners','products','emergency_numbers',
  'gov_dashboard_policy'));

-- 2. Approval of the publisher's version applies it. Runs after the guard trigger, which has
--    already checked that a second admin or finance member decided it.
CREATE FUNCTION setting_apply_gov_dashboard_policy() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.rules_publisher p WHERE p.tenant_id=NEW.tenant_id) THEN
  RETURN NULL;
 END IF;
 IF jsonb_typeof(NEW.body->'minCell')<>'number' OR jsonb_typeof(NEW.body->'monthsShown')<>'number' THEN
  RAISE EXCEPTION 'The dashboard policy needs whole numbers for minCell and monthsShown';
 END IF;
 UPDATE public.gov_dashboard_policy
  SET min_cell=(NEW.body->>'minCell')::integer,
      months_shown=(NEW.body->>'monthsShown')::integer,
      updated_at=now()
  WHERE id;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION setting_apply_gov_dashboard_policy() FROM PUBLIC;
CREATE TRIGGER setting_versions_apply_gov_policy
 AFTER UPDATE OF status ON setting_versions FOR EACH ROW
 WHEN (NEW.section='gov_dashboard_policy' AND NEW.status='approved' AND OLD.status='submitted')
 EXECUTE FUNCTION setting_apply_gov_dashboard_policy();

