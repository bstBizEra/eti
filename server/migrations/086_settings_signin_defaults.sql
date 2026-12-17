-- 086: One-time-code sign-in defaults for the sign-in screen (ADR-101; data-input review M5,
-- 13 December 2026; Vily asked for wave 2 on 17 December 2026). The approved "Social sign-in
-- providers" section (four-eyes, migration 049 lifecycle) may now hold the channel selected
-- first and the phone dial code (default +856). The sign-in screen is signed out, and that
-- section is not served by settings_public, so this function returns only those two values,
-- never client IDs or anything else in the body. Each value is checked again here, so a body
-- that bypassed the API cannot put text on the screen.
-- Rollback: DROP FUNCTION settings_signin_defaults(); the API then uses email and +856.

CREATE FUNCTION settings_signin_defaults()
 RETURNS TABLE(otp_default_channel text, phone_country_code text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN v.body->>'otpDefaultChannel' IN ('email','sms')
             THEN v.body->>'otpDefaultChannel' END,
        CASE WHEN v.body->>'phoneCountryCode' ~ '^\+[1-9][0-9]{0,3}$'
             THEN v.body->>'phoneCountryCode' END
 FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section='signin_providers' $$;
