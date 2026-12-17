-- 085: Which daily travel-plan fields a TeleTour needs (ADR-100; data-input review M4,
-- 13 December 2026; Vily asked for wave 2 on 17 December 2026). Every day needed four
-- typed fields (route, meals, stay, shopping), so a 7-day tour was 28 fields and "Shopping"
-- had to be typed as "None". Route and accommodation stay required on every day; whether
-- meals and shopping are required is now part of the TeleTour review policy in Admin
-- Settings (four-eyes, migration 071 lifecycle). Defaults: both optional.
-- The runtime role still only reads the table. A submission is checked under the rule in
-- force when it is sent; approval checks only the fixed route and accommodation rule, so a
-- later change to the policy never blocks a version already sent.
-- Rollback: restore migration 071's setting_apply_teletour_policy and drop the two columns.

ALTER TABLE teletour_review_policies
 ADD COLUMN require_meals boolean NOT NULL DEFAULT false,
 ADD COLUMN require_shopping boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION setting_apply_teletour_policy() RETURNS trigger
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
 -- Versions approved before this migration have no day-field flags: they mean optional.
 IF (NEW.body ? 'requireMeals' AND jsonb_typeof(NEW.body->'requireMeals')<>'boolean')
    OR (NEW.body ? 'requireShopping' AND jsonb_typeof(NEW.body->'requireShopping')<>'boolean') THEN
  RAISE EXCEPTION 'Required day fields must be true or false';
 END IF;
 UPDATE public.teletour_review_policies
  SET stage_order=NEW.body->>'stageOrder',
      tourism_sla_hours=(NEW.body->>'tourismSlaHours')::integer,
      security_sla_hours=(NEW.body->>'securitySlaHours')::integer,
      passport_margin_days=(NEW.body->>'passportMarginDays')::integer,
      insurance_gate=NEW.body->>'insuranceGate',
      require_meals=COALESCE((NEW.body->>'requireMeals')::boolean,false),
      require_shopping=COALESCE((NEW.body->>'requireShopping')::boolean,false),
      updated_at=now()
  WHERE id='default';
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION setting_apply_teletour_policy() FROM PUBLIC;
