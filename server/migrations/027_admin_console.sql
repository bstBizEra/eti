-- Phase 2 step 1: eTravel staff admin console v1 (ADR-033). Ships dark behind `admin.console`.
-- eTravel staff hold admin, staff or finance memberships (migration 014) in an organisation
-- of kind 'operations'. Everything here is local and synthetic: no real partner, payment,
-- insurer or ministry system is read or changed.

-- The actor's role when the selected membership is an active admin, staff or finance one in
-- an operations organisation; NULL otherwise. SECURITY DEFINER so policies on memberships
-- can call it without recursing into memberships RLS. It reads only the actor's own row.
CREATE FUNCTION actor_operations_role() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.role FROM public.memberships m JOIN public.organisations o ON o.id=m.tenant_id
 WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id::text=current_setting('app.tenant_id',true)
  AND m.active AND o.kind='operations' AND m.role IN ('admin','staff','finance') $$;
REVOKE ALL ON FUNCTION actor_operations_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_operations_role() TO etravel_runtime;

-- Four-eyes requests to make an operations member an admin. A second admin decides; the
-- requester and the target can never decide (CHECK below and the API).
CREATE TABLE admin_role_requests (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 target_user_id uuid NOT NULL,
 requested_by uuid NOT NULL REFERENCES users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 500),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(target_user_id,tenant_id) REFERENCES memberships(user_id,tenant_id),
 CHECK(requested_by<>target_user_id),
 CHECK((status='PENDING') = (decided_by IS NULL)),
 CHECK(decided_by IS NULL OR (decided_by<>requested_by AND decided_by<>target_user_id))
);
CREATE UNIQUE INDEX admin_role_requests_one_pending ON admin_role_requests(tenant_id,target_user_id)
 WHERE status='PENDING';

-- Everything but the decision is fixed; a decision is taken once and the database stamps it.
CREATE FUNCTION admin_role_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.target_user_id,NEW.requested_by,NEW.reason,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.target_user_id,OLD.requested_by,OLD.reason,OLD.created_at) THEN
  RAISE EXCEPTION 'Admin role requests are immutable';
 END IF;
 IF OLD.status<>'PENDING' THEN
  RAISE EXCEPTION 'An admin role request is decided only once';
 END IF;
 NEW.decided_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER admin_role_requests_guard BEFORE UPDATE ON admin_role_requests
 FOR EACH ROW EXECUTE FUNCTION admin_role_request_guard();
CREATE TRIGGER admin_role_requests_no_delete BEFORE DELETE ON admin_role_requests
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

ALTER TABLE admin_role_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_role_requests_read ON admin_role_requests FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin');
CREATE POLICY admin_role_requests_insert ON admin_role_requests FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin'
 AND requested_by::text=current_setting('app.user_id',true) AND status='PENDING');
CREATE POLICY admin_role_requests_decide ON admin_role_requests FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin')
 WITH CHECK(decided_by::text=current_setting('app.user_id',true));
GRANT SELECT ON admin_role_requests TO etravel_runtime;
GRANT INSERT(id,tenant_id,target_user_id,requested_by,reason,status) ON admin_role_requests
 TO etravel_runtime;
GRANT UPDATE(status,decided_by) ON admin_role_requests TO etravel_runtime;

-- Memberships: operations admins read the memberships of their own operations tenant. The
-- runtime role still has no INSERT or UPDATE on memberships (tests/signin.test.ts); the two
-- functions below are the only write path. Each acts in the actor's selected tenant only,
-- refuses the actor's own row and non-operations roles, and makes an active admin only when
-- a request was approved by the acting (second) admin in this same transaction, so one
-- approval is used once and never by the person who asked for it.
CREATE POLICY memberships_operations_read ON memberships FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin');

CREATE FUNCTION operations_invite_member(p_user uuid, p_role text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only an operations admin can invite members';
 END IF;
 IF p_role NOT IN ('staff','finance') THEN
  RAISE EXCEPTION 'Invite as staff or finance; admin needs a second admin';
 END IF;
 INSERT INTO public.memberships(user_id,tenant_id,role)
  VALUES(p_user,current_setting('app.tenant_id',true)::uuid,p_role);
END $$;

CREATE FUNCTION operations_set_member(p_user uuid, p_role text, p_active boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 tenant uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 cur public.memberships%ROWTYPE;
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only an operations admin can change members';
 END IF;
 IF p_user=actor THEN
  RAISE EXCEPTION 'An admin cannot change their own membership';
 END IF;
 IF p_role NOT IN ('admin','staff','finance') THEN
  RAISE EXCEPTION 'Operations members hold admin, staff or finance only';
 END IF;
 SELECT * INTO cur FROM public.memberships WHERE user_id=p_user AND tenant_id=tenant FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_role='admin' AND p_active AND NOT (cur.role='admin' AND cur.active)
  AND NOT EXISTS(SELECT 1 FROM public.admin_role_requests r
   WHERE r.tenant_id=tenant AND r.target_user_id=p_user AND r.status='APPROVED'
    AND r.decided_at=now() AND r.decided_by=actor AND r.requested_by<>actor) THEN
  RAISE EXCEPTION 'An admin role needs a request approved by a second admin';
 END IF;
 UPDATE public.memberships SET role=p_role,active=p_active WHERE user_id=p_user AND tenant_id=tenant;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION operations_invite_member(uuid,text), operations_set_member(uuid,text,boolean)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_invite_member(uuid,text),
 operations_set_member(uuid,text,boolean) TO etravel_runtime;

-- Operations admins see the jurisdiction column of the members they manage (read only).
CREATE POLICY jurisdiction_operations_read ON jurisdiction_assignments FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='admin');

-- Console audit trail: role changes and personal-data reveals. Append-only; a case reveal
-- keeps the case id and reference because the case lives in another tenant.
CREATE TABLE admin_audit_events (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action ~ '^(member|role|pii)\.[a-z_]{2,40}$'),
 target_user_id uuid REFERENCES users(id),
 case_id uuid REFERENCES cases(id),
 case_reference text CHECK(case_reference IS NULL OR length(case_reference) <= 40),
 reason text CHECK(reason IS NULL OR length(btrim(reason)) BETWEEN 10 AND 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_tenant_time ON admin_audit_events(tenant_id,created_at DESC,id DESC);
CREATE TRIGGER admin_audit_immutable BEFORE UPDATE OR DELETE ON admin_audit_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE admin_audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_audit_read ON admin_audit_events FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND actor_operations_role() IN ('admin','staff'));
CREATE POLICY admin_audit_append ON admin_audit_events FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND actor_id::text=current_setting('app.user_id',true)
 AND actor_operations_role() IS NOT NULL);
GRANT SELECT,INSERT ON admin_audit_events TO etravel_runtime;

-- Time-limited reveal of a case's traveller identity fields for one staff member. The API
-- masks names, birth dates and document numbers unless the actor holds an unexpired row.
-- A reveal cannot be extended; it may only end early.
CREATE TABLE pii_reveals (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 case_id uuid NOT NULL REFERENCES cases(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX pii_reveals_actor_case ON pii_reveals(actor_id,case_id,expires_at DESC);
CREATE FUNCTION pii_reveal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.actor_id,NEW.case_id,NEW.reason,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.actor_id,OLD.case_id,OLD.reason,OLD.created_at) THEN
  RAISE EXCEPTION 'Reveals are immutable';
 END IF;
 IF NEW.expires_at > OLD.expires_at THEN
  RAISE EXCEPTION 'A reveal cannot be extended';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pii_reveals_guard BEFORE UPDATE ON pii_reveals
 FOR EACH ROW EXECUTE FUNCTION pii_reveal_guard();
CREATE TRIGGER pii_reveals_no_delete BEFORE DELETE ON pii_reveals
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE pii_reveals ENABLE ROW LEVEL SECURITY;
CREATE POLICY pii_reveals_own ON pii_reveals USING(
 actor_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true)
 AND actor_operations_role() IN ('admin','staff'))
 WITH CHECK(
 actor_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true)
 AND actor_operations_role() IN ('admin','staff'));
GRANT SELECT,INSERT(id,tenant_id,actor_id,case_id,reason,expires_at) ON pii_reveals
 TO etravel_runtime;
GRANT UPDATE(expires_at) ON pii_reveals TO etravel_runtime;

-- Cross-tenant reads for operations staff go through these three functions only. Case RLS
-- (migrations 001/002) is unchanged; each function returns nothing unless the actor is
-- operations staff, and only the columns the console shows. The payload stays sealed: the
-- API decrypts it and masks identity fields unless a reveal is active.
CREATE FUNCTION operations_case(p_case uuid)
 RETURNS TABLE(id uuid, tenant_id uuid, tenant_name text, reference text, kind text,
  status text, version integer, payload text, updated_at timestamptz,
  payment_status text, attempt_status text, bind_status text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.id,c.tenant_id,o.name,c.reference,c.kind,c.status,c.version,c.payload,c.updated_at,
  (SELECT p.status FROM public.payments p JOIN public.quotes q ON q.id=p.quote_id
    WHERE q.snapshot_id=c.current_snapshot ORDER BY q.expires_at DESC LIMIT 1),
  (SELECT CASE WHEN a.status='PENDING' AND a.expires_at<=now() THEN 'EXPIRED' ELSE a.status END
    FROM public.payment_attempts a JOIN public.payments p ON p.id=a.payment_id
    JOIN public.quotes q ON q.id=p.quote_id
    WHERE q.snapshot_id=c.current_snapshot ORDER BY a.created_at DESC LIMIT 1),
  (SELECT b.status FROM public.bind_attempts b JOIN public.quotes q ON q.id=b.quote_id
    WHERE q.snapshot_id=c.current_snapshot ORDER BY q.expires_at DESC LIMIT 1)
 FROM public.cases c JOIN public.organisations o ON o.id=c.tenant_id
 WHERE c.id=p_case AND public.actor_operations_role() IS NOT NULL $$;

-- Derived exception queue: failed or expired synthetic payment attempts on unpaid cases, a
-- simulated insurer that did not answer (bind UNKNOWN), and submitted cases unchanged for
-- longer than `stuck_after` without a confirmed demonstration bind.
CREATE FUNCTION operations_exceptions(stuck_after interval DEFAULT interval '48 hours')
 RETURNS TABLE(kind text, case_id uuid, reference text, case_kind text, tenant_name text,
  detail text, since timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH latest AS (
  SELECT DISTINCT ON (a.payment_id) a.payment_id,
   CASE WHEN a.status='PENDING' AND a.expires_at<=now() THEN 'EXPIRED' ELSE a.status END AS status,
   coalesce(a.completed_at,a.expires_at) AS at
  FROM public.payment_attempts a ORDER BY a.payment_id,a.attempt_no DESC),
 confirmed AS (
  SELECT q.case_id FROM public.bind_attempts b JOIN public.quotes q ON q.id=b.quote_id
  JOIN public.cases c ON c.id=q.case_id AND q.snapshot_id=c.current_snapshot
  WHERE b.status='SIMULATED_CONFIRMED'),
 items AS (
  SELECT CASE l.status WHEN 'FAILED' THEN 'payment_failed' ELSE 'payment_expired' END AS kind,
   c.id AS case_id,c.reference,c.kind AS case_kind,o.name AS tenant_name,
   l.status AS detail,l.at AS since
  FROM latest l JOIN public.payments p ON p.id=l.payment_id
  JOIN public.quotes q ON q.id=p.quote_id
  JOIN public.cases c ON c.id=q.case_id AND q.snapshot_id=c.current_snapshot
  JOIN public.organisations o ON o.id=c.tenant_id
  WHERE l.status IN ('FAILED','EXPIRED') AND p.status<>'SIMULATED_SUCCEEDED'
  UNION ALL
  SELECT 'partner_unavailable',c.id,c.reference,c.kind,o.name,b.status,c.updated_at
  FROM public.bind_attempts b JOIN public.quotes q ON q.id=b.quote_id
  JOIN public.cases c ON c.id=q.case_id AND q.snapshot_id=c.current_snapshot
  JOIN public.organisations o ON o.id=c.tenant_id
  WHERE b.status='SIMULATED_UNKNOWN' AND c.id NOT IN (SELECT case_id FROM confirmed)
  UNION ALL
  SELECT 'stuck',c.id,c.reference,c.kind,o.name,c.status,c.updated_at
  FROM public.cases c JOIN public.organisations o ON o.id=c.tenant_id
  WHERE c.status='SUBMITTED' AND c.updated_at < now()-stuck_after
   AND c.id NOT IN (SELECT case_id FROM confirmed))
 SELECT * FROM items WHERE public.actor_operations_role() IS NOT NULL
 ORDER BY since,case_id LIMIT 200 $$;

-- A case's audit trail for admin and staff, newest first with the same keyset as
-- GET /cases/:id/audit. Actor display names only.
CREATE FUNCTION operations_case_audit(p_case uuid, p_groups text[], p_before_at timestamptz,
 p_before_id uuid, p_limit integer)
 RETURNS TABLE(id uuid, action text, created_at timestamptz, actor text, cursor_at text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT a.id,a.action,a.created_at,u.name,
  to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
 FROM public.audit_events a JOIN public.users u ON u.id=a.actor_id
 WHERE a.case_id=p_case AND public.actor_operations_role() IN ('admin','staff')
  AND (p_groups IS NULL OR split_part(a.action,'.',1)=ANY(p_groups))
  AND (p_before_at IS NULL OR (a.created_at,a.id)<(p_before_at,p_before_id))
 ORDER BY a.created_at DESC,a.id DESC LIMIT least(greatest(p_limit,1),101) $$;

REVOKE ALL ON FUNCTION operations_case(uuid), operations_exceptions(interval),
 operations_case_audit(uuid,text[],timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_case(uuid), operations_exceptions(interval),
 operations_case_audit(uuid,text[],timestamptz,uuid,integer) TO etravel_runtime;

-- Ships dark (ADR-021): /admin stays the planned placeholder until a rule turns it on.
INSERT INTO feature_flags(key,description) VALUES
 ('admin.console','eTravel staff admin console v1 (ADR-033, Phase 2). Placeholder while off.');
