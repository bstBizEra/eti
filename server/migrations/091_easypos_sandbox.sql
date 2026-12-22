-- EASYPOS (UniPay+) LaoQR gateway, sandbox only (ADR-106; owner instruction 22 December 2026:
-- "Yes, EASYPOS start add payment gateway to UniTrust-eTI").
--
-- A LaoQR attempt can now come from the EASYPOS partner API instead of the simulator: eTravel
-- signs a create request, shows the QR it returns and settles the attempt when the gateway's
-- payment notice arrives. This build talks to a mock or an EASYPOS sandbox only, so every
-- attempt stays synthetic (the CHECK(synthetic) constraints of 002 and 022 are unchanged) and
-- a payment is still SIMULATED_SUCCEEDED. Real money needs its own migration and decision.
--
-- The notice is unsigned (partner API v1.0), so the database repeats the checks: a gateway
-- attempt can only succeed after payment_event_match found a notice whose reference, partner,
-- bill, amount, currency and status equal the stored request.
--
-- Rollback: DROP the seven functions below (restore payment_attempt_guard from 022), DROP
-- payment_provider_events and payment_gateway_requests, REVOKE UPDATE(qr_payload), and put
-- back the CHECKs of 022 and 038 after no attempt or finance line has an ET reference.

-- 1. Attempts: a second provider with its own reference form (exactly 14 characters, the
--    gateway's `uuid`). Its QR arrives after the row is committed, so it may be NULL first.
ALTER TABLE payment_attempts
 DROP CONSTRAINT payment_attempts_provider_check,
 DROP CONSTRAINT payment_attempts_reference_check,
 DROP CONSTRAINT payment_attempts_qr_payload_check,
 DROP CONSTRAINT payment_attempts_check1;
ALTER TABLE payment_attempts
 ADD CONSTRAINT payment_attempts_provider_check
  CHECK(provider IN ('demo-simulator','easypos-sandbox')),
 ADD CONSTRAINT payment_attempts_reference_check CHECK(CASE provider
  WHEN 'demo-simulator' THEN reference ~ '^DEMO-[0-9A-F]{8}-[0-9]{2}$'
  ELSE reference ~ '^ET[0-9A-HJKMNP-TV-Z]{12}$' END),
 ADD CONSTRAINT payment_attempts_qr_check CHECK(CASE
  WHEN provider='demo-simulator' AND method='lao_qr'
   THEN qr_payload IS NOT NULL AND qr_payload LIKE 'ETRAVEL-DEMO|%' AND length(qr_payload) <= 512
  WHEN provider='demo-simulator' THEN qr_payload IS NULL
  ELSE method='lao_qr' AND (qr_payload IS NULL OR length(qr_payload) BETWEEN 8 AND 1024) END),
 ADD CONSTRAINT payment_attempts_tenant_key UNIQUE(id,tenant_id);
-- Finance copies these references into settlement imports and statements (038).
ALTER TABLE finance_settlement_lines
 DROP CONSTRAINT finance_settlement_lines_provider_reference_check,
 ADD CONSTRAINT finance_settlement_lines_provider_reference_check CHECK(
  provider_reference ~ '^(DEMO-[0-9A-F]{8}-[0-9]{2}|ET[0-9A-HJKMNP-TV-Z]{12})$');
ALTER TABLE finance_statement_lines
 DROP CONSTRAINT finance_statement_lines_source_reference_check,
 ADD CONSTRAINT finance_statement_lines_source_reference_check CHECK(
  source_reference ~ '^(DEMO-[0-9A-F]{8}-[0-9]{2}|RFD-[0-9A-F]{8}|ET[0-9A-HJKMNP-TV-Z]{12})$');

-- 2. The create request of a gateway attempt, kept so a timeout is retried byte for byte. The
--    signature is never stored (it is deterministic and rebuilt); no key or personal data.
CREATE TABLE payment_gateway_requests (
 attempt_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 partner_id text NOT NULL CHECK(length(partner_id) BETWEEN 1 AND 64),
 body text NOT NULL CHECK(length(body) <= 2000),
 request_timestamp text NOT NULL CHECK(length(request_timestamp) <= 40),
 nonce text NOT NULL UNIQUE CHECK(nonce ~ '^[A-Za-z0-9._~-]{16,128}$'),
 idempotency_key text NOT NULL UNIQUE CHECK(idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
 correlation_id uuid NOT NULL,
 -- Who asked to pay, in which role: the settlement acts for this purchaser in this tenant.
 started_by uuid NOT NULL REFERENCES users(id),
 started_role text NOT NULL CHECK(started_role IN ('customer','submitter')),
 created_at timestamptz NOT NULL DEFAULT now(),
 -- The gateway's transactionId (a notice's billId) and its last safe error code.
 provider_ref text CHECK(length(provider_ref) BETWEEN 1 AND 100),
 gateway_code text CHECK(gateway_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
 FOREIGN KEY(attempt_id,tenant_id) REFERENCES payment_attempts(id,tenant_id),
 UNIQUE(partner_id,provider_ref)
);
CREATE FUNCTION payment_gateway_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-'provider_ref'-'gateway_code') IS DISTINCT FROM (to_jsonb(OLD)-'provider_ref'-'gateway_code')
  OR (OLD.provider_ref IS NOT NULL AND NEW.provider_ref IS DISTINCT FROM OLD.provider_ref) THEN
  RAISE EXCEPTION 'A gateway request is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_gateway_requests_guard BEFORE UPDATE ON payment_gateway_requests
 FOR EACH ROW EXECUTE FUNCTION payment_gateway_request_guard();
CREATE TRIGGER payment_gateway_requests_no_delete BEFORE DELETE ON payment_gateway_requests
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE payment_gateway_requests ENABLE ROW LEVEL SECURITY;
-- As payment_attempts (022): the selected tenant, and an attempt the actor can see.
CREATE POLICY payment_gateway_requests_scope ON payment_gateway_requests
 USING(tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM payment_attempts a WHERE a.id=attempt_id))
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true)
  AND started_by::text=current_setting('app.user_id',true)
  AND EXISTS(SELECT 1 FROM payment_attempts a WHERE a.id=attempt_id));
GRANT SELECT ON payment_gateway_requests TO etravel_runtime;
GRANT INSERT(attempt_id,tenant_id,partner_id,body,request_timestamp,nonce,idempotency_key,
 correlation_id,started_by,started_role) ON payment_gateway_requests TO etravel_runtime;
GRANT UPDATE(provider_ref,gateway_code) ON payment_gateway_requests TO etravel_runtime;

-- 3. Payment notices as received. Unsigned input from outside: no runtime grant and no policy,
--    only the definer functions below. The dedupe key holds every compared field, so a false
--    notice for a bill can never make the true one look like a duplicate.
CREATE TABLE payment_provider_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id text NOT NULL CHECK(length(partner_id) BETWEEN 1 AND 64),
 reference text NOT NULL CHECK(length(reference) BETWEEN 1 AND 64),
 bill_id text NOT NULL CHECK(length(bill_id) BETWEEN 1 AND 100),
 paid_status text NOT NULL CHECK(length(paid_status) BETWEEN 1 AND 32),
 amount_kip bigint NOT NULL CHECK(amount_kip > 0),
 currency text NOT NULL CHECK(length(currency) BETWEEN 1 AND 8),
 paying_bank text CHECK(length(paying_bank) <= 64),
 payment_at timestamptz,
 state text NOT NULL DEFAULT 'RECEIVED' CHECK(state IN ('RECEIVED','MATCHED','SETTLED','REVIEW')),
 reason text CHECK(reason ~ '^[a-z][a-z_]{0,39}$'),
 attempt_id uuid REFERENCES payment_attempts(id),
 deliveries integer NOT NULL DEFAULT 1,
 received_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 UNIQUE(partner_id,bill_id,paid_status,reference,amount_kip,currency),
 CHECK((state IN ('SETTLED','REVIEW'))=(finished_at IS NOT NULL)),
 CHECK(state NOT IN ('MATCHED','SETTLED') OR attempt_id IS NOT NULL)
);
CREATE INDEX payment_provider_events_open ON payment_provider_events(reference)
 WHERE state IN ('RECEIVED','MATCHED');
CREATE TRIGGER payment_provider_events_no_delete BEFORE DELETE ON payment_provider_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE payment_provider_events ENABLE ROW LEVEL SECURITY;

-- Records a notice durably; a repeat only counts another delivery.
CREATE FUNCTION payment_event_record(p_partner text, p_reference text, p_bill text,
 p_status text, p_amount_kip bigint, p_currency text, p_bank text, p_payment_at timestamptz)
 RETURNS uuid LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.payment_provider_events(partner_id,reference,bill_id,paid_status,amount_kip,
  currency,paying_bank,payment_at)
  VALUES(p_partner,p_reference,p_bill,p_status,p_amount_kip,p_currency,p_bank,p_payment_at)
  ON CONFLICT(partner_id,bill_id,paid_status,reference,amount_kip,currency)
   DO UPDATE SET deliveries=payment_provider_events.deliveries+1
  RETURNING id $$;

-- Compares one open notice with the stored request. Returns the purchaser context only for a
-- full match; anything else is closed for review with a reason, or stays RECEIVED while the
-- create reply (the bill id) is not stored yet.
CREATE FUNCTION payment_event_match(p_event uuid, p_partner text)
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

-- Closes a matched notice in the settlement's own transaction.
CREATE FUNCTION payment_event_finish(p_event uuid, p_state text, p_reason text) RETURNS boolean
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_state NOT IN ('SETTLED','REVIEW') THEN RAISE EXCEPTION 'Unknown notice state %', p_state; END IF;
 UPDATE public.payment_provider_events SET state=p_state,reason=p_reason,finished_at=now()
  WHERE id=p_event AND state='MATCHED';
 RETURN FOUND;
END $$;

-- Notices still open for one reference: early (before the create reply) or interrupted.
CREATE FUNCTION payment_events_open(p_reference text) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT id FROM public.payment_provider_events
  WHERE reference=p_reference AND state IN ('RECEIVED','MATCHED') ORDER BY received_at LIMIT 10 $$;

-- True when a matched notice stands behind the attempt; read by the guard trigger.
CREATE FUNCTION payment_attempt_confirmed(p_attempt uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.payment_provider_events
  WHERE attempt_id=p_attempt AND state='MATCHED') $$;

REVOKE ALL ON FUNCTION
 payment_event_record(text,text,text,text,bigint,text,text,timestamptz),
 payment_event_match(uuid,text), payment_event_finish(uuid,text,text),
 payment_events_open(text), payment_attempt_confirmed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 payment_event_record(text,text,text,text,bigint,text,text,timestamptz),
 payment_event_match(uuid,text), payment_event_finish(uuid,text,text),
 payment_events_open(text), payment_attempt_confirmed(uuid) TO etravel_runtime;

-- 4. The attempt guard of 022, plus: a gateway QR is written once while PENDING, and a gateway
--    attempt succeeds only behind a matched notice.
CREATE OR REPLACE FUNCTION payment_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.payment_id,NEW.tenant_id,NEW.attempt_no,NEW.method,NEW.provider,NEW.reference,
     NEW.amount_minor,NEW.currency,NEW.created_at,NEW.synthetic)
    IS DISTINCT FROM
    (OLD.id,OLD.payment_id,OLD.tenant_id,OLD.attempt_no,OLD.method,OLD.provider,OLD.reference,
     OLD.amount_minor,OLD.currency,OLD.created_at,OLD.synthetic) THEN
  RAISE EXCEPTION 'Payment attempts are immutable';
 END IF;
 IF NEW.qr_payload IS DISTINCT FROM OLD.qr_payload AND NOT
    (OLD.provider='easypos-sandbox' AND OLD.status='PENDING' AND OLD.qr_payload IS NULL) THEN
  RAISE EXCEPTION 'Payment attempts are immutable';
 END IF;
 IF NEW.expires_at > OLD.expires_at THEN
  RAISE EXCEPTION 'A payment attempt cannot be extended';
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  IF OLD.status <> 'PENDING' THEN
   RAISE EXCEPTION 'A payment attempt outcome only moves once from PENDING';
  END IF;
  IF NEW.status='SUCCEEDED' AND OLD.provider='easypos-sandbox'
     AND NOT payment_attempt_confirmed(OLD.id) THEN
   RAISE EXCEPTION 'A gateway attempt succeeds only on a matched payment notice';
  END IF;
  NEW.completed_at := now();
 ELSIF NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
  RAISE EXCEPTION 'Payment attempt completion time is set by the database';
 END IF;
 RETURN NEW;
END $$;
GRANT UPDATE(qr_payload) ON payment_attempts TO etravel_runtime;
