-- Late and second payments on the EASYPOS sandbox (ADR-109; findings P1 and P2 of the
-- 22 December 2026 full test).
--
-- 1. The payment time joins the key that recognises a repeated notice. Two payments of one QR
--    code differ only in that time, so the second one now reaches the comparison and is kept
--    for finance as `already_paid`, instead of counting as another delivery of the first.
--    Notices without a readable time still count as one (NULLS NOT DISTINCT).
-- 2. A read function tells the purchaser that money for their payment arrived but could not be
--    used, so the payment page no longer says that no money moved. It returns one word and no
--    notice detail; the table still has no runtime grant.
--
-- Nothing here marks a payment paid or moves money.
--
-- Rollback: DROP payment_money_in_review and its index, restore payment_event_record from 091.
-- The old UNIQUE constraint can return only while no two notices differ in payment_at alone.

ALTER TABLE payment_provider_events
 DROP CONSTRAINT payment_provider_events_partner_id_bill_id_paid_status_refe_key,
 ADD CONSTRAINT payment_provider_events_repeat_key UNIQUE NULLS NOT DISTINCT
  (partner_id,bill_id,paid_status,reference,amount_kip,currency,payment_at);

-- As 091, with the payment time in the key.
CREATE OR REPLACE FUNCTION payment_event_record(p_partner text, p_reference text, p_bill text,
 p_status text, p_amount_kip bigint, p_currency text, p_bank text, p_payment_at timestamptz)
 RETURNS uuid LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.payment_provider_events(partner_id,reference,bill_id,paid_status,amount_kip,
  currency,paying_bank,payment_at)
  VALUES(p_partner,p_reference,p_bill,p_status,p_amount_kip,p_currency,p_bank,p_payment_at)
  ON CONFLICT(partner_id,bill_id,paid_status,reference,amount_kip,currency,payment_at)
   DO UPDATE SET deliveries=payment_provider_events.deliveries+1
  RETURNING id $$;

CREATE INDEX payment_provider_events_attempt ON payment_provider_events(attempt_id)
 WHERE state='REVIEW';

-- `checking` while finance has not decided, `refund` once finance chose to return the money,
-- otherwise null. Only a notice that matches the request in every compared field counts: a
-- wrong amount, bill, currency, partner or status is no evidence that this traveller paid.
-- It covers every attempt of the payment, so the answer stays when a new code is shown.
CREATE FUNCTION payment_money_in_review(p_payment uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN bool_or(e.resolution IS NULL) THEN 'checking'
  WHEN bool_or(e.resolution='refund_pending_provider') THEN 'refund' END
 FROM public.payment_attempts a JOIN public.payment_provider_events e ON e.attempt_id=a.id
 WHERE a.payment_id=p_payment AND a.tenant_id::text=current_setting('app.tenant_id',true)
  AND e.state='REVIEW' AND e.reason NOT IN ('partner_mismatch','currency_mismatch',
   'amount_mismatch','bill_mismatch','status_unknown') $$;
REVOKE ALL ON FUNCTION payment_money_in_review(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_money_in_review(uuid) TO etravel_runtime;
