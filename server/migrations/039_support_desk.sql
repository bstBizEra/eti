-- Phase 3 step 7: disputes and support (ADR-045). Ships dark behind `support.desk`.
--
-- A traveller (customer) or an agency member (preparer/submitter) opens a support ticket in
-- their own tenant, optionally linked to one object they can already see: their case, a
-- submitted refund request, their claim or a guarantee of payment (GOP) on their case. The
-- eTravel desk (operations admin/staff, migration 027) works the queue across tenants.
--
-- Separate from the refund, claim and GOP state machines: a ticket NEVER changes a refund,
-- claim or GOP row. A complaint about an insurer decision (or a refund review request) is
-- routed to that object's insurer as a read-only "complaint received" item with minimal
-- fields (support_insurer_complaints() below); the claim appeal of ADR-041 stays the formal
-- path and the ticket only records whether one is open or available.
--
-- Message text is sealed by the API with AES-256-GCM (ticket tenant:message id as associated
-- data) and never enters audit rows or logs. Internal desk notes are never readable by the
-- requester or the insurer. Status: new -> open -> waiting_on_requester -> resolved -> closed,
-- reopen of a resolved ticket within 14 days (supportReopenDays in shared/support.ts).
-- SLA targets are the labelled synthetic constants in shared/support.ts, copied onto the
-- ticket at opening (hours and version), so a later change never moves an existing target.
-- Synthetic only: no staffed support desk, hours or complaint regulation exist yet.

INSERT INTO feature_flags(key,description) VALUES
 ('support.desk','Support tickets, eTravel support desk and complaint routing to insurers (ADR-045). Synthetic; no staffed desk.');

-- Desk staff: active operations admin or staff in their own operations tenant. Finance and
-- every other role are not desk staff.
CREATE FUNCTION actor_support_desk() RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce(public.actor_operations_role() IN ('admin','staff'),false) $$;
REVOKE ALL ON FUNCTION actor_support_desk() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_support_desk() TO etravel_runtime;

-- The requesting side of the selected membership: 'traveller' (customer) or 'agency'
-- (preparer/submitter), NULL for every other role.
CREATE FUNCTION actor_support_side() RETURNS text
 LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT CASE m.role WHEN 'customer' THEN 'traveller' WHEN 'preparer' THEN 'agency'
  WHEN 'submitter' THEN 'agency' END
 FROM public.memberships m
 WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id::text=current_setting('app.tenant_id',true) AND m.active
  AND m.role IN ('customer','preparer','submitter') $$;
REVOKE ALL ON FUNCTION actor_support_side() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_support_side() TO etravel_runtime;

-- A GOP is not readable by the traveller (ADR-042). For the case owner only (the same test
-- as gop_for_case_owner), this returns what routing needs: references, the routed insurer
-- tenant and whether the insurer decided. Never amounts, category, documents or messages.
CREATE FUNCTION support_gop_link(p_gop uuid)
 RETURNS TABLE(reference text, case_reference text, insurer_tenant_id uuid, decided boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT g.reference,c.reference,g.insurer_tenant_id,g.decision_status<>'pending'
 FROM public.gop_requests g
 JOIN public.cases c ON c.id=g.case_id AND c.tenant_id=g.case_tenant_id
 WHERE g.id=p_gop AND g.submitted_at IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.gop_for_case_owner(g.case_id) o WHERE o.id=g.id) $$;
REVOKE ALL ON FUNCTION support_gop_link(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_gop_link(uuid) TO etravel_runtime;

-- What a ticket may link to, as the ACTOR sees it. SECURITY INVOKER: cases, refund requests
-- and claims are read under their own RLS, so an object the actor cannot see returns no row.
-- `appeal` is the ADR-041 formal path of a claim: 'claim_appeal_open' while an appeal awaits
-- its decision, 'claim_appeal_available' while a declined or partial first decision can still
-- be appealed, else NULL.
CREATE FUNCTION support_link_facts(p_kind text, p_id uuid)
 RETURNS TABLE(reference text, case_reference text, insurer_tenant_id uuid, decided boolean,
  appeal text)
 LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT c.reference,c.reference,NULL::uuid,false,NULL::text
  FROM public.cases c WHERE p_kind='case' AND c.id=p_id
 UNION ALL
 SELECT r.reference,r.case_reference,r.insurer_tenant_id,r.decision_status<>'pending',NULL
  FROM public.refund_requests r
  WHERE p_kind='refund' AND r.id=p_id AND r.request_status<>'draft'
   AND EXISTS(SELECT 1 FROM public.cases c WHERE c.id=r.case_id)
 UNION ALL
 SELECT k.reference,k.case_reference,k.insurer_tenant_id,
  EXISTS(SELECT 1 FROM public.claim_decisions d WHERE d.claim_id=k.id),
  CASE
   WHEN EXISTS(SELECT 1 FROM public.claim_appeals a WHERE a.claim_id=k.id)
    AND NOT EXISTS(SELECT 1 FROM public.claim_decisions d WHERE d.claim_id=k.id AND d.round=2)
    THEN 'claim_appeal_open'
   WHEN k.money_status='not_started' AND k.request_status NOT IN ('withdrawn','closed')
    AND NOT EXISTS(SELECT 1 FROM public.claim_appeals a WHERE a.claim_id=k.id)
    AND EXISTS(SELECT 1 FROM public.claim_decisions d WHERE d.claim_id=k.id AND d.round=1
     AND d.outcome IN ('declined','partially_approved'))
    THEN 'claim_appeal_available'
  END
  FROM public.claims k
  WHERE p_kind='claim' AND k.id=p_id AND k.request_status<>'draft'
   AND k.owner_id::text=current_setting('app.user_id',true)
   AND k.tenant_id::text=current_setting('app.tenant_id',true)
 UNION ALL
 SELECT g.reference,g.case_reference,g.insurer_tenant_id,g.decided,NULL
  FROM public.support_gop_link(p_id) g WHERE p_kind='gop' $$;
REVOKE ALL ON FUNCTION support_link_facts(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_link_facts(text,uuid) TO etravel_runtime;

CREATE TABLE support_tickets (
 id uuid PRIMARY KEY,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^TKT-[0-9A-F]{8}$'),
 -- The requester's tenant; the ticket never moves to another tenant.
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 requester_id uuid NOT NULL REFERENCES users(id),
 requester_side text NOT NULL CHECK(requester_side IN ('traveller','agency')),
 category text NOT NULL CHECK(category IN ('payment','refund','claim','guarantee_of_payment',
  'policy','technical','complaint','other')),
 -- support: a question; complaint: a complaint about eTravel or the service; decision_dispute:
 -- a complaint or dispute about an insurer's refund, claim or GOP decision; refund_review: a
 -- request that the insurer reviews a refund decision (ADR-040 has no appeal).
 kind text NOT NULL CHECK(kind IN ('support','complaint','decision_dispute','refund_review')),
 link_kind text CHECK(link_kind IN ('case','refund','claim','gop')),
 link_id uuid,
 link_reference text CHECK(link_reference IS NULL OR link_reference ~ '^[A-Z]{2,4}-[A-Z0-9-]{1,40}$'),
 case_reference text CHECK(case_reference IS NULL OR length(case_reference) BETWEEN 3 AND 40),
 routed_to text NOT NULL DEFAULT 'etravel' CHECK(routed_to IN ('etravel','insurer')),
 insurer_tenant_id uuid REFERENCES organisations(id),
 formal_path text CHECK(formal_path IN ('claim_appeal_open','claim_appeal_available')),
 status text NOT NULL DEFAULT 'new'
  CHECK(status IN ('new','open','waiting_on_requester','resolved','closed')),
 assignee_id uuid REFERENCES users(id),
 -- SLA targets copied at opening from the labelled synthetic constants (shared/support.ts).
 sla_source text NOT NULL CHECK(sla_source='synthetic_default'),
 sla_version text NOT NULL CHECK(sla_version ~ '^[a-z0-9.-]{1,40}$'),
 first_response_hours integer NOT NULL CHECK(first_response_hours BETWEEN 1 AND 720),
 resolution_hours integer NOT NULL CHECK(resolution_hours BETWEEN 1 AND 2160),
 first_responded_at timestamptz,
 resolved_at timestamptz,
 closed_at timestamptz,
 reopen_count integer NOT NULL DEFAULT 0 CHECK(reopen_count >= 0),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,tenant_id),
 CHECK(resolution_hours >= first_response_hours),
 CHECK((link_kind IS NULL) = (link_id IS NULL)),
 CHECK((link_kind IS NULL) = (link_reference IS NULL)),
 CHECK(link_kind IS NOT NULL OR case_reference IS NULL),
 CHECK((routed_to='insurer') = (insurer_tenant_id IS NOT NULL)),
 CHECK(routed_to='etravel' OR (kind IN ('decision_dispute','refund_review')
  AND link_kind IN ('refund','claim','gop'))),
 CHECK(kind<>'decision_dispute' OR link_kind IN ('refund','claim','gop')),
 CHECK(kind<>'refund_review' OR (link_kind='refund' AND routed_to='insurer')),
 CHECK(formal_path IS NULL OR link_kind='claim'),
 -- Claims and GOP belong to the traveller; agencies never read them.
 CHECK(requester_side='traveller' OR link_kind IS NULL OR link_kind IN ('case','refund')),
 CHECK((status IN ('resolved','closed')) = (resolved_at IS NOT NULL) OR status='closed'),
 CHECK((status='closed') = (closed_at IS NOT NULL))
);
CREATE INDEX support_tickets_requester ON support_tickets(tenant_id,requester_id,created_at DESC);
CREATE INDEX support_tickets_queue ON support_tickets(status,created_at);
CREATE INDEX support_tickets_insurer ON support_tickets(insurer_tenant_id,created_at DESC)
 WHERE routed_to='insurer';

-- Facts are immutable. The desk moves any allowed transition and assigns a ticket to itself
-- only; the requesting side may only answer (waiting_on_requester -> open), reopen a resolved
-- ticket inside the window, or close a resolved ticket. The database stamps every time.
CREATE FUNCTION support_ticket_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 desk boolean := public.actor_support_desk();
BEGIN
 IF (NEW.id,NEW.reference,NEW.tenant_id,NEW.requester_id,NEW.requester_side,NEW.category,
     NEW.kind,NEW.link_kind,NEW.link_id,NEW.link_reference,NEW.case_reference,NEW.routed_to,
     NEW.insurer_tenant_id,NEW.formal_path,NEW.sla_source,NEW.sla_version,
     NEW.first_response_hours,NEW.resolution_hours,NEW.synthetic,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.reference,OLD.tenant_id,OLD.requester_id,OLD.requester_side,OLD.category,
     OLD.kind,OLD.link_kind,OLD.link_id,OLD.link_reference,OLD.case_reference,OLD.routed_to,
     OLD.insurer_tenant_id,OLD.formal_path,OLD.sla_source,OLD.sla_version,
     OLD.first_response_hours,OLD.resolution_hours,OLD.synthetic,OLD.created_at) THEN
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
   IF OLD.resolved_at < now() - interval '14 days' THEN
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
CREATE TRIGGER support_tickets_guard BEFORE UPDATE ON support_tickets
 FOR EACH ROW EXECUTE FUNCTION support_ticket_guard();
CREATE TRIGGER support_tickets_no_delete BEFORE DELETE ON support_tickets
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Thread. Requester messages and desk replies are visible to both sides; `internal` desk
-- notes only to the desk. Attachments: an own ADR-023 upload (metadata copied), requester
-- side only, only while `platform.uploads` is on (checked by the API).
CREATE TABLE support_messages (
 id uuid PRIMARY KEY,
 ticket_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 author_id uuid NOT NULL REFERENCES users(id),
 side text NOT NULL CHECK(side IN ('requester','desk')),
 internal boolean NOT NULL DEFAULT false,
 body_cipher text NOT NULL CHECK(length(body_cipher) BETWEEN 20 AND 12000),
 upload_id uuid REFERENCES uploads(id),
 media_type text CHECK(media_type IN ('application/pdf','image/jpeg','image/png')),
 byte_size integer CHECK(byte_size BETWEEN 1 AND 10485760),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(ticket_id,tenant_id) REFERENCES support_tickets(id,tenant_id),
 CHECK(NOT internal OR side='desk'),
 CHECK(upload_id IS NULL OR side='requester'),
 CHECK((upload_id IS NULL) = (media_type IS NULL) AND (upload_id IS NULL) = (byte_size IS NULL))
);
CREATE INDEX support_messages_ticket ON support_messages(ticket_id,created_at,id);
CREATE TRIGGER support_messages_immutable BEFORE UPDATE OR DELETE ON support_messages
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Timeline: written only by the SECURITY DEFINER trigger below. Status, assignment and
-- routing only; never message text.
CREATE TABLE support_ticket_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ticket_id uuid NOT NULL REFERENCES support_tickets(id),
 kind text NOT NULL CHECK(kind IN ('opened','status','assigned','first_response','routed_insurer')),
 from_status text,
 to_status text,
 actor_id uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_ticket_events_ticket ON support_ticket_events(ticket_id,id);
CREATE TRIGGER support_ticket_events_immutable BEFORE UPDATE OR DELETE ON support_ticket_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE FUNCTION support_ticket_log() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO public.support_ticket_events(ticket_id,kind,to_status,actor_id)
   VALUES(NEW.id,'opened',NEW.status,actor);
  IF NEW.routed_to='insurer' THEN
   INSERT INTO public.support_ticket_events(ticket_id,kind,actor_id)
    VALUES(NEW.id,'routed_insurer',actor);
  END IF;
  RETURN NULL;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  INSERT INTO public.support_ticket_events(ticket_id,kind,from_status,to_status,actor_id)
   VALUES(NEW.id,'status',OLD.status,NEW.status,actor);
 END IF;
 IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
  INSERT INTO public.support_ticket_events(ticket_id,kind,actor_id) VALUES(NEW.id,'assigned',actor);
 END IF;
 IF NEW.first_responded_at IS DISTINCT FROM OLD.first_responded_at THEN
  INSERT INTO public.support_ticket_events(ticket_id,kind,actor_id)
   VALUES(NEW.id,'first_response',actor);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION support_ticket_log() FROM PUBLIC;
CREATE TRIGGER support_tickets_log AFTER INSERT OR UPDATE ON support_tickets
 FOR EACH ROW EXECUTE FUNCTION support_ticket_log();

-- Row access.
--  * Traveller: own tickets in the selected tenant.
--  * Agency (preparer/submitter): every agency-side ticket of the selected tenant.
--  * Desk (operations admin/staff): every ticket.
--  * Insurers, finance, hospitals, border, government and reviewers: no row. An insurer reads
--    the minimal complaint items routed to it through support_insurer_complaints() only.
CREATE FUNCTION support_requester_sees(p_tenant uuid, p_requester uuid, p_side text)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT p_tenant::text=current_setting('app.tenant_id',true)
  AND public.actor_support_side()=p_side
  AND (p_side='agency' OR p_requester::text=current_setting('app.user_id',true)) $$;
REVOKE ALL ON FUNCTION support_requester_sees(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_requester_sees(uuid,uuid,text) TO etravel_runtime;

ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY support_tickets_read ON support_tickets FOR SELECT USING(
 support_requester_sees(tenant_id,requester_id,requester_side) OR actor_support_desk());
CREATE POLICY support_tickets_open ON support_tickets FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND requester_id::text=current_setting('app.user_id',true)
 AND requester_side=actor_support_side()
 AND status='new' AND assignee_id IS NULL AND first_responded_at IS NULL
 AND (link_kind IS NULL OR EXISTS(
  SELECT 1 FROM support_link_facts(support_tickets.link_kind,support_tickets.link_id) f
  WHERE f.reference=support_tickets.link_reference
   AND f.case_reference IS NOT DISTINCT FROM support_tickets.case_reference
   AND f.appeal IS NOT DISTINCT FROM support_tickets.formal_path
   AND (support_tickets.kind NOT IN ('decision_dispute','refund_review') OR f.decided)
   AND (support_tickets.routed_to='etravel'
    OR f.insurer_tenant_id=support_tickets.insurer_tenant_id))));
CREATE POLICY support_tickets_move ON support_tickets FOR UPDATE USING(
 support_requester_sees(tenant_id,requester_id,requester_side) OR actor_support_desk())
 WITH CHECK(support_requester_sees(tenant_id,requester_id,requester_side) OR actor_support_desk());
GRANT SELECT ON support_tickets TO etravel_runtime;
GRANT INSERT(id,reference,tenant_id,requester_id,requester_side,category,kind,link_kind,link_id,
 link_reference,case_reference,routed_to,insurer_tenant_id,formal_path,sla_source,sla_version,
 first_response_hours,resolution_hours) ON support_tickets TO etravel_runtime;
GRANT UPDATE(status,assignee_id,first_responded_at) ON support_tickets TO etravel_runtime;

ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY support_messages_read ON support_messages FOR SELECT USING(
 actor_support_desk()
 OR (NOT internal AND EXISTS(SELECT 1 FROM support_tickets t
  WHERE t.id=support_messages.ticket_id
   AND support_requester_sees(t.tenant_id,t.requester_id,t.requester_side))));
CREATE POLICY support_messages_add ON support_messages FOR INSERT WITH CHECK(
 author_id::text=current_setting('app.user_id',true)
 AND ((side='desk' AND actor_support_desk() AND EXISTS(SELECT 1 FROM support_tickets t
   WHERE t.id=support_messages.ticket_id AND t.tenant_id=support_messages.tenant_id
    AND t.status<>'closed'))
  OR (side='requester' AND NOT internal AND EXISTS(SELECT 1 FROM support_tickets t
   WHERE t.id=support_messages.ticket_id AND t.tenant_id=support_messages.tenant_id
    AND t.status IN ('new','open','waiting_on_requester')
    AND support_requester_sees(t.tenant_id,t.requester_id,t.requester_side))))
 AND (upload_id IS NULL OR EXISTS(SELECT 1 FROM uploads u
  WHERE u.id=support_messages.upload_id
   AND u.uploaded_by::text=current_setting('app.user_id',true)
   AND u.tenant_id=support_messages.tenant_id AND u.deleted_at IS NULL
   AND u.purpose='supporting_document' AND u.media_type=support_messages.media_type
   AND u.byte_size=support_messages.byte_size)));
GRANT SELECT ON support_messages TO etravel_runtime;
GRANT INSERT(id,ticket_id,tenant_id,author_id,side,internal,body_cipher,upload_id,media_type,
 byte_size) ON support_messages TO etravel_runtime;

ALTER TABLE support_ticket_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY support_ticket_events_read ON support_ticket_events FOR SELECT USING(
 EXISTS(SELECT 1 FROM support_tickets t WHERE t.id=support_ticket_events.ticket_id));
GRANT SELECT ON support_ticket_events TO etravel_runtime;

-- The insurer's read-only "complaint received" items: complaints and review requests about
-- its own refund, claim or GOP decisions. Minimal fields: no requester identity, no message
-- text, no internal notes. The insurer cannot change the ticket.
CREATE FUNCTION support_insurer_complaints()
 RETURNS TABLE(id uuid, reference text, category text, kind text, link_kind text,
  link_reference text, formal_path text, status text, created_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT t.id,t.reference,t.category,t.kind,t.link_kind,t.link_reference,t.formal_path,
  CASE WHEN t.status IN ('resolved','closed') THEN 'closed_by_etravel' ELSE 'with_etravel' END,
  t.created_at
 FROM public.support_tickets t
 WHERE t.routed_to='insurer' AND public.actor_is_insurer_of(t.insurer_tenant_id)
 ORDER BY t.created_at DESC LIMIT 200 $$;
REVOKE ALL ON FUNCTION support_insurer_complaints() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_insurer_complaints() TO etravel_runtime;

-- Desk actions join the console audit trail as `support.*` with the ticket reference only:
-- never message text, notes or the requester's identity.
-- Every redefinition of this CHECK lists all console audit prefixes (rules: 033, sos: 037,
-- support: 039), so the result is the same whichever migration a database applies last.
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check
 CHECK(action ~ '^(member|role|pii|rules|sos|support)\.[a-z_]{2,40}$');
