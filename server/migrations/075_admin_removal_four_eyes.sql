-- Four-eyes for removing an admin (ADR-091; 13 December 2026 retest finding S2, Vily asked
-- to "Fix S2 now"). Migration 027 asked a second admin only before someone BECOMES an admin:
-- one admin could still demote or revoke every other admin alone, become the sole admin and
-- so end four-eyes for Settings, Rules and admin grants.
--
-- Now an active admin loses the admin role (demoted to staff or finance) or access (revoked)
-- only through an approved request of action REMOVE, decided by an admin who did not ask for
-- it. The target may decide their own removal: agreeing to step down is the second pair of
-- eyes, and it lets a two-admin team hand over. The last active admin of an operations
-- organisation is never removed. Break-glass for a lost or hostile last admin stays outside
-- the application (a migrator-run change with its own evidence).
-- Rollback: restore operations_set_member and admin_role_request_guard from migration 027,
-- then drop the REMOVE rows' columns (decided REMOVE rows stay as history until then).

ALTER TABLE admin_role_requests
 ADD COLUMN action text NOT NULL DEFAULT 'GRANT' CHECK (action IN ('GRANT','REMOVE')),
 ADD COLUMN remove_to text CHECK (remove_to IN ('staff','finance','revoked')),
 ADD CONSTRAINT admin_role_requests_remove_shape CHECK ((action='REMOVE') = (remove_to IS NOT NULL));

-- The target may decide a removal; a grant is still never decided by its target.
ALTER TABLE admin_role_requests DROP CONSTRAINT admin_role_requests_check2;
ALTER TABLE admin_role_requests ADD CONSTRAINT admin_role_requests_decider CHECK (
 decided_by IS NULL OR (decided_by<>requested_by AND (action='REMOVE' OR decided_by<>target_user_id)));

-- One pending request per target, of either action (index from 027 already covers this).

GRANT INSERT(action,remove_to) ON admin_role_requests TO etravel_runtime;

CREATE OR REPLACE FUNCTION admin_role_request_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.target_user_id,NEW.requested_by,NEW.reason,NEW.created_at,
     NEW.action,NEW.remove_to)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.target_user_id,OLD.requested_by,OLD.reason,OLD.created_at,
     OLD.action,OLD.remove_to) THEN
  RAISE EXCEPTION 'Admin role requests are immutable';
 END IF;
 IF OLD.status<>'PENDING' THEN
  RAISE EXCEPTION 'An admin role request is decided only once';
 END IF;
 NEW.decided_at := now();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION operations_set_member(p_user uuid, p_role text, p_active boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 tenant uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 cur public.memberships%ROWTYPE;
 removing boolean;
 approved_removal boolean;
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only an operations admin can change members';
 END IF;
 IF p_role NOT IN ('admin','staff','finance') THEN
  RAISE EXCEPTION 'Operations members hold admin, staff or finance only';
 END IF;
 SELECT * INTO cur FROM public.memberships WHERE user_id=p_user AND tenant_id=tenant FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 removing := cur.role='admin' AND cur.active AND (p_role<>'admin' OR NOT p_active);
 -- A REMOVE request approved in this same transaction by the acting admin, asked for by
 -- someone else, whose end state is exactly this change. One approval is used once.
 approved_removal := removing AND EXISTS(SELECT 1 FROM public.admin_role_requests r
   WHERE r.tenant_id=tenant AND r.target_user_id=p_user AND r.action='REMOVE'
    AND r.status='APPROVED' AND r.decided_at=now() AND r.decided_by=actor
    AND r.requested_by<>actor
    AND ((p_active AND r.remove_to=p_role) OR (NOT p_active AND r.remove_to='revoked')));
 -- Only stepping down through an approved removal changes one's own membership.
 IF p_user=actor AND NOT approved_removal THEN
  RAISE EXCEPTION 'An admin cannot change their own membership';
 END IF;
 IF removing AND NOT approved_removal THEN
  RAISE EXCEPTION 'Removing an admin needs a request approved by a second admin';
 END IF;
 IF removing AND NOT EXISTS(SELECT 1 FROM public.memberships m
   WHERE m.tenant_id=tenant AND m.user_id<>p_user AND m.role='admin' AND m.active) THEN
  RAISE EXCEPTION 'The last active admin cannot be removed';
 END IF;
 IF p_role='admin' AND p_active AND NOT (cur.role='admin' AND cur.active)
  AND NOT EXISTS(SELECT 1 FROM public.admin_role_requests r
   WHERE r.tenant_id=tenant AND r.target_user_id=p_user AND r.action='GRANT'
    AND r.status='APPROVED' AND r.decided_at=now() AND r.decided_by=actor
    AND r.requested_by<>actor) THEN
  RAISE EXCEPTION 'An admin role needs a request approved by a second admin';
 END IF;
 UPDATE public.memberships SET role=p_role,active=p_active WHERE user_id=p_user AND tenant_id=tenant;
 RETURN true;
END $$;
