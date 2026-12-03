-- Phase 1: mobile ePolicy purchase with LaoQR payment states (ADR-027). A payment intent
-- (one per quote, migrations 001/006) can take several synthetic attempts: a QR that
-- expires is replaced by a new one, and a failed attempt can be retried. At most one
-- attempt per payment is open and at most one succeeds, so a retry can never charge
-- twice. Every attempt is synthetic: the only provider is the demonstration simulator,
-- no money moves, and the QR payload is a placeholder that no bank app can pay
-- (the bank's EMVCo/LAPNet LaoQR specification is PENDING).
--
-- An attempt is payment evidence only. It never binds an insurer or issues an ePolicy;
-- payment, insurer and ePolicy stay separate statuses (ADR-011).
ALTER TABLE payments ADD UNIQUE(id,tenant_id);

CREATE TABLE payment_attempts (
 id uuid PRIMARY KEY,
 payment_id uuid NOT NULL,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 attempt_no integer NOT NULL CHECK(attempt_no BETWEEN 1 AND 20),
 method text NOT NULL CHECK(method IN ('card','lao_qr')),
 provider text NOT NULL CHECK(provider = 'demo-simulator'),
 -- Display reference for the receipt; carries no personal data.
 reference text NOT NULL UNIQUE CHECK(reference ~ '^DEMO-[0-9A-F]{8}-[0-9]{2}$'),
 -- Placeholder payload for a LaoQR attempt, NULL for card. Never an EMVCo payload.
 qr_payload text CHECK(qr_payload IS NULL OR (qr_payload LIKE 'ETRAVEL-DEMO|%' AND length(qr_payload) <= 512)),
 amount_minor bigint NOT NULL CHECK(amount_minor > 0),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','EXPIRED','FAILED','SUCCEEDED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 completed_at timestamptz,
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 FOREIGN KEY(payment_id,tenant_id) REFERENCES payments(id,tenant_id),
 UNIQUE(payment_id,attempt_no),
 CHECK(expires_at > created_at - interval '1 second'),
 CHECK((method = 'lao_qr') = (qr_payload IS NOT NULL)),
 CHECK((status = 'PENDING') = (completed_at IS NULL))
);
-- One open attempt and one success per payment: the double-charge guard.
CREATE UNIQUE INDEX payment_attempts_one_open ON payment_attempts(payment_id) WHERE status='PENDING';
CREATE UNIQUE INDEX payment_attempts_one_success ON payment_attempts(payment_id) WHERE status='SUCCEEDED';

-- Everything but the outcome is fixed at insert. The status moves once from PENDING and the
-- database stamps the time. The expiry may only move earlier (simulated or lazy expiry).
CREATE FUNCTION payment_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.payment_id,NEW.tenant_id,NEW.attempt_no,NEW.method,NEW.provider,NEW.reference,
     NEW.qr_payload,NEW.amount_minor,NEW.currency,NEW.created_at,NEW.synthetic)
    IS DISTINCT FROM
    (OLD.id,OLD.payment_id,OLD.tenant_id,OLD.attempt_no,OLD.method,OLD.provider,OLD.reference,
     OLD.qr_payload,OLD.amount_minor,OLD.currency,OLD.created_at,OLD.synthetic) THEN
  RAISE EXCEPTION 'Payment attempts are immutable';
 END IF;
 IF NEW.expires_at > OLD.expires_at THEN
  RAISE EXCEPTION 'A payment attempt cannot be extended';
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  IF OLD.status <> 'PENDING' THEN
   RAISE EXCEPTION 'A payment attempt outcome only moves once from PENDING';
  END IF;
  NEW.completed_at := now();
 ELSIF NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
  RAISE EXCEPTION 'Payment attempt completion time is set by the database';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_attempts_guard BEFORE UPDATE ON payment_attempts
 FOR EACH ROW EXECUTE FUNCTION payment_attempt_guard();
CREATE TRIGGER payment_attempts_no_delete BEFORE DELETE ON payment_attempts
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Inside the selected tenant, and only for a payment the actor can see (payments policy,
-- migration 002, which follows the quote and case visibility rules).
ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY payment_attempts_scope ON payment_attempts
 USING(tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM payments p WHERE p.id=payment_attempts.payment_id))
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM payments p WHERE p.id=payment_attempts.payment_id));

GRANT SELECT ON payment_attempts TO etravel_runtime;
GRANT INSERT(id,payment_id,tenant_id,attempt_no,method,provider,reference,qr_payload,amount_minor,currency,expires_at)
 ON payment_attempts TO etravel_runtime;
GRANT UPDATE(status,expires_at) ON payment_attempts TO etravel_runtime;
