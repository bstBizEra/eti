-- Hospital lookup by the short reference printed under a traveller QR, with a date of birth
-- check (ADR-077; Vily, 7 December 2026). The short reference is the first 40 bits of the
-- token hash (shared/qrRef.ts), so it can match more than one handle and alone proves
-- nothing. This function only lists the candidate handles for a prefix to an actor acting
-- for the facility (the same guard as hospital_cover_lookup, migration 032); the API then
-- compares the typed birth date with each candidate's traveller under the case owner's
-- read-only context and records the lookup through hospital_cover_lookup, found or not.
CREATE INDEX verification_handles_short_ref ON verification_handles (left(token_hash,10));

CREATE FUNCTION hospital_short_ref_candidates(p_facility uuid, p_prefix text)
 RETURNS TABLE(token_hash text, case_tenant_id uuid, owner_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid;
 tenant uuid;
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
 IF p_prefix IS NULL OR p_prefix !~ '^[0-9a-f]{10}$' THEN
  RETURN;
 END IF;
 RETURN QUERY SELECT h.token_hash,c.tenant_id,c.owner_id
  FROM public.verification_handles h
  JOIN public.cases c ON c.id=h.case_id AND c.tenant_id=h.tenant_id
  WHERE left(h.token_hash,10)=p_prefix
  ORDER BY h.created_at DESC LIMIT 5;
END $$;
REVOKE ALL ON FUNCTION hospital_short_ref_candidates(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hospital_short_ref_candidates(uuid,text) TO etravel_runtime;
