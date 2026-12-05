-- Phase 2 step 6: hospital/clinic portal v1 (ADR-038). Synthetic demonstration only.
--
-- Hospital staff hold the `hospital` role (migration 014) in their own hospital organisation
-- tenant and act for one or more facilities from the directory (migration 021). They can
-- (1) look up a traveller by QR reference and see a minimal status card, and (2) record a
-- short append-only visit notice. Nothing here guarantees payment, opens a claim, bills or
-- confirms coverage; those are later phases with their own authorities.
--
-- Traveller cases live in other tenants, so the runtime role can never read them from a
-- hospital tenant. Two SECURITY DEFINER functions cross that boundary, each for one narrow,
-- audited job, and only for an active hospital member acting for one of their facilities.

-- 1. Which facilities a hospital-role membership acts for. Granted by the migration or
--    operations identity until the admin console (Phase 2) adds an audited path.
CREATE TABLE facility_staff (
 user_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 facility_id uuid NOT NULL REFERENCES facilities(id),
 active boolean NOT NULL DEFAULT true,
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,tenant_id,facility_id),
 FOREIGN KEY(user_id,tenant_id) REFERENCES memberships(user_id,tenant_id)
);

CREATE FUNCTION facility_staff_role_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=NEW.user_id
   AND m.tenant_id=NEW.tenant_id AND m.role='hospital') THEN
  RAISE EXCEPTION 'Only a hospital membership can act for a facility';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER facility_staff_role BEFORE INSERT OR UPDATE ON facility_staff
 FOR EACH ROW EXECUTE FUNCTION facility_staff_role_check();

-- A role change cannot leave an active facility assignment behind.
CREATE FUNCTION membership_role_keeps_facility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role<>'hospital' AND EXISTS(SELECT 1 FROM facility_staff s WHERE s.user_id=NEW.user_id
   AND s.tenant_id=NEW.tenant_id AND s.active) THEN
  RAISE EXCEPTION 'Deactivate facility assignments before changing this role';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER membership_role_facility BEFORE UPDATE OF role ON memberships
 FOR EACH ROW EXECUTE FUNCTION membership_role_keeps_facility();

ALTER TABLE facility_staff ENABLE ROW LEVEL SECURITY;
CREATE POLICY facility_staff_actor ON facility_staff FOR SELECT USING(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON facility_staff TO etravel_runtime;

-- The facilities the current actor may act for: active assignment, active hospital membership
-- in the selected tenant. Memberships and facility_staff RLS already limit it to the actor.
CREATE FUNCTION actor_facility_ids() RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT s.facility_id FROM facility_staff s JOIN memberships m
  ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.active AND m.role='hospital'
 WHERE s.active
  AND s.user_id::text=current_setting('app.user_id',true)
  AND s.tenant_id::text=current_setting('app.tenant_id',true) $$;
GRANT EXECUTE ON FUNCTION actor_facility_ids() TO etravel_runtime;

-- 2. Cover-check audit: one row per lookup, found or not, with its purpose. Written only by
--    hospital_cover_lookup below (the runtime role has no INSERT), so a row's case link can
--    only come from a real QR handle. Holds no traveller data: the case and trip membership
--    are opaque ids, kept so a notice can be tied to the lookup that found the traveller.
CREATE TABLE hospital_cover_checks (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 facility_id uuid NOT NULL REFERENCES facilities(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 purpose text NOT NULL CHECK(purpose IN ('admission','outpatient_visit','emergency_attendance','follow_up')),
 outcome text NOT NULL CHECK(outcome IN ('FOUND','NOT_FOUND')),
 case_id uuid,
 case_tenant_id uuid,
 membership_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,case_tenant_id) REFERENCES cases(id,tenant_id),
 CHECK((outcome='FOUND') = (case_id IS NOT NULL AND case_tenant_id IS NOT NULL AND membership_id IS NOT NULL))
);
CREATE INDEX hospital_cover_checks_facility ON hospital_cover_checks(tenant_id,facility_id,created_at DESC);
CREATE TRIGGER hospital_cover_checks_immutable BEFORE UPDATE OR DELETE ON hospital_cover_checks
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Staff read the lookups made at their own facilities in their own tenant. No traveller side
-- read: the case audit trail gets its own row (below) instead.
ALTER TABLE hospital_cover_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY hospital_cover_checks_facility ON hospital_cover_checks FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND facility_id IN (SELECT actor_facility_ids()));
GRANT SELECT ON hospital_cover_checks TO etravel_runtime;

-- Looks up one QR token hash for an actor acting for one of their facilities and records the
-- lookup. Exact match on the unique token_hash index (no prefix or range search). Returns the
-- check id and outcome, plus the holder's tenant and case owner when found, so the API can read
-- that one case read-only under the owner's RLS context, as public verify does (ADR-031). A
-- found lookup also lands in the case's own audit trail, so the traveller side can see it.
CREATE FUNCTION hospital_cover_lookup(p_facility uuid, p_token_hash text, p_purpose text)
 RETURNS TABLE(check_id uuid, outcome text, case_tenant_id uuid, owner_id uuid, checked_at timestamptz)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid;
 tenant uuid;
 handle record;
 new_id uuid := gen_random_uuid();
BEGIN
 IF coalesce(current_setting('app.user_id',true),'') !~ '^[0-9a-f-]{36}$'
   OR coalesce(current_setting('app.tenant_id',true),'') !~ '^[0-9a-f-]{36}$' THEN
  RAISE EXCEPTION 'FACILITY_DENIED';
 END IF;
 actor := current_setting('app.user_id',true)::uuid;
 tenant := current_setting('app.tenant_id',true)::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.facility_staff s JOIN public.memberships m
   ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.active AND m.role='hospital'
   JOIN public.facilities f ON f.id=s.facility_id AND f.active
   WHERE s.active AND s.user_id=actor AND s.tenant_id=tenant AND s.facility_id=p_facility) THEN
  RAISE EXCEPTION 'FACILITY_DENIED';
 END IF;
 SELECT h.case_id,h.membership_id,c.tenant_id,c.owner_id INTO handle
  FROM public.verification_handles h
  JOIN public.cases c ON c.id=h.case_id AND c.tenant_id=h.tenant_id
  WHERE p_token_hash ~ '^[0-9a-f]{64}$' AND h.token_hash=p_token_hash LIMIT 1;
 IF handle.case_id IS NULL THEN
  INSERT INTO public.hospital_cover_checks(id,tenant_id,facility_id,actor_id,purpose,outcome)
   VALUES(new_id,tenant,p_facility,actor,p_purpose,'NOT_FOUND');
  RETURN QUERY SELECT new_id,'NOT_FOUND'::text,NULL::uuid,NULL::uuid,now();
  RETURN;
 END IF;
 INSERT INTO public.hospital_cover_checks(id,tenant_id,facility_id,actor_id,purpose,outcome,
   case_id,case_tenant_id,membership_id)
  VALUES(new_id,tenant,p_facility,actor,p_purpose,'FOUND',handle.case_id,handle.tenant_id,
   handle.membership_id);
 INSERT INTO public.audit_events(id,tenant_id,case_id,actor_id,action)
  VALUES(gen_random_uuid(),handle.tenant_id,handle.case_id,actor,
   'hospital.cover_check.'||p_purpose||'.demo');
 RETURN QUERY SELECT new_id,'FOUND'::text,handle.tenant_id,handle.owner_id,now();
END $$;
REVOKE ALL ON FUNCTION hospital_cover_lookup(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hospital_cover_lookup(uuid,text,text) TO etravel_runtime;

-- 3. Visit notices: append-only. One row says that a traveller found by a recent lookup at
--    this facility visited it on a date, for a fixed reason category, with an optional short
--    note sealed by the API (AES-256-GCM, hospital tenant:id as associated data). No
--    diagnosis, treatment, cost or identity data. Idempotent per author and key.
CREATE TABLE hospital_notices (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 facility_id uuid NOT NULL REFERENCES facilities(id),
 author_id uuid NOT NULL REFERENCES users(id),
 check_id uuid NOT NULL REFERENCES hospital_cover_checks(id),
 case_id uuid NOT NULL,
 case_tenant_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 visit_date date NOT NULL,
 reason text NOT NULL CHECK(reason IN ('outpatient_visit','emergency_attendance','admission','transfer')),
 note_cipher text CHECK(length(note_cipher) BETWEEN 20 AND 2000),
 idempotency_key uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,case_tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(tenant_id,author_id,idempotency_key)
);
CREATE INDEX hospital_notices_facility ON hospital_notices(tenant_id,facility_id,created_at DESC);
CREATE INDEX hospital_notices_case ON hospital_notices(case_id,created_at DESC);
CREATE TRIGGER hospital_notices_immutable BEFORE UPDATE OR DELETE ON hospital_notices
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Read: staff at the same facility in the hospital tenant; anyone who can see the case under
-- the case policy (migration 002: the traveller who owns it, or the operator's members); and
-- members of an insurer tenant holding a pre-review task for the case (insurer_tasks RLS,
-- migration 011, already limits tasks to that insurer's members).
-- Insert: the author, in their tenant, for one of their facilities, tied to a FOUND lookup at
-- that facility for the same case and traveller in the last 30 minutes. Lookups are written
-- only by hospital_cover_lookup, so the case link cannot be invented by the runtime role.
ALTER TABLE hospital_notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY hospital_notices_read ON hospital_notices FOR SELECT USING(
 (tenant_id::text=current_setting('app.tenant_id',true)
  AND facility_id IN (SELECT actor_facility_ids()))
 OR EXISTS(SELECT 1 FROM cases c WHERE c.id=hospital_notices.case_id)
 OR EXISTS(SELECT 1 FROM insurer_tasks t WHERE t.case_id=hospital_notices.case_id
  AND t.insurer_tenant_id::text=current_setting('app.tenant_id',true)));
CREATE POLICY hospital_notices_insert ON hospital_notices FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND author_id::text=current_setting('app.user_id',true)
 AND facility_id IN (SELECT actor_facility_ids())
 AND EXISTS(SELECT 1 FROM hospital_cover_checks k WHERE k.id=hospital_notices.check_id
  AND k.actor_id=hospital_notices.author_id AND k.tenant_id=hospital_notices.tenant_id
  AND k.facility_id=hospital_notices.facility_id AND k.outcome='FOUND'
  AND k.case_id=hospital_notices.case_id AND k.case_tenant_id=hospital_notices.case_tenant_id
  AND k.membership_id=hospital_notices.membership_id
  AND k.created_at > now()-interval '30 minutes'));
GRANT SELECT ON hospital_notices TO etravel_runtime;
GRANT INSERT(id,tenant_id,facility_id,author_id,check_id,case_id,case_tenant_id,membership_id,
 visit_date,reason,note_cipher,idempotency_key,request_hash) ON hospital_notices TO etravel_runtime;

-- 4. In-app notification for a notice (ADR-022). Keeps the existing kinds and adds one.
--    Keeps the three teletour.* kinds added by migration 030 (TeleTour upgrade); a later
--    redefinition must keep every kind listed here.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN (
 'application.submitted','quote.offered','insurer.prereview.queued',
 'teletour.returned','teletour.rejected','teletour.approved','hospital.notice.recorded'));

-- The traveller and insurer inboxes are in other tenants than the hospital, which the
-- notifications insert policy (migration 016) rightly refuses. For one notice its author just
-- wrote, this function records: the case audit event, a notification for the case owner, and
-- one for each active insurer-role member of an insurer tenant holding a task for the case
-- (case_id left empty there, since the case belongs to another tenant). Params carry the case
-- reference only. Repeating it adds nothing.
CREATE FUNCTION hospital_notice_fanout(p_notice uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 n public.hospital_notices%ROWTYPE;
 c public.cases%ROWTYPE;
 sent integer := 0;
 added integer;
BEGIN
 SELECT * INTO n FROM public.hospital_notices WHERE id=p_notice
  AND author_id::text=current_setting('app.user_id',true)
  AND tenant_id::text=current_setting('app.tenant_id',true);
 IF NOT FOUND THEN RAISE EXCEPTION 'NOTICE_NOT_FOUND'; END IF;
 SELECT * INTO c FROM public.cases WHERE id=n.case_id AND tenant_id=n.case_tenant_id;
 IF NOT EXISTS(SELECT 1 FROM public.audit_events a WHERE a.case_id=n.case_id
   AND a.action='hospital.notice.recorded.demo' AND a.created_at=n.created_at
   AND a.actor_id=n.author_id) THEN
  INSERT INTO public.audit_events(id,tenant_id,case_id,actor_id,action,created_at)
   VALUES(gen_random_uuid(),n.case_tenant_id,n.case_id,n.author_id,
    'hospital.notice.recorded.demo',n.created_at);
 END IF;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT gen_random_uuid(),c.owner_id,c.tenant_id,c.id,'hospital.notice.recorded',
   'notifications.hospital.notice.recorded',n.id,jsonb_build_object('reference',c.reference)
  WHERE EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=c.owner_id
   AND m.tenant_id=c.tenant_id AND m.active)
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS added = ROW_COUNT;
 sent := sent + added;
 INSERT INTO public.notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params)
  SELECT DISTINCT ON (m.user_id) gen_random_uuid(),m.user_id,m.tenant_id,NULL::uuid,
   'hospital.notice.recorded','notifications.hospital.notice.recorded',n.id,
   jsonb_build_object('reference',c.reference)
  FROM public.insurer_tasks t JOIN public.memberships m
   ON m.tenant_id=t.insurer_tenant_id AND m.active AND m.role='insurer'
  WHERE t.case_id=n.case_id
  ON CONFLICT (user_id,kind,source_id) DO NOTHING;
 GET DIAGNOSTICS added = ROW_COUNT;
 RETURN sent + added;
END $$;
REVOKE ALL ON FUNCTION hospital_notice_fanout(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hospital_notice_fanout(uuid) TO etravel_runtime;

-- The portal flag `portal.hospital` was seeded off by migration 015 and is reused: while it is
-- off for the actor, the hospital API answers 404 and the app shows the planned placeholder.
UPDATE feature_flags SET description='Hospital/clinic portal v1: cover check and visit notices (ADR-038). Placeholder while off.'
 WHERE key='portal.hospital';
