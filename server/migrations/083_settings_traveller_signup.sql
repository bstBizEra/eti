-- Decision D-B (15 December 2026, test finding N1): traveller self-registration
-- (feature flag `traveller.signin`, ADR-025) is switched in Settings, in the sign-in section,
-- instead of by a database edit. Like every setting version it needs a second administrator
-- (the setting_versions guard), and setting_versions keeps who proposed and who approved.
-- Approving the publisher's version applies the switch. A version from before this decision
-- has no travellerSignup field and leaves the flag as it is.
CREATE FUNCTION setting_apply_traveller_signup() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.rules_publisher p WHERE p.tenant_id=NEW.tenant_id) THEN
  RETURN NULL;
 END IF;
 IF jsonb_typeof(NEW.body->'travellerSignup') IS DISTINCT FROM 'boolean' THEN
  RETURN NULL;
 END IF;
 UPDATE public.feature_flags
  SET default_enabled=(NEW.body->>'travellerSignup')::boolean, updated_at=now()
  WHERE key='traveller.signin';
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION setting_apply_traveller_signup() FROM PUBLIC;
CREATE TRIGGER setting_versions_apply_traveller_signup
 AFTER UPDATE OF status ON setting_versions FOR EACH ROW
 WHEN (NEW.section='signin_providers' AND NEW.status='approved' AND OLD.status='submitted')
 EXECUTE FUNCTION setting_apply_traveller_signup();
