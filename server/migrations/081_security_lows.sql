-- Low findings of the 13 December 2026 security retest, server side (ADR-097; owner approval:
-- Vily, 13 December 2026, "Fix the Low findings from the 13 Dec retest"). Synthetic only
-- (ADR-011): nothing here creates coverage, a permit or a live delivery.
--
-- S4  users and organisations were readable by any signed-in context (migration 073). Reads
--     are narrowed to the actor, the actor's selected tenant and rows the actor can already
--     read that name the user (audit trails, SOS log, support threads, finance statements,
--     console audit and admin requests). The runtime role loses SELECT on issuer and the
--     sign-in times: the pending access list keeps reading them through the definer
--     functions of migration 042 (ADR-051), and the member list asks
--     operations_member_invited() whether a member came from an invite.
-- S5  actor_is_directory_editor() accepted admin or staff of any tenant; now only of an
--     operations organisation (through actor_operations_role(), migration 027).
-- S7  contacts stay self-publish (ADR-060); every other active admin of the operations tenant
--     gets an in-app notification on each contacts publish (notify_contacts_published).
-- S8  border_feed_sync stored the coverage and permit statuses its caller sent. It now works
--     them out itself from the case's payment, bind, insurer decision and TeleTour decisions
--     (border_feed_status). The caller can only lower a row to CANNOT_CONFIRM (a traveller
--     not on the current version, which only the API can see in the sealed payload).
-- S10 sealed values gain a "v1:" prefix (server/domain.ts). The SOS log note CHECK is widened
--     so the longest note (1000 Lao characters) still fits with the prefix.
--
-- Rollback: restore the policies, grants and functions of migrations 021, 069 and 073
-- (users_signed_in, organisations_signed_in, GRANT SELECT(issuer,first_signin_at,
-- last_signin_at) ON users), drop the functions and indexes added here, delete notifications of
-- kind 'setting.contacts.published' and restore the kind CHECK of migration 077, and redeploy
-- the previous API. Values already sealed with "v1:" need the new decrypt() to open: never roll
-- server/domain.ts back past this change once it has written data.

-- S4: users ---------------------------------------------------------------------------------

-- True when p_user holds a membership (active or not) in the actor's selected tenant and the
-- actor is an active member there. Definer: memberships RLS shows a non-admin only their own
-- rows, so the check could not be made by the runtime role.
CREATE FUNCTION user_in_actor_tenant(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.memberships m JOIN public.memberships a
   ON a.tenant_id=m.tenant_id AND a.active
   AND a.user_id::text=current_setting('app.user_id',true)
  WHERE m.user_id=p_user AND m.tenant_id::text=current_setting('app.tenant_id',true)) $$;
REVOKE ALL ON FUNCTION user_in_actor_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_in_actor_tenant(uuid) TO etravel_runtime;

-- Linked rows are checked as the runtime role, so each table's own RLS decides: an insurer
-- sees the names on the case history it can read, a traveller the desk agent who answered
-- their own ticket, and nobody a user they share nothing with.
DROP POLICY users_signed_in ON users;
CREATE POLICY users_linked ON users FOR SELECT USING (
 current_setting('app.user_id',true)<>'' AND (
  id::text=current_setting('app.user_id',true)
  OR public.user_in_actor_tenant(id)
  OR EXISTS(SELECT 1 FROM public.audit_events a WHERE a.actor_id=users.id)
  OR EXISTS(SELECT 1 FROM public.sos_case_log l WHERE l.actor_id=users.id)
  OR EXISTS(SELECT 1 FROM public.support_messages m WHERE m.author_id=users.id)
  OR EXISTS(SELECT 1 FROM public.support_tickets t WHERE t.assignee_id=users.id)
  OR EXISTS(SELECT 1 FROM public.finance_statements s
   WHERE users.id IN (s.created_by,s.approved_by,s.settled_by))
  OR EXISTS(SELECT 1 FROM public.admin_audit_events e
   WHERE users.id IN (e.actor_id,e.target_user_id))
  OR EXISTS(SELECT 1 FROM public.admin_role_requests r
   WHERE users.id IN (r.target_user_id,r.requested_by,r.decided_by))));
CREATE INDEX IF NOT EXISTS audit_events_actor ON audit_events(actor_id);
CREATE INDEX IF NOT EXISTS sos_case_log_actor ON sos_case_log(actor_id);
CREATE INDEX IF NOT EXISTS support_messages_author ON support_messages(author_id);

-- Name only: issuer and sign-in times are read through definer functions (042, below).
REVOKE SELECT(issuer, first_signin_at, last_signin_at) ON users FROM etravel_runtime;

-- Whether a member of the actor's operations tenant was created by an admin invite (ADR-033),
-- for the member list. Operations admins only; anyone else gets false.
CREATE FUNCTION operations_member_invited(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(public.actor_operations_role()='admin',false) AND EXISTS(
  SELECT 1 FROM public.users u JOIN public.memberships m ON m.user_id=u.id
  WHERE u.id=p_user AND u.issuer='etravel-invite'
   AND m.tenant_id::text=current_setting('app.tenant_id',true)) $$;
REVOKE ALL ON FUNCTION operations_member_invited(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operations_member_invited(uuid) TO etravel_runtime;

-- S4: organisations -------------------------------------------------------------------------
-- The selected tenant, an organisation the actor belongs to, or a business organisation
-- (agency, insurer, operations, hospital, government: names printed on ePolicies and lists).
-- Personal traveller workspaces ('individual') are no longer listed to anyone else.
DROP POLICY organisations_signed_in ON organisations;
CREATE POLICY organisations_linked ON organisations FOR SELECT USING (
 current_setting('app.user_id',true)<>'' AND (
  kind<>'individual'
  OR id::text=current_setting('app.tenant_id',true)
  OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.tenant_id=organisations.id
   AND m.user_id::text=current_setting('app.user_id',true))));

-- S5: hospital directory editors are operations admin or staff only --------------------------
CREATE OR REPLACE FUNCTION actor_is_directory_editor() RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(public.actor_operations_role() IN ('admin','staff'),false) $$;

-- S7: tell the other admins when contacts are published -------------------------------------
-- Keeps every kind of migration 077; a later redefinition must keep every kind listed here.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN (
 'application.submitted','quote.offered','insurer.prereview.queued',
 'teletour.returned','teletour.rejected','teletour.approved','hospital.notice.recorded',
 'insurer.prereview.assigned',
 'claim.submitted','claim.info.requested','claim.decided','claim.paid',
 'gop.submitted','gop.info.requested','gop.decided',
 'refund.submitted','refund.decided','refund.paid',
 'support.replied','support.status',
 'sos.acknowledged','sos.resolved',
 'policy.issued','bind.accepted','bind.declined',
 'approval.setting.pending','approval.admin.pending',
 'ops.job.failed.rollup','ops.job.failed.delivery','ops.delivery.exhausted',
 'setting.contacts.published'));

-- Called by the publishing admin in the publish transaction. Only for a contacts version this
-- actor has just approved in their own operations tenant; every other active admin of that
-- tenant is told. Idempotent per recipient and version. Returns how many were told.
CREATE FUNCTION notify_contacts_published(p_version uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 me uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 here uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
 n integer;
BEGIN
 IF me IS NULL OR here IS NULL OR public.actor_operations_role() IS DISTINCT FROM 'admin'
  OR NOT EXISTS(SELECT 1 FROM public.setting_versions v WHERE v.id=p_version
   AND v.tenant_id=here AND v.section='contacts' AND v.status='approved' AND v.decided_by=me)
 THEN
  RETURN 0;
 END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),m.user_id,m.tenant_id,NULL,'setting.contacts.published',
   'notifications.setting.contacts.published',p_version,'{}'::jsonb
  FROM public.memberships m
  WHERE m.tenant_id=here AND m.active AND m.role='admin' AND m.user_id<>me
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION notify_contacts_published(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_contacts_published(uuid) TO etravel_runtime;

-- S8: border feed statuses come from the database, not the caller ---------------------------
-- The same rules as the API's verification check (server/platform.ts verificationFor) for a
-- traveller on the case's current version: TeleTour decisions of the latest TeleTour version
-- (tourism then security), then bind, insurer review of a delegated issue, and payment of the
-- current insurance version. Not granted to the runtime role.
CREATE FUNCTION border_feed_status(p_case uuid, OUT coverage text, OUT permit text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 v_kind text; v_roster integer; v_current uuid;
 v_snap uuid; v_snap_roster integer;
 v_tour uuid; v_tour_roster integer; v_tour_status text; v_tour_current boolean := false;
 v_bind text; v_authority text; v_outcome text; v_payment text;
BEGIN
 SELECT c.kind,c.roster_version,c.current_snapshot INTO v_kind,v_roster,v_current
  FROM public.cases c WHERE c.id=p_case;
 SELECT s.id,s.roster_version INTO v_snap,v_snap_roster FROM public.snapshots s
  WHERE s.id=v_current AND s.purpose='insurance';
 SELECT s.id,s.roster_version INTO v_tour,v_tour_roster FROM public.snapshots s
  WHERE s.case_id=p_case AND s.purpose='teletour' ORDER BY s.version DESC LIMIT 1;
 IF v_tour IS NOT NULL THEN
  v_tour_current := coalesce(v_tour_roster,1)=v_roster;
  SELECT CASE
    WHEN coalesce(bool_or(d.outcome='REJECTED'),false) THEN 'REJECTED'
    WHEN coalesce(bool_or(d.outcome='RETURNED'),false) THEN 'RETURNED'
    WHEN coalesce(bool_or(d.stage='tourism' AND d.outcome='DEMO_APPROVED'),false)
     AND coalesce(bool_or(d.stage='security' AND d.outcome='DEMO_APPROVED'),false)
     THEN 'DEMO_APPROVED'
    WHEN coalesce(bool_or(d.stage='tourism' AND d.outcome='DEMO_APPROVED'),false)
     THEN 'SECURITY_REVIEW'
    ELSE 'TOURISM_REVIEW' END INTO v_tour_status
   FROM public.decisions d WHERE d.snapshot_id=v_tour;
 END IF;
 permit := CASE WHEN v_tour IS NOT NULL THEN
   CASE WHEN v_tour_current THEN v_tour_status ELSE 'CANNOT_CONFIRM' END
  WHEN v_kind='individual' THEN 'NOT_APPLICABLE' ELSE 'NOT_SUBMITTED' END;

 IF v_snap IS NULL THEN
  coverage := CASE WHEN v_tour_current THEN 'NOT_STARTED' ELSE 'CANNOT_CONFIRM' END;
  RETURN;
 END IF;
 IF coalesce(v_snap_roster,1)<>v_roster THEN
  coverage := 'CANNOT_CONFIRM';
  RETURN;
 END IF;
 SELECT b.status,b.authority INTO v_bind,v_authority FROM public.bind_attempts b
  JOIN public.quotes q ON q.id=b.quote_id WHERE q.snapshot_id=v_current
  ORDER BY q.expires_at DESC LIMIT 1;
 IF v_bind='SIMULATED_CONFIRMED' THEN
  IF v_authority='delegated_demo' THEN
   -- The insurer's first answer on the first insured set; a referral is not an answer.
   SELECT d.outcome INTO v_outcome FROM public.insurer_tasks t
    JOIN public.insurer_decisions d ON d.task_id=t.id AND d.set_version=1
    WHERE t.snapshot_id=v_current AND d.outcome<>'REFERRED_DEMO'
    ORDER BY d.created_at,d.id LIMIT 1;
   coverage := CASE v_outcome WHEN 'ACCEPTED_DEMO' THEN 'DEMO_CONFIRMED'
    WHEN 'DECLINED_DEMO' THEN 'DELEGATED_DECLINED' ELSE 'DELEGATED_REVIEW_PENDING' END;
  ELSE
   coverage := 'DEMO_CONFIRMED';
  END IF;
  RETURN;
 ELSIF v_bind='SIMULATED_DECLINED' THEN
  coverage := 'DEMO_DECLINED';
  RETURN;
 ELSIF v_bind='SIMULATED_UNKNOWN' THEN
  coverage := 'BIND_UNKNOWN';
  RETURN;
 END IF;
 SELECT p.status INTO v_payment FROM public.payments p WHERE p.snapshot_id=v_current;
 coverage := CASE v_payment
  WHEN 'SIMULATED_FAILED' THEN 'PAYMENT_FAILED'
  WHEN 'SIMULATED_SUCCEEDED' THEN
   CASE WHEN v_tour IS NOT NULL AND v_tour_status IN ('RETURNED','REJECTED')
    THEN 'ISSUANCE_BLOCKED_PERMIT' ELSE 'ISSUANCE_PENDING' END
  ELSE 'PAYMENT_PENDING' END;
END $$;
REVOKE ALL ON FUNCTION border_feed_status(uuid) FROM PUBLIC;

-- Migration 069's function with one change: each row's coverage and permit come from
-- border_feed_status; a caller value is kept only when it is CANNOT_CONFIRM.
CREATE OR REPLACE FUNCTION border_feed_sync(p_case uuid, p_rows jsonb) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 v_case public.cases;
 v_rows jsonb := CASE WHEN public.border_feed_cancelled(p_case) THEN '[]'::jsonb
  ELSE coalesce(p_rows,'[]'::jsonb) END;
 v_count integer := 0;
 v_coverage text; v_permit text;
BEGIN
 SELECT * INTO v_case FROM public.cases WHERE id=p_case;
 IF v_case.id IS NULL OR v_case.tenant_id::text IS DISTINCT FROM current_setting('app.tenant_id',true)
  OR NOT EXISTS(SELECT 1 FROM public.memberships m
   WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=v_case.tenant_id
    AND m.active AND (m.role IN ('preparer','submitter')
     OR (m.role='customer' AND v_case.owner_id=m.user_id))) THEN
  RAISE EXCEPTION 'border feed: not allowed for this case' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(v_rows) <> 'array' OR jsonb_array_length(v_rows) > 2000 THEN
  RAISE EXCEPTION 'border feed: rows must be an array of at most 2000' USING ERRCODE='22023';
 END IF;
 SELECT s.coverage,s.permit INTO v_coverage,v_permit FROM public.border_feed_status(p_case) s;
 WITH wanted AS (
  SELECT o.tenant_id AS authority, r.checkpoint, r.direction, r.date, r.traveller,
   r.group_key, r.group_label, r.group_size, r.masked_name, r.qr_ref, r.qr_hash,
   CASE WHEN r.coverage='CANNOT_CONFIRM' THEN 'CANNOT_CONFIRM' ELSE v_coverage END AS coverage,
   CASE WHEN r.permit='CANNOT_CONFIRM' THEN 'CANNOT_CONFIRM' ELSE v_permit END AS permit
   FROM (SELECT DISTINCT m.tenant_id FROM public.memberships m WHERE m.role='border' AND m.active) o
   CROSS JOIN jsonb_to_recordset(v_rows) AS r(checkpoint text, direction text, date date,
    traveller uuid, group_key uuid, group_label text, group_size integer, masked_name text,
    qr_ref text, qr_hash text, coverage text, permit text)
 ), upserted AS (
  INSERT INTO public.border_arrivals AS a(id,authority_tenant_id,checkpoint_code,direction,
   expected_date,traveller_key,group_key,group_label,group_size,masked_name,qr_ref,qr_hash,
   coverage_status,permit_status,source_case_id)
  SELECT gen_random_uuid(),w.authority,w.checkpoint,w.direction,w.date,w.traveller,w.group_key,
   w.group_label,w.group_size,w.masked_name,w.qr_ref,w.qr_hash,w.coverage,w.permit,p_case
   FROM wanted w
  ON CONFLICT (authority_tenant_id,checkpoint_code,direction,traveller_key) DO UPDATE SET
   expected_date=EXCLUDED.expected_date,group_key=EXCLUDED.group_key,
   group_label=EXCLUDED.group_label,group_size=EXCLUDED.group_size,
   masked_name=EXCLUDED.masked_name,qr_ref=EXCLUDED.qr_ref,qr_hash=EXCLUDED.qr_hash,
   coverage_status=EXCLUDED.coverage_status,permit_status=EXCLUDED.permit_status,revoked=false
   WHERE a.source_case_id=p_case AND (a.revoked OR
    (a.expected_date,a.group_key,a.group_label,a.group_size,a.masked_name,a.qr_ref,a.qr_hash,
     a.coverage_status,a.permit_status) IS DISTINCT FROM
    (EXCLUDED.expected_date,EXCLUDED.group_key,EXCLUDED.group_label,EXCLUDED.group_size,
     EXCLUDED.masked_name,EXCLUDED.qr_ref,EXCLUDED.qr_hash,EXCLUDED.coverage_status,
     EXCLUDED.permit_status))
  RETURNING 1
 )
 SELECT count(*) INTO v_count FROM upserted;
 UPDATE public.border_arrivals a SET revoked=true
  WHERE a.source_case_id=p_case AND NOT a.revoked
   AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rows) AS r(checkpoint text, direction text,
    traveller uuid) WHERE r.checkpoint=a.checkpoint_code AND r.direction=a.direction
    AND r.traveller=a.traveller_key);
 RETURN v_count;
END $$;

-- S10: room for the "v1:" prefix on the longest SOS note (1000 Lao characters seal to 4040).
ALTER TABLE sos_case_log DROP CONSTRAINT sos_case_log_note_cipher_check;
ALTER TABLE sos_case_log ADD CONSTRAINT sos_case_log_note_cipher_check
 CHECK(note_cipher IS NULL OR length(note_cipher) BETWEEN 20 AND 4100);
