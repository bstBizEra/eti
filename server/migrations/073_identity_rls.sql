-- Row-level security on the identity tables (ADR-087; Wave 1 of the 13 December next plan,
-- Vily chose "Start Wave 1, security first", 12 December 2026). Until now `users`,
-- `organisations` and `sessions` had no RLS: any runtime query, with or without a signed-in
-- context, could read every user's issuer subject, every organisation and every session row
-- (CSRF secret, expiry, owner). Only an application-level guard stood in the way.
--
-- After this migration:
-- * sessions: the runtime role sees and changes only the signed-in user's own rows. The steps
--   that run before anyone is known (look a token up, check a fresh sign-in, end a session,
--   purge expired rows) go through the narrow definer functions below, which take the token's
--   SHA-256 and return only what the caller needs.
-- * users: rows are readable only inside a signed-in context (actor names on audit trails,
--   support threads and approvals still resolve for staff and travellers alike). The issuer
--   subject is no longer readable by the runtime role at all; sign-in matches it inside a
--   definer function. The runtime role may insert only admin invites ('etravel-invite') and no
--   longer updates sign-in times itself.
-- * organisations: readable only inside a signed-in context. All writes already go through
--   definer functions.
-- Definer functions run as the table owner and are unaffected; the runtime role stays
-- NOBYPASSRLS. Rollback: drop the policies, disable RLS on the three tables, restore the
-- grants from 001 and 042 and redeploy the previous API (it queries the tables directly).

-- Sessions ---------------------------------------------------------------------------------
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY sessions_own ON sessions FOR ALL
 USING (user_id::text=current_setting('app.user_id',true))
 WITH CHECK (user_id::text=current_setting('app.user_id',true));

-- Looks a session up by the SHA-256 of its token, before any user context exists. Returns the
-- owner, CSRF secret (compared by the API, web only), kind, display name and whether it is
-- still live. Nothing else of the row or user.
CREATE FUNCTION auth_session_lookup(p_token_hash text, p_kind text)
 RETURNS TABLE(user_id uuid, csrf text, kind text, name text, active boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.user_id,s.csrf,s.kind,u.name,s.expires_at>now()
 FROM public.sessions s JOIN public.users u ON u.id=s.user_id
 WHERE s.token_hash=p_token_hash AND s.kind=p_kind $$;

-- True when a live web session was created by a sign-in under p_seconds ago (ADR-055).
CREATE FUNCTION auth_session_fresh(p_token_hash text, p_seconds integer) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce((SELECT s.authenticated_at>now()-make_interval(secs=>p_seconds)
  FROM public.sessions s WHERE s.token_hash=p_token_hash AND s.kind='web'
  AND s.expires_at>now()),false) $$;

-- Ends one session by its token hash (sign-out). The 067 audit trigger still records a native
-- revocation.
CREATE FUNCTION auth_session_end(p_token_hash text, p_kind text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DELETE FROM public.sessions WHERE token_hash=p_token_hash AND kind=p_kind $$;

-- Housekeeping: deletes expired sessions of every user (the policy limits the runtime role to
-- its own rows).
CREATE FUNCTION auth_sessions_purge() RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DELETE FROM public.sessions WHERE expires_at<now() $$;

REVOKE ALL ON FUNCTION auth_session_lookup(text,text), auth_session_fresh(text,integer),
 auth_session_end(text,text), auth_sessions_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_session_lookup(text,text), auth_session_fresh(text,integer),
 auth_session_end(text,text), auth_sessions_purge() TO etravel_runtime;

-- Users ------------------------------------------------------------------------------------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_signed_in ON users FOR SELECT
 USING (current_setting('app.user_id',true)<>'');
-- Admin invites only (ADR-051); staff and traveller sign-ins create users in definer functions.
CREATE POLICY users_invite ON users FOR INSERT
 WITH CHECK (issuer='etravel-invite' AND current_setting('app.user_id',true)<>'');

REVOKE SELECT, UPDATE ON users FROM etravel_runtime;
GRANT SELECT(id, issuer, name, first_signin_at, last_signin_at) ON users TO etravel_runtime;

-- Staff broker sign-in (ADR-016/050): creates the user on first sign-in, records the sign-in
-- time (ADR-051 pending access list) and returns the user id. Internal issuers are refused so
-- a broker can never claim a one-time-code, invite or development identity.
CREATE FUNCTION auth_oidc_user(p_id uuid, p_issuer text, p_subject text, p_name text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE found uuid;
BEGIN
 IF p_issuer IN ('etravel-otp','etravel-invite','local-development') OR btrim(p_issuer)=''
  OR btrim(p_subject)='' THEN
  RAISE EXCEPTION 'OIDC_ISSUER';
 END IF;
 INSERT INTO public.users(id,issuer,subject,name,first_signin_at,last_signin_at)
  VALUES(p_id,p_issuer,p_subject,left(p_name,160),now(),now())
  ON CONFLICT(issuer,subject) DO UPDATE SET last_signin_at=now()
  RETURNING id INTO found;
 RETURN found;
END $$;

-- Development sign-in (local only; the API answers 404 unless DEV_LOGIN is on). No
-- local-development users exist outside a synthetic database.
CREATE FUNCTION auth_development_actors() RETURNS TABLE(id uuid, name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT u.id,u.name FROM public.users u WHERE u.issuer='local-development' ORDER BY u.subject $$;

REVOKE ALL ON FUNCTION auth_oidc_user(uuid,text,text,text), auth_development_actors()
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_oidc_user(uuid,text,text,text), auth_development_actors()
 TO etravel_runtime;

-- Organisations ----------------------------------------------------------------------------
ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisations_signed_in ON organisations FOR SELECT
 USING (current_setting('app.user_id',true)<>'');
