-- Who may ask whether late money is in review (ADR-111; finding L5 of the 22 December 2026
-- audit).
--
-- payment_money_in_review (093) runs as the table owner, so row security does not apply inside
-- it. It checked the tenant only. It now also applies the case rule of migration 002: the
-- caller owns the case, or is an active preparer or submitter of its tenant. The API already
-- reads the payment under that rule first, so no answer changes for its users.
--
-- Rollback: restore the function from 093.

CREATE OR REPLACE FUNCTION payment_money_in_review(p_payment uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN bool_or(e.resolution IS NULL) THEN 'checking'
  WHEN bool_or(e.resolution='refund_pending_provider') THEN 'refund' END
 FROM public.payment_attempts a JOIN public.payment_provider_events e ON e.attempt_id=a.id
 WHERE a.payment_id=p_payment AND a.tenant_id::text=current_setting('app.tenant_id',true)
  AND e.state='REVIEW' AND e.reason NOT IN ('partner_mismatch','currency_mismatch',
   'amount_mismatch','bill_mismatch','status_unknown')
  AND EXISTS(SELECT 1 FROM public.payments p JOIN public.quotes q ON q.id=p.quote_id
   JOIN public.cases c ON c.id=q.case_id
   WHERE p.id=a.payment_id AND c.tenant_id=a.tenant_id
    AND (c.owner_id::text=current_setting('app.user_id',true)
     OR EXISTS(SELECT 1 FROM public.memberships m
      WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=c.tenant_id
       AND m.active AND m.role IN ('preparer','submitter')))) $$;
