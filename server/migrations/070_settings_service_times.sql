-- 070: Service times in Admin Settings (ADR-083; owner decision 12 December 2026, Vily:
-- "Dynamic input data to change able, should be in setting, time, price, coverage,
-- cancel/refund (rules), schedule"). Quote validity, the insurer response target, the claim
-- link lifetime, the stuck-case threshold, the support targets and reopen window, and the
-- nightly government count hour move from code and environment into a versioned, four-eyes
-- section. Values copied onto a record when it is made keep the value they were made with.
-- Rollback: a support ticket opened under a published version carries sla_source 'settings'
-- and its own reopen_days; keep both columns if rolling back the code.

-- 1. A new settings section (same CHECK shape migrations 057 and 062 rebuilt). The list also
--    names teletour_review_policy (migration 071, ADR-084), so the order in which the two
--    migrations reach a database does not matter.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.setting_versions'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%signin_providers%'
    AND pg_get_constraintdef(oid) NOT LIKE '%decided_by%' LOOP
  EXECUTE format('ALTER TABLE public.setting_versions DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE setting_versions ADD CONSTRAINT setting_versions_section_check
 CHECK(section IN ('contacts','signin_providers','insurer_partners','products','emergency_numbers',
  'gov_dashboard_policy','exchange_rates','service_times','teletour_review_policy'));

-- 2. Service times are public reference data (no personal or secret value), served signed-out
--    like the products, so every role that uses one reads it the same way.
CREATE OR REPLACE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section
  AND p_section IN ('contacts','insurer_partners','products','emergency_numbers','exchange_rates',
   'service_times') $$;
-- The nightly government count worker reads its start hour from here (ADR-070 job login).
GRANT EXECUTE ON FUNCTION settings_public(text) TO etravel_gov_job;

-- 3. Support tickets: targets may come from the approved section, and each ticket keeps the
--    reopen window it was opened with (was a fixed 14 days in the guard below).
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.support_tickets'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%sla_source%' LOOP
  EXECUTE format('ALTER TABLE public.support_tickets DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE support_tickets
 ADD CONSTRAINT support_tickets_sla_source_check CHECK(sla_source IN ('synthetic_default','settings')),
 ADD COLUMN reopen_days integer NOT NULL DEFAULT 14 CHECK(reopen_days BETWEEN 1 AND 90);
GRANT INSERT(reopen_days) ON support_tickets TO etravel_runtime;

CREATE OR REPLACE FUNCTION support_ticket_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 desk boolean := public.actor_support_desk();
BEGIN
 IF (NEW.id,NEW.reference,NEW.tenant_id,NEW.requester_id,NEW.requester_side,NEW.category,
     NEW.kind,NEW.link_kind,NEW.link_id,NEW.link_reference,NEW.case_reference,NEW.routed_to,
     NEW.insurer_tenant_id,NEW.formal_path,NEW.sla_source,NEW.sla_version,
     NEW.first_response_hours,NEW.resolution_hours,NEW.reopen_days,NEW.synthetic,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.reference,OLD.tenant_id,OLD.requester_id,OLD.requester_side,OLD.category,
     OLD.kind,OLD.link_kind,OLD.link_id,OLD.link_reference,OLD.case_reference,OLD.routed_to,
     OLD.insurer_tenant_id,OLD.formal_path,OLD.sla_source,OLD.sla_version,
     OLD.first_response_hours,OLD.resolution_hours,OLD.reopen_days,OLD.synthetic,OLD.created_at) THEN
  RAISE EXCEPTION 'Support ticket facts are immutable';
 END IF;
 IF OLD.status='closed' THEN
  RAISE EXCEPTION 'A closed support ticket cannot change' USING ERRCODE='check_violation';
 END IF;
 IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
    AND (NOT desk OR NEW.assignee_id IS DISTINCT FROM actor) THEN
  RAISE EXCEPTION 'Desk staff assign a ticket to themselves only';
 END IF;
 IF NEW.first_responded_at IS DISTINCT FROM OLD.first_responded_at THEN
  IF OLD.first_responded_at IS NOT NULL OR NOT desk THEN
   RAISE EXCEPTION 'The first desk response is stamped once, by the desk';
  END IF;
  NEW.first_responded_at := now();
 END IF;
 IF NEW.reopen_count IS DISTINCT FROM OLD.reopen_count
    OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
    OR NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
  RAISE EXCEPTION 'Ticket times are stamped by the database';
 END IF;
 IF NEW.status<>OLD.status THEN
  IF (OLD.status,NEW.status) NOT IN (
    ('new','open'),('new','waiting_on_requester'),('new','resolved'),
    ('open','waiting_on_requester'),('open','resolved'),
    ('waiting_on_requester','open'),('waiting_on_requester','resolved'),
    ('resolved','open'),('resolved','closed')) THEN
   RAISE EXCEPTION 'Invalid support ticket transition' USING ERRCODE='check_violation';
  END IF;
  IF NOT desk AND (OLD.status,NEW.status) NOT IN (
    ('waiting_on_requester','open'),('resolved','open'),('resolved','closed')) THEN
   RAISE EXCEPTION 'Only the support desk makes this move';
  END IF;
  IF OLD.status='resolved' AND NEW.status='open' THEN
   IF OLD.resolved_at < now() - make_interval(days => OLD.reopen_days) THEN
    RAISE EXCEPTION 'The reopen window has passed' USING ERRCODE='check_violation';
   END IF;
   NEW.reopen_count := OLD.reopen_count + 1;
   NEW.resolved_at := NULL;
  ELSIF NEW.status='resolved' THEN
   NEW.resolved_at := now();
  ELSIF NEW.status='closed' THEN
   NEW.closed_at := now();
  END IF;
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
