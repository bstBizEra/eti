-- 090: sealing-key rotation may re-seal immutable rows (ADR-105, audit finding B1).
--
-- Sealed columns (case and snapshot payloads, messages, notes, sign-in destinations, setting
-- secrets...) hold AES-256-GCM values with a key-version prefix (`v1:`, `v2:`...). Moving them
-- to a new key means rewriting the ciphertext, but most of these rows are immutable records
-- (snapshots, decisions, messages) whose triggers refuse every UPDATE.
--
-- reseal_permitted() lets exactly one kind of UPDATE through those guards: the rotation tool
-- (scripts/seal-rotate.ts), connected as the table owner without SET ROLE, names the one column
-- it rewrites in `etravel.reseal_column`; every other column must stay identical and the new
-- value must carry a key-version prefix. The application never meets these conditions: it runs
-- every transaction as etravel_runtime (SET LOCAL ROLE), which owns no table, and a production
-- login must not own tables either (Database.verifyRole). Plaintext never changes, so content
-- hashes, snapshot hashes and approvals stay valid.
--
-- Rollback: CREATE OR REPLACE immutable_record() with the 001 body, saved_people_guard() with
-- the 020 body and setting_secret_guard() with the 050 body, then DROP FUNCTION
-- reseal_permitted(oid,jsonb,jsonb). Values already re-sealed stay readable while their key
-- version is configured (DATA_SEAL_KEYS).
CREATE FUNCTION reseal_permitted(rel oid, o jsonb, n jsonb) RETURNS boolean
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE
 col text := nullif(current_setting('etravel.reseal_column',true),'');
BEGIN
 IF col IS NULL OR NOT (o ? col) OR current_user <> session_user THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=rel AND pg_get_userbyid(c.relowner)=current_user)
 THEN RETURN false; END IF;
 RETURN (o - col) = (n - col)
  AND jsonb_typeof(n -> col) = 'string'
  AND (n ->> col) ~ '^v[1-9][0-9]{0,2}:[A-Za-z0-9+/]+={0,2}$';
END $$;
-- EXECUTE stays with PUBLIC: the runtime role reaches it through immutable_record() (an
-- invoker function) and always gets false, because it is not the session user.

CREATE OR REPLACE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND public.reseal_permitted(TG_RELID, to_jsonb(OLD), to_jsonb(NEW)) THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Immutable record';
END $$;

CREATE OR REPLACE FUNCTION saved_people_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF public.reseal_permitted(TG_RELID, to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.owner_id,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.owner_id,OLD.created_at) THEN
  RAISE EXCEPTION 'Saved person identity is immutable';
 END IF;
 IF OLD.claimed_at IS NOT NULL AND (NEW.claimed_by,NEW.claimed_at)
    IS DISTINCT FROM (OLD.claimed_by,OLD.claimed_at) THEN
  RAISE EXCEPTION 'A recorded claim cannot be changed';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION setting_secret_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 v record;
BEGIN
 -- Inside this security definer current_user is the table owner; the session user equals it
 -- only for the rotation tool's owner connection, never for the application login.
 IF TG_OP='UPDATE' AND public.reseal_permitted(TG_RELID, to_jsonb(OLD), to_jsonb(NEW)) THEN
  RETURN NEW;
 END IF;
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
