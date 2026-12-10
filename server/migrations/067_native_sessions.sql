-- Native traveller app sessions (ADR-080). The web keeps its HttpOnly cookie plus CSRF token;
-- the native app sends the same kind of opaque session token as `Authorization: Bearer`. Both
-- live in `sessions`, stored only as the SHA-256 of the token. `kind` keeps them apart: the API
-- looks a cookie up only among web sessions and a bearer token only among native sessions, so a
-- web cookie never works as a bearer token and a native token never works as a cookie.
-- Existing rows and code that inserts without a kind stay web sessions.
ALTER TABLE sessions ADD COLUMN kind text NOT NULL DEFAULT 'web' CHECK(kind IN ('web','native'));
-- A native session comes from a real sign-in and lasts at most 30 days from it; nothing can
-- extend it past that (no refresh yet: the traveller signs in again).
ALTER TABLE sessions ADD CONSTRAINT sessions_native_lifetime CHECK(kind='web' OR
 (authenticated_at IS NOT NULL AND expires_at <= authenticated_at + interval '30 days'));

-- Travellers only: an active 'customer' membership, no active membership in any other role and
-- at least one identity row (only traveller sign-in and the one-time code create those; staff,
-- partner and development users have none). Not granted to the runtime role.
CREATE FUNCTION native_session_eligible(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_user AND m.active
   AND m.role='customer')
  AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_user AND m.active
   AND m.role<>'customer')
  AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=p_user) $$;
REVOKE ALL ON FUNCTION native_session_eligible(uuid) FROM PUBLIC;

-- Audit of native sessions: opened by a sign-in, revoked by sign-out. User, action and time
-- only; never a token or its hash. Written only by the triggers below; a user reads their own.
CREATE TABLE native_session_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action IN ('native.session_opened','native.session_revoked')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX native_session_events_user ON native_session_events(user_id,created_at DESC);
CREATE TRIGGER native_session_events_immutable BEFORE UPDATE OR DELETE ON native_session_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER native_session_events_no_truncate BEFORE TRUNCATE ON native_session_events
 FOR EACH STATEMENT EXECUTE FUNCTION immutable_record();
ALTER TABLE native_session_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY native_session_events_own ON native_session_events FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true));
GRANT SELECT ON native_session_events TO etravel_runtime;

-- The runtime role may insert and delete sessions, so the database itself refuses a native
-- session for anyone but a traveller, refuses turning a session into another kind or user, and
-- records every native open and every revocation of a live native session. Deleting expired
-- rows (housekeeping) records nothing.
CREATE FUNCTION sessions_native_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.kind<>OLD.kind OR NEW.user_id<>OLD.user_id OR NEW.token_hash<>OLD.token_hash THEN
   RAISE EXCEPTION 'SESSION_IMMUTABLE';
  END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.kind='native' AND NOT public.native_session_eligible(NEW.user_id) THEN
   RAISE EXCEPTION 'NOT_TRAVELLER';
  END IF;
  RETURN NEW;
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER sessions_native_guard BEFORE INSERT OR UPDATE ON sessions
 FOR EACH ROW EXECUTE FUNCTION sessions_native_guard();

CREATE FUNCTION sessions_native_audit() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' AND NEW.kind='native' THEN
  INSERT INTO public.native_session_events(user_id,action) VALUES(NEW.user_id,'native.session_opened');
 ELSIF TG_OP='DELETE' AND OLD.kind='native' AND OLD.expires_at>now() THEN
  INSERT INTO public.native_session_events(user_id,action) VALUES(OLD.user_id,'native.session_revoked');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER sessions_native_audit AFTER INSERT OR DELETE ON sessions
 FOR EACH ROW EXECUTE FUNCTION sessions_native_audit();
