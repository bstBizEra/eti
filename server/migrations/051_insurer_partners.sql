-- Admin Settings, step 3 (ADR-062): insurer partners, their logos and "create portal".
--
-- The `insurer_partners` section (setting_versions, migration 049; four-eyes) replaces the
-- hardcoded placeholder insurers A-E (shared/products.ts, platform demoInsurerTenants). Each
-- entry names the brand id quotes carry, the insurer tenant (organisation) that answers its
-- tasks, claims, refunds and settlements, public contacts, a logo, the partner agreement
-- status, refund and claim terms summaries and a data protection contact. Until a version is
-- approved the API serves the synthetic A-E defaults, so nothing changes for a fresh database.

-- 1. Quotes may carry any brand id the approved directory names; the API checks the brand is
--    an active partner before it quotes or takes payment. Migration 007 allowed demo-a..e only.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.quotes'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%insurer_id%' LOOP
  EXECUTE format('ALTER TABLE public.quotes DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE quotes ADD CONSTRAINT quotes_insurer_id_format
 CHECK(insurer_id ~ '^[a-z0-9][a-z0-9_-]{1,39}$');

-- 2. The approved insurer directory is public data (names, logos, hotlines, terms), served to
--    every role and signed out through settings_public, now listing two sections.
CREATE OR REPLACE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section
  AND p_section IN ('contacts','insurer_partners') $$;

-- 3. Logos and other small public images used by settings. Content-addressed (sha256 of the
--    bytes, computed by the API after checking PNG, JPEG or WebP magic bytes), append-only.
--    Operations admins upload; operations members read; anyone reads a publisher asset
--    through setting_asset() (the public GET). No SVG: it can carry script.
CREATE TABLE setting_assets (
 sha256 text PRIMARY KEY CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 32 AND 153600),
 created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER setting_assets_immutable BEFORE UPDATE OR DELETE ON setting_assets
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE setting_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY setting_assets_read ON setting_assets FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role() IS NOT NULL);
CREATE POLICY setting_assets_insert ON setting_assets FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin'
 AND created_by::text=current_setting('app.user_id',true));
GRANT SELECT, INSERT ON setting_assets TO etravel_runtime;

CREATE FUNCTION setting_asset(p_sha text) RETURNS TABLE(mime text, bytes bytea)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT a.mime,a.bytes FROM public.setting_assets a
 JOIN public.rules_publisher p ON p.tenant_id=a.tenant_id WHERE a.sha256=p_sha $$;
REVOKE ALL ON FUNCTION setting_asset(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION setting_asset(text) TO etravel_runtime;

-- 4. Insurer organisations an operations member may route a brand to. Organisation RLS hides
--    other tenants, so this reads them as the owner; NULL rows unless the actor is operations.
CREATE FUNCTION operations_insurer_organisations()
 RETURNS TABLE(id uuid, name text, members integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT o.id,o.name,(SELECT count(*)::integer FROM public.memberships m
   WHERE m.tenant_id=o.id AND m.active AND m.role='insurer')
 FROM public.organisations o
 WHERE o.kind='insurer' AND public.actor_operations_role() IS NOT NULL
 ORDER BY o.name,o.id $$;

-- Brand ids that quotes already carry, across tenants (quotes RLS hides other tenants), so a
-- new directory version cannot drop a brand that existing policies, claims and refunds route
-- by. Ids only, for operations members only.
CREATE FUNCTION operations_insurer_brands_in_use() RETURNS TABLE(insurer_id text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT q.insurer_id FROM public.quotes q
 WHERE q.insurer_id<>'legacy_demo' AND public.actor_operations_role() IS NOT NULL $$;

-- "Create portal": a new insurer organisation (tenant) for a partner being onboarded. Admin
-- only. The API records the audit event and puts the new id into the admin's draft; the
-- brand routes to it only once a second person approves that draft.
CREATE FUNCTION operations_create_insurer_portal(p_id uuid, p_name text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only an operations admin can create an insurer portal';
 END IF;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 120 THEN
  RAISE EXCEPTION 'An insurer portal needs a name of 2 to 120 characters';
 END IF;
 INSERT INTO public.organisations(id,name,kind) VALUES(p_id,btrim(p_name),'insurer');
 RETURN p_id;
END $$;

-- Gives a person who signed in through the broker and holds no membership anywhere (pending
-- access, migration 042) the insurer role in one insurer portal. Admin only; never an
-- operations, agency or hospital tenant; the API audits it as member.insurer_granted.
CREATE FUNCTION operations_grant_insurer_access(p_user uuid, p_tenant uuid, p_issuer text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only an operations admin can grant insurer access';
 END IF;
 IF public.operations_access_status(p_user,p_issuer) IS DISTINCT FROM 'pending' THEN
  RAISE EXCEPTION 'Only a pending person can be given insurer access';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organisations o WHERE o.id=p_tenant AND o.kind='insurer') THEN
  RAISE EXCEPTION 'Choose an insurer portal';
 END IF;
 INSERT INTO public.memberships(user_id,tenant_id,role) VALUES(p_user,p_tenant,'insurer');
END $$;
REVOKE ALL ON FUNCTION operations_insurer_organisations(), operations_insurer_brands_in_use(),
 operations_create_insurer_portal(uuid,text), operations_grant_insurer_access(uuid,uuid,text)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_insurer_organisations(), operations_insurer_brands_in_use(),
 operations_create_insurer_portal(uuid,text), operations_grant_insurer_access(uuid,uuid,text)
 TO etravel_runtime;
