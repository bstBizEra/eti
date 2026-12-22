-- Finance review of gateway payment notices (ADR-107; owner instruction 22 December 2026:
-- "build the review screen").
--
-- Migration 091 keeps every EASYPOS notice that does not fully match as REVIEW, with no runtime
-- grant on the table. This adds the two doors finance needs: a read function for finance and
-- admin of an operations organisation, and a function by which finance closes a reviewed notice
-- once with a fixed result. Closing never marks a payment paid, never moves money and never
-- changes the notice as received. No traveller name or document leaves these functions.
--
-- Rollback: DROP the two finance functions and the trigger, restore payment_event_match from
-- 091, then DROP the three columns (this loses the recorded results).

ALTER TABLE payment_provider_events
 ADD COLUMN resolution text
  CHECK(resolution IN ('refund_pending_provider','no_money_received','nothing_owed')),
 ADD COLUMN resolved_by uuid REFERENCES users(id),
 ADD COLUMN resolved_at timestamptz,
 ADD CONSTRAINT payment_provider_events_closed_check CHECK(
  (resolution IS NULL)=(resolved_by IS NULL) AND (resolution IS NULL)=(resolved_at IS NULL)
  AND (resolution IS NULL OR state='REVIEW'));
CREATE INDEX payment_provider_events_review ON payment_provider_events(received_at DESC)
 WHERE resolution IS NULL AND state<>'SETTLED';

-- What the gateway sent never changes, and a result is recorded once.
CREATE FUNCTION payment_provider_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.partner_id,NEW.reference,NEW.bill_id,NEW.paid_status,NEW.amount_kip,NEW.currency,
     NEW.paying_bank,NEW.payment_at,NEW.received_at)
    IS DISTINCT FROM
    (OLD.id,OLD.partner_id,OLD.reference,OLD.bill_id,OLD.paid_status,OLD.amount_kip,OLD.currency,
     OLD.paying_bank,OLD.payment_at,OLD.received_at) THEN
  RAISE EXCEPTION 'A payment notice is immutable';
 END IF;
 IF OLD.state IN ('SETTLED','REVIEW')
    AND (NEW.state,NEW.reason,NEW.attempt_id) IS DISTINCT FROM (OLD.state,OLD.reason,OLD.attempt_id) THEN
  RAISE EXCEPTION 'A finished payment notice is immutable';
 END IF;
 IF OLD.resolution IS NOT NULL AND (NEW.resolution,NEW.resolved_by,NEW.resolved_at)
    IS DISTINCT FROM (OLD.resolution,OLD.resolved_by,OLD.resolved_at) THEN
  RAISE EXCEPTION 'A payment notice is closed once';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_provider_events_guard BEFORE UPDATE ON payment_provider_events
 FOR EACH ROW EXECUTE FUNCTION payment_provider_event_guard();

-- As 091, plus `create_unfinished`: a notice whose QR request never finished no longer waits
-- for ever; it goes to review.
CREATE OR REPLACE FUNCTION payment_event_match(p_event uuid, p_partner text)
 RETURNS TABLE(state text, reason text, attempt_id uuid, tenant_id uuid, user_id uuid, role text)
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 e public.payment_provider_events%ROWTYPE;
 a public.payment_attempts%ROWTYPE;
 r public.payment_gateway_requests%ROWTYPE;
 why text;
BEGIN
 SELECT * INTO e FROM public.payment_provider_events x WHERE x.id=p_event FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF e.state IN ('SETTLED','REVIEW') THEN
  RETURN QUERY SELECT e.state,e.reason,NULL::uuid,NULL::uuid,NULL::uuid,NULL::text; RETURN;
 END IF;
 SELECT * INTO a FROM public.payment_attempts x
  WHERE x.reference=e.reference AND x.provider='easypos-sandbox';
 SELECT * INTO r FROM public.payment_gateway_requests x WHERE x.attempt_id=a.id;
 IF a.id IS NULL OR r.attempt_id IS NULL THEN why := 'unknown_reference';
 ELSIF e.partner_id<>p_partner OR e.partner_id<>r.partner_id THEN why := 'partner_mismatch';
 ELSIF e.currency<>a.currency THEN why := 'currency_mismatch';
 ELSIF e.amount_kip*100<>a.amount_minor THEN why := 'amount_mismatch';
 ELSIF r.provider_ref IS NOT NULL AND e.bill_id<>r.provider_ref THEN why := 'bill_mismatch';
 -- FNLD is the only success value the partner API documents; no other value is guessed.
 ELSIF e.paid_status<>'FNLD' THEN why := 'status_unknown';
 ELSIF a.status='SUCCEEDED' THEN why := 'already_paid';
 ELSIF a.status<>'PENDING' OR coalesce(e.payment_at,e.received_at) > a.expires_at + interval '1 minute'
  THEN why := 'late_payment';
 ELSIF NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=r.started_by
   AND m.tenant_id=r.tenant_id AND m.active AND m.role=r.started_role) THEN why := 'payer_inactive';
 -- A create is repeated for 270 seconds at most, so after an hour its bill id never comes.
 ELSIF r.provider_ref IS NULL AND e.received_at < now() - interval '1 hour' THEN why := 'create_unfinished';
 ELSIF r.provider_ref IS NULL THEN
  RETURN QUERY SELECT 'RECEIVED'::text,'awaiting_create'::text,NULL::uuid,NULL::uuid,NULL::uuid,NULL::text;
  RETURN;
 END IF;
 IF why IS NOT NULL THEN
  UPDATE public.payment_provider_events x SET state='REVIEW',reason=why,finished_at=now(),
   attempt_id=CASE WHEN why='unknown_reference' THEN NULL ELSE a.id END WHERE x.id=p_event;
  RETURN QUERY SELECT 'REVIEW'::text,why,NULL::uuid,NULL::uuid,NULL::uuid,NULL::text; RETURN;
 END IF;
 UPDATE public.payment_provider_events x SET state='MATCHED',attempt_id=a.id WHERE x.id=p_event;
 RETURN QUERY SELECT 'MATCHED'::text,NULL::text,a.id,r.tenant_id,r.started_by,r.started_role;
END $$;

-- Notices finance looks at: every one kept for review, and any still open after 10 minutes
-- (`stuck`), because settling was interrupted or its QR request never finished.
CREATE FUNCTION finance_payment_notices()
 RETURNS TABLE(id uuid, received_at timestamptz, reference text, bill_id text, paid_status text,
  amount_minor bigint, currency text, paying_bank text, payment_at timestamptz, deliveries integer,
  stuck boolean, reason text, case_reference text, expected_minor bigint, expected_currency text,
  payment_status text, resolution text, resolved_by_name text, resolved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT e.id,e.received_at,e.reference,e.bill_id,e.paid_status,e.amount_kip*100,e.currency,
  e.paying_bank,e.payment_at,e.deliveries,e.state<>'REVIEW',e.reason,c.reference,a.amount_minor,
  a.currency,p.status,e.resolution,u.name,e.resolved_at
 FROM public.payment_provider_events e
 LEFT JOIN public.payment_attempts a ON a.reference=e.reference AND a.provider='easypos-sandbox'
 LEFT JOIN public.payments p ON p.id=a.payment_id
 LEFT JOIN public.quotes q ON q.id=p.quote_id
 LEFT JOIN public.cases c ON c.id=q.case_id
 LEFT JOIN public.users u ON u.id=e.resolved_by
 WHERE public.actor_finance_role() IS NOT NULL
  AND (e.state='REVIEW' OR (e.state IN ('RECEIVED','MATCHED')
   AND e.received_at < now() - interval '10 minutes')) $$;

-- Closes one reviewed notice. False when it is missing, not in review or already closed.
CREATE FUNCTION finance_notice_resolve(p_event uuid, p_resolution text) RETURNS boolean
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF public.actor_operations_role() IS DISTINCT FROM 'finance' THEN
  RAISE EXCEPTION 'Only operations finance closes a payment notice';
 END IF;
 UPDATE public.payment_provider_events SET resolution=p_resolution,resolved_at=now(),
  resolved_by=current_setting('app.user_id',true)::uuid
  WHERE id=p_event AND state='REVIEW' AND resolution IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION finance_payment_notices(), finance_notice_resolve(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_payment_notices(), finance_notice_resolve(uuid,text)
 TO etravel_runtime;
