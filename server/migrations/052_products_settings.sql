-- Admin Settings, step 4 (ADR-063): products, rates and commission, and emergency numbers.
--
-- The `products` section (setting_versions, migration 049; four-eyes) replaces the proposed
-- workbook packages and rate bands in shared/products.ts and the demonstration agency
-- commission rate; the server prices every quote from the approved version. The new
-- `emergency_numbers` section replaces shared/emergencyNumbers.ts for the traveller wallet
-- and SOS list. Until a version is approved the API serves the code defaults, so nothing
-- changes for a fresh database.

-- 1. A new section name. The section CHECK is the one that lists the sections without the
--    four-eyes columns; the four-eyes CHECK (contacts only self-publish) is unchanged.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.setting_versions'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%signin_providers%'
    AND pg_get_constraintdef(oid) NOT LIKE '%decided_by%' LOOP
  EXECUTE format('ALTER TABLE public.setting_versions DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE setting_versions ADD CONSTRAINT setting_versions_section_check
 CHECK(section IN ('contacts','signin_providers','insurer_partners','products','emergency_numbers'));

-- 2. Products and emergency numbers are public data (package names, rate bands, benefit
--    summaries; public emergency numbers), served signed-out like contacts.
CREATE OR REPLACE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section
  AND p_section IN ('contacts','insurer_partners','products','emergency_numbers') $$;

-- 3. Product ids that quotes already carry, across tenants (quotes RLS hides other tenants),
--    so a new products version cannot drop one. Ids only, for operations members only.
CREATE FUNCTION operations_products_in_use() RETURNS TABLE(product_id text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT q.product_id FROM public.quotes q
 WHERE public.actor_operations_role() IS NOT NULL $$;
REVOKE ALL ON FUNCTION operations_products_in_use() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_products_in_use() TO etravel_runtime;
