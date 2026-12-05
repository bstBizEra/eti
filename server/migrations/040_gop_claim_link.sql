-- Phase 3: hospital-billed claims linked to a guarantee of payment (ADR-041, ADR-042).
-- No new flag: the hospital route needs `portal.hospital`, `gop` and `claims`; insurer and
-- traveller reads need `claims` as before. SYNTHETIC: a hospital-billed claim is a
-- demonstration record. No hospital billing agreement exists, nothing is paid to a hospital
-- and an approval binds no cover.
--
-- A hospital whose GOP was approved (or partly approved) and whose invoice is uploaded files
-- one medical claim for that GOP. The insured person, policy, insurer, incident date and place
-- come from the GOP (gop_claim_basis below), never from the hospital's input; the amount is at
-- most the approved limit; the GOP invoice satisfies the required document. The claim then
-- follows the ADR-041 insurer flow (a medical reviewer decides; the money track is synthetic).
-- The hospital never reads `claims` rows: gop_claim_for_hospital returns status and decision
-- only. Information requests, appeals and withdrawal stay with traveller-filed claims (no
-- channel back to the hospital yet, ADR-041 PENDING).

-- 1. Link integrity. 035 left gop_id without a foreign key so 035 and 036 could apply in either
--    order; both exist now. No row has a gop_id yet (no insert path set it), so both hold.
ALTER TABLE claims ADD CONSTRAINT claims_gop_fk FOREIGN KEY(gop_id) REFERENCES gop_requests(id);
ALTER TABLE claims ADD CONSTRAINT claims_source_gop_check
 CHECK((source='hospital_billed') = (gop_id IS NOT NULL));
DROP INDEX claims_gop;
CREATE UNIQUE INDEX claims_one_per_gop ON claims(gop_id) WHERE gop_id IS NOT NULL;

-- 2. What a hospital-billed claim must carry, for one GOP of the actor's own facility in the
--    selected hospital tenant that is approved or partly approved with its invoice uploaded
--    (or already reconciled). No row otherwise. Crosses into the case tenant for these values
--    only; `payload` is the sealed application, decrypted by the API solely to mask the insured
--    person's name (first letter) for the insurer, and never returned to the hospital.
CREATE FUNCTION gop_claim_basis(p_gop uuid)
 RETURNS TABLE(gop_id uuid, case_id uuid, case_tenant_id uuid, owner_id uuid,
  case_reference text, traveller_index integer, insurer_id text, insurer_tenant_id uuid,
  admission_date date, place text, approved_limit_minor bigint, invoice_amount_minor bigint,
  payload text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT g.id,c.id,c.tenant_id,
  -- The traveller sees the claim only when the case owner is an active customer member.
  CASE WHEN EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=c.owner_id
   AND m.tenant_id=c.tenant_id AND m.active AND m.role='customer') THEN c.owner_id END,
  c.reference,h.traveller_index,q.insurer_id,g.insurer_tenant_id,g.admission_date,
  left(btrim(f.name_en),60),g.approved_limit_minor,g.invoice_amount_minor,c.payload
 FROM public.gop_requests g
 JOIN public.cases c ON c.id=g.case_id AND c.tenant_id=g.case_tenant_id
 JOIN public.facilities f ON f.id=g.facility_id
 JOIN public.verification_handles h ON h.case_id=g.case_id AND h.membership_id=g.membership_id
 JOIN LATERAL (
  SELECT q.insurer_id FROM public.quotes q
  JOIN public.payments p ON p.quote_id=q.id AND p.tenant_id=q.tenant_id
   AND p.status='SIMULATED_SUCCEEDED'
  JOIN public.gop_insurer_routes r ON r.insurer_id=q.insurer_id
   AND r.insurer_tenant_id=g.insurer_tenant_id
  WHERE q.case_id=g.case_id AND q.tenant_id=g.case_tenant_id
  ORDER BY q.accepted_at DESC NULLS LAST, p.id LIMIT 1) q ON true
 WHERE g.id=p_gop
  AND public.actor_gop_hospital(g.tenant_id,g.facility_id)
  AND g.decision_status IN ('approved','partially_approved')
  AND g.invoice_status IN ('invoice_uploaded','reconciled_synthetic')
  AND EXISTS(SELECT 1 FROM public.gop_documents d WHERE d.gop_id=g.id AND d.kind='invoice') $$;
REVOKE ALL ON FUNCTION gop_claim_basis(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gop_claim_basis(uuid) TO etravel_runtime;

-- 3. The hospital's view of the claim for its own GOP: status and decision only. No reasons,
--    messages, medical detail, documents or reviewer identity.
CREATE FUNCTION gop_claim_for_hospital(p_gop uuid)
 RETURNS TABLE(reference text, request_status text, decision_status text, money_status text,
  amount_claimed_minor bigint, approved_amount_minor bigint, currency text,
  created_at timestamptz, updated_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT k.reference,k.request_status,k.decision_status,k.money_status,k.amount_claimed_minor,
  k.approved_amount_minor,k.currency,k.created_at,k.updated_at
 FROM public.claims k JOIN public.gop_requests g ON g.id=k.gop_id
 WHERE k.gop_id=p_gop AND k.source='hospital_billed'
  AND public.actor_gop_hospital(g.tenant_id,g.facility_id) $$;
REVOKE ALL ON FUNCTION gop_claim_for_hospital(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gop_claim_for_hospital(uuid) TO etravel_runtime;

-- 4. A hospital-billed claim is sent on creation: the database sets the request state and time.
CREATE FUNCTION claim_hospital_billed_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.source='hospital_billed' THEN
  NEW.request_status := 'submitted';
  NEW.submitted_at := now();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER claims_hospital_billed_insert BEFORE INSERT ON claims
 FOR EACH ROW EXECUTE FUNCTION claim_hospital_billed_insert();

-- After creation only the insurer moves it (decision, synthetic money, close). The traveller
-- cannot withdraw, answer or appeal it, and no information request is sent on it.
CREATE FUNCTION claim_hospital_billed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source='hospital_billed' THEN
  IF NEW.request_status<>OLD.request_status AND NEW.request_status<>'closed' THEN
   RAISE EXCEPTION 'A hospital-billed claim request % cannot become %',
    OLD.request_status, NEW.request_status;
  END IF;
  IF OLD.decision_status<>'pending' AND NEW.decision_status='pending' THEN
   RAISE EXCEPTION 'A hospital-billed claim decision is not appealed here';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER claims_hospital_billed_guard BEFORE UPDATE ON claims
 FOR EACH ROW EXECUTE FUNCTION claim_hospital_billed_guard();

-- 5. Insert by the hospital, only for its own eligible GOP, only with the values the GOP
--    gives, a medical claim of at most the approved limit, paid to the hospital (synthetic).
CREATE POLICY claims_insert_hospital_billed ON claims FOR INSERT WITH CHECK(
 source='hospital_billed' AND gop_id IS NOT NULL
 AND request_status='submitted' AND decision_status='pending' AND money_status='not_started'
 AND approved_amount_minor IS NULL
 AND claim_type='medical' AND medical AND currency='USD'
 AND required_documents='["Hospital invoice (guarantee of payment)"]'::jsonb
 AND payout_bank='Paid to the hospital (synthetic)' AND payout_last4='0000'
 AND EXISTS(SELECT 1 FROM gop_claim_basis(claims.gop_id) b
  WHERE b.case_tenant_id=claims.tenant_id AND b.case_id=claims.case_id
   AND b.owner_id IS NOT DISTINCT FROM claims.owner_id
   AND b.case_reference=claims.case_reference AND b.traveller_index=claims.traveller_index
   AND b.insurer_id=claims.insurer_id AND b.insurer_tenant_id=claims.insurer_tenant_id
   AND b.admission_date=claims.incident_date AND b.place=claims.incident_place
   AND claims.amount_claimed_minor <= b.approved_limit_minor));
GRANT INSERT(source,gop_id) ON claims TO etravel_runtime;
