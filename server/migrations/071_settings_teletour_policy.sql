-- 071: TeleTour review policy in Admin Settings (ADR-084; owner decision 12 December 2026,
-- Vily approved plan B). Migration 030 seeded the one-row table teletour_review_policies
-- (stage order, Tourism and Public Security response targets, passport margin, insurance
-- gate) with no screen to change it. The `teletour_review_policy` section of setting_versions
-- (migration 049 lifecycle, four-eyes) now changes it: approving a version writes the row in
-- the same transaction, as migration 057 does for the government dashboard policy. Every
-- submission already copies the order and targets when it is sent (migration 030), so a
-- change never moves an open review. The row keeps decision_status PENDING_ADR_004: this is
-- configuration, not the ministries' decision. The runtime role still cannot write the table.
-- Rollback: drop the trigger and function; the row keeps the last approved values.

-- 1. A new section name. The list also names service_times (migration 070, ADR-083), so the
--    order in which the two migrations reach a database does not matter.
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
  'gov_dashboard_policy','exchange_rates','service_times','teletour_review_policy'));

-- 2. Approval of the publisher's version applies it (after the guard trigger has checked the
--    second approver). The table CHECKs bound every value.
CREATE FUNCTION setting_apply_teletour_policy() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.rules_publisher p WHERE p.tenant_id=NEW.tenant_id) THEN
  RETURN NULL;
 END IF;
 IF jsonb_typeof(NEW.body->'tourismSlaHours')<>'number'
    OR jsonb_typeof(NEW.body->'securitySlaHours')<>'number'
    OR jsonb_typeof(NEW.body->'passportMarginDays')<>'number'
    OR jsonb_typeof(NEW.body->'stageOrder')<>'string'
    OR jsonb_typeof(NEW.body->'insuranceGate')<>'string' THEN
  RAISE EXCEPTION 'The TeleTour review policy needs every field';
 END IF;
 UPDATE public.teletour_review_policies
  SET stage_order=NEW.body->>'stageOrder',
      tourism_sla_hours=(NEW.body->>'tourismSlaHours')::integer,
      security_sla_hours=(NEW.body->>'securitySlaHours')::integer,
      passport_margin_days=(NEW.body->>'passportMarginDays')::integer,
      insurance_gate=NEW.body->>'insuranceGate',
      updated_at=now()
  WHERE id='default';
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION setting_apply_teletour_policy() FROM PUBLIC;
CREATE TRIGGER setting_versions_apply_teletour_policy
 AFTER UPDATE OF status ON setting_versions FOR EACH ROW
 WHEN (NEW.section='teletour_review_policy' AND NEW.status='approved' AND OLD.status='submitted')
 EXECUTE FUNCTION setting_apply_teletour_policy();
