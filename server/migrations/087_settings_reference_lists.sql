-- 087: Reference lists in Admin Settings (ADR-102; data-input review L4, L7, L8, 13 December
-- 2026; Vily said "Go" for the Settings lists batch on 18 December 2026, Vientiane). The
-- payout banks a traveller picks for a claim, the nationalities listed first in every country
-- picker, and the reasons an insurer picks when it declines or part-approves a claim move
-- from code (or free text) into a versioned, four-eyes section. They are public reference
-- data with no personal or secret value, so settings_public serves them signed out, like the
-- products and service times. Nothing already stored changes: a claim keeps the bank name and
-- decision reason text it was saved with.
-- Rollback: rebuild the CHECK and settings_public without 'reference_lists' (migration 071
-- and 070 shapes) after retiring its versions; the screens then use the code defaults.

-- 1. A new section name (same CHECK shape migrations 070 and 071 rebuilt).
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
  'gov_dashboard_policy','exchange_rates','service_times','teletour_review_policy',
  'reference_lists'));

-- 2. Served signed out, like the other public reference sections.
CREATE OR REPLACE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section
  AND p_section IN ('contacts','insurer_partners','products','emergency_numbers','exchange_rates',
   'service_times','reference_lists') $$;
