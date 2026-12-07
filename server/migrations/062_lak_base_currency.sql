-- 062: LAK is the base currency of every stored amount (ADR-071; owner decision 7 December
-- 2026: "for currency in every source, main is LAK"), and Admin Settings gains published
-- exchange rates for USD, THB and CNY (RMB) that screens use for indicative figures only.
--
-- Products, payments, refunds, statements and traveller claims were already kip. The guarantee
-- of payment (GOP, migration 036) and the hospital-billed claim it creates (migration 040)
-- were US dollars only; new ones are kip. Rows written before this migration keep their USD
-- label and amounts (synthetic demonstration data; nothing is re-priced), so the CHECKs accept
-- both and the default becomes LAK. Rollback: re-add the USD-only CHECK only if no LAK GOP
-- exists; the settings section can be left in place.

-- 1. A new settings section (same CHECK shape migration 057 rebuilt).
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
  'gov_dashboard_policy','exchange_rates'));

-- 2. Exchange rates are public reference data, served signed-out like the products.
CREATE OR REPLACE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section
  AND p_section IN ('contacts','insurer_partners','products','emergency_numbers','exchange_rates') $$;

-- 3. GOP amounts in kip. Minor units stay 1/100 of the currency; the upper bound grows from
--    USD 1,000,000 to LAK 10,000,000,000 (1e12 minor units). Drop the inline CHECKs by
--    definition, since their generated names are not part of the contract.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conrelid='public.gop_requests'::regclass AND contype='c'
    AND (pg_get_constraintdef(oid) LIKE '%currency%'
     OR pg_get_constraintdef(oid) ~ '^CHECK \(\(\((estimated_cost_minor|approved_limit_minor|invoice_amount_minor) >= ') LOOP
  EXECUTE format('ALTER TABLE public.gop_requests DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE gop_requests ALTER COLUMN currency SET DEFAULT 'LAK';
ALTER TABLE gop_requests
 ADD CONSTRAINT gop_requests_currency_check CHECK(currency IN ('LAK','USD')),
 ADD CONSTRAINT gop_requests_estimated_cost_minor_check
  CHECK(estimated_cost_minor BETWEEN 100 AND 1000000000000),
 ADD CONSTRAINT gop_requests_approved_limit_minor_check
  CHECK(approved_limit_minor BETWEEN 1 AND 1000000000000),
 ADD CONSTRAINT gop_requests_invoice_amount_minor_check
  CHECK(invoice_amount_minor BETWEEN 1 AND 1000000000000);

-- 4. Claims: the same upper bound (a hospital bill can reach the GOP limit).
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.claims'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) ~ '^CHECK \(\(\(amount_claimed_minor >= ' LOOP
  EXECUTE format('ALTER TABLE public.claims DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE claims ADD CONSTRAINT claims_amount_claimed_minor_check
 CHECK(amount_claimed_minor BETWEEN 1 AND 1000000000000);

-- 5. A hospital-billed claim carries its GOP's currency (kip for every new GOP), instead of
--    USD only. Everything else in the 040 policy is unchanged.
DROP POLICY claims_insert_hospital_billed ON claims;
CREATE POLICY claims_insert_hospital_billed ON claims FOR INSERT WITH CHECK(
 source='hospital_billed' AND gop_id IS NOT NULL
 AND request_status='submitted' AND decision_status='pending' AND money_status='not_started'
 AND approved_amount_minor IS NULL
 AND claim_type='medical' AND medical
 AND currency=(SELECT g.currency FROM public.gop_requests g WHERE g.id=claims.gop_id)
 AND required_documents='["Hospital invoice (guarantee of payment)"]'::jsonb
 AND payout_bank='Paid to the hospital (synthetic)' AND payout_last4='0000'
 AND EXISTS(SELECT 1 FROM gop_claim_basis(claims.gop_id) b
  WHERE b.case_tenant_id=claims.tenant_id AND b.case_id=claims.case_id
   AND b.owner_id IS NOT DISTINCT FROM claims.owner_id
   AND b.case_reference=claims.case_reference AND b.traveller_index=claims.traveller_index
   AND b.insurer_id=claims.insurer_id AND b.insurer_tenant_id=claims.insurer_tenant_id
   AND b.admission_date=claims.incident_date AND b.place=claims.incident_place
   AND claims.amount_claimed_minor <= b.approved_limit_minor));
