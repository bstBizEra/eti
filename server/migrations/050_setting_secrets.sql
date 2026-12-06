-- Admin Settings, step 2 (ADR-061): social sign-in provider settings with write-only secrets.
-- The `signin_providers` section (setting_versions, migration 049) holds the non-secret
-- client IDs; each provider's client secret lives here, AES-256-GCM encrypted by the API with
-- DATA_ENCRYPTION_KEY (AAD `setting-secret:<tenant>:<name>`), attached to one version.
--
-- Write-only: the runtime role may insert, replace and delete a secret on a draft it wrote,
-- and may read WHICH secrets are set and when, but never the ciphertext (column grants).
-- Only the operations identity (table owner) reads ciphertext, in the sync command that hands
-- approved values to the traveller sign-in broker (scripts/settings-sync-social.ts). Secrets
-- of a submitted, approved, rejected or retired version are frozen with it.
CREATE TABLE setting_secrets (
 version_id uuid NOT NULL REFERENCES setting_versions(id),
 name text NOT NULL CHECK(name ~ '^[a-z][a-z0-9_]{1,30}\.[a-z][a-z_]{1,30}$'),
 cipher text NOT NULL CHECK(length(cipher) BETWEEN 40 AND 4000),
 set_by uuid NOT NULL REFERENCES users(id),
 set_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(version_id,name)
);

-- A secret changes only while its version is a draft, and only by that draft's author (an
-- operations admin). Copies into a new draft (copy_setting_secrets) pass the same check
-- because the new draft's author is the actor; a copy keeps who set the secret and when,
-- which the guard accepts only when an identical row (same cipher) already exists. The guard
-- is a security definer so it can make that comparison; the runtime role never reads cipher.
CREATE FUNCTION setting_secret_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 v record;
BEGIN
 SELECT status,created_by INTO v FROM public.setting_versions
  WHERE id=coalesce(NEW.version_id,OLD.version_id);
 IF v.status IS DISTINCT FROM 'draft' THEN
  RAISE EXCEPTION 'Secrets change only on a draft setting version';
 END IF;
 IF actor IS DISTINCT FROM v.created_by OR public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only the author of the draft changes its secrets';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND (NEW.version_id,NEW.name) IS DISTINCT FROM (OLD.version_id,OLD.name) THEN
  RAISE EXCEPTION 'Secret identity is immutable';
 END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM public.setting_secrets s
     WHERE s.name=NEW.name AND s.cipher=NEW.cipher AND s.set_by=NEW.set_by
      AND s.set_at=NEW.set_at AND s.version_id<>NEW.version_id) THEN
  RETURN NEW;
 END IF;
 NEW.set_by := actor;
 NEW.set_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER setting_secrets_guard BEFORE INSERT OR UPDATE OR DELETE ON setting_secrets
 FOR EACH ROW EXECUTE FUNCTION setting_secret_guard();

ALTER TABLE setting_secrets ENABLE ROW LEVEL SECURITY;
CREATE POLICY setting_secrets_ops ON setting_secrets FOR ALL USING(
 actor_operations_role() IS NOT NULL AND EXISTS(SELECT 1 FROM setting_versions v
  WHERE v.id=setting_secrets.version_id
   AND v.tenant_id::text=current_setting('app.tenant_id',true)))
 WITH CHECK(actor_operations_role()='admin' AND EXISTS(SELECT 1 FROM setting_versions v
  WHERE v.id=setting_secrets.version_id
   AND v.tenant_id::text=current_setting('app.tenant_id',true)));
-- No SELECT on `cipher`: the API can tell that a secret is set, never what it is.
GRANT SELECT(version_id,name,set_by,set_at) ON setting_secrets TO etravel_runtime;
GRANT INSERT(version_id,name,cipher,set_by) ON setting_secrets TO etravel_runtime;
GRANT UPDATE(cipher,set_by) ON setting_secrets TO etravel_runtime;
GRANT DELETE ON setting_secrets TO etravel_runtime;

-- Carries the secrets of one version into a new draft of the same section, without the
-- runtime role ever reading the ciphertext. The AAD names the tenant and secret, not the
-- version, so a copied cipher still decrypts. Both versions must be the actor's tenant's.
CREATE FUNCTION copy_setting_secrets(p_from uuid, p_to uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 a record; b record; n integer;
BEGIN
 SELECT tenant_id,section INTO a FROM public.setting_versions WHERE id=p_from;
 SELECT tenant_id,section,status,created_by INTO b FROM public.setting_versions WHERE id=p_to;
 IF a.tenant_id IS NULL OR b.tenant_id IS NULL
    OR a.tenant_id::text<>current_setting('app.tenant_id',true)
    OR b.tenant_id<>a.tenant_id OR b.section<>a.section
    OR b.status<>'draft'
    OR b.created_by::text<>current_setting('app.user_id',true)
    OR public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Secrets can only be copied into your own draft of the same section';
 END IF;
 INSERT INTO public.setting_secrets(version_id,name,cipher,set_by,set_at)
  SELECT p_to,s.name,s.cipher,s.set_by,s.set_at FROM public.setting_secrets s
  WHERE s.version_id=p_from;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION copy_setting_secrets(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION copy_setting_secrets(uuid,uuid) TO etravel_runtime;
