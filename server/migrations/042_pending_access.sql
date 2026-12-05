-- Pending access for broker sign-ins (ADR-051). Staff and partner people sign in through the
-- configured OIDC issuer; the first sign-in creates an eTI user with no membership, and
-- /api/v1/me answers 403 NO_MEMBERSHIP. Operations admins can now see those people and give
-- one of them a staff or finance membership through operations_invite_member (migration 027).
-- Admin still needs the four-eyes request flow (ADR-033). No flag, RLS policy or audit CHECK
-- changes here; admin_audit_events keeps (member|role|pii|rules|sos|support).

-- Sign-in times for the console. NULL for users created before this migration and for
-- accounts that never signed in through OIDC (seeded, invited, one-time-code travellers).
ALTER TABLE users ADD COLUMN first_signin_at timestamptz, ADD COLUMN last_signin_at timestamptz;
-- The OIDC callback stamps last_signin_at on a repeat sign-in (ON CONFLICT DO UPDATE). The
-- runtime role gets this one column only; it still cannot change issuer, subject or name.
GRANT UPDATE(last_signin_at) ON users TO etravel_runtime;

-- People who signed in through `p_issuer` (the configured broker, passed by the API, never by
-- a client) and hold no membership row anywhere, active or revoked. Only what an admin needs:
-- id, display name and sign-in times; never the issuer subject. Empty unless the actor is an
-- active operations admin in the selected tenant. Memberships RLS would hide other tenants'
-- rows from the admin, so this reads them as the function owner and returns no tenant detail.
CREATE FUNCTION operations_pending_access(p_issuer text)
 RETURNS TABLE(user_id uuid, name text, first_signin_at timestamptz, last_signin_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT u.id,u.name,u.first_signin_at,u.last_signin_at FROM public.users u
 WHERE public.actor_operations_role()='admin' AND u.issuer=p_issuer
  AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=u.id)
 ORDER BY u.last_signin_at DESC NULLS LAST,u.id LIMIT 200 $$;

-- Where one user stands for a grant: 'unknown' (no such user), 'not_oidc' (not created by a
-- `p_issuer` sign-in), 'pending' (no membership anywhere) or 'member' (holds one somewhere).
-- NULL unless the actor is an active operations admin in the selected tenant.
CREATE FUNCTION operations_access_status(p_user uuid, p_issuer text) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE
  WHEN public.actor_operations_role() IS DISTINCT FROM 'admin' THEN NULL
  WHEN NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN 'unknown'
  WHEN NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND issuer=p_issuer) THEN 'not_oidc'
  WHEN EXISTS(SELECT 1 FROM public.memberships WHERE user_id=p_user) THEN 'member'
  ELSE 'pending' END $$;

REVOKE ALL ON FUNCTION operations_pending_access(text), operations_access_status(uuid,text)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_pending_access(text), operations_access_status(uuid,text)
 TO etravel_runtime;
