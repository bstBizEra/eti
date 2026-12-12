-- Cases feed the border officer list (ADR-081; ADR-037 amendment; 12 Dec 2026 UX test H2;
-- owner decision D2, Vily, 12 December 2026). Until now border_arrivals held only the
-- synthetic dev seed, so a traveller who bought cover in the app was never on any checkpoint
-- list. D2: a group joins the list when its TeleTour version is approved (planned entry and
-- exit checkpoints); an individual trip joins at payment, and only when the traveller gave a
-- planned entry checkpoint. Rows are withdrawn when the whole trip is cancelled and refunded.
--
-- The API builds each row from the case it can already read (masked name, QR hash and short
-- reference, the two separate statuses) because only it can decrypt the payload; the
-- projection allow-list is unchanged (no full name, document, birth date, nationality, case
-- reference or destination). The runtime role keeps SELECT only on border_arrivals: it
-- writes through the definer functions below. Synthetic only (ADR-011).

-- Which case and traveller-trip a fed row came from. Never shown to officers (the API's
-- column allow-list leaves them out); seed rows keep null. A feed row is only ever changed
-- by its own case.
ALTER TABLE border_arrivals ADD COLUMN source_case_id uuid;
CREATE INDEX border_arrivals_source ON border_arrivals(source_case_id) WHERE source_case_id IS NOT NULL;

-- The delegated-issue statuses (D1, PR #117) travel to the border list too.
ALTER TABLE border_arrivals DROP CONSTRAINT border_arrivals_coverage_status_check;
ALTER TABLE border_arrivals ADD CONSTRAINT border_arrivals_coverage_status_check
 CHECK(coverage_status IN (
  'NOT_STARTED','PAYMENT_PENDING','PAYMENT_FAILED','ISSUANCE_PENDING','ISSUANCE_BLOCKED_PERMIT',
  'DEMO_CONFIRMED','DEMO_DECLINED','BIND_UNKNOWN','CANNOT_CONFIRM',
  'DELEGATED_REVIEW_PENDING','DELEGATED_DECLINED'));

-- True when the whole trip was cancelled: a trip-scope refund request the insurer approved
-- (fully or partly). Its rows are withdrawn and never fed again.
CREATE FUNCTION border_feed_cancelled(p_case uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.refund_requests r WHERE r.case_id=p_case AND r.scope='trip'
  AND r.decision_status IN ('approved','partially_approved')) $$;
REVOKE ALL ON FUNCTION border_feed_cancelled(uuid) FROM PUBLIC;

-- Replaces the case's rows on the list of every border authority (organisations with an
-- active border officer) with p_rows, and withdraws (revoked=true) any earlier row of the
-- case that is not in p_rows. Each p_rows item: checkpoint, direction, date, traveller (the
-- trip membership id), group_key, group_label, group_size, masked_name, qr_ref, qr_hash,
-- coverage, permit. The table CHECKs validate every value.
-- Caller: an active member of the case's own tenant who is in that tenant now and may act on
-- the case (its owner as a traveller, or a preparer or submitter of the agency). A row
-- already holding the key for another case or a seed row is left alone. A cancelled trip
-- feeds nothing. Unchanged rows are not rewritten, so a device's row version only moves
-- when something changed.
CREATE FUNCTION border_feed_sync(p_case uuid, p_rows jsonb) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 v_case public.cases;
 v_rows jsonb := CASE WHEN public.border_feed_cancelled(p_case) THEN '[]'::jsonb
  ELSE coalesce(p_rows,'[]'::jsonb) END;
 v_count integer := 0;
BEGIN
 SELECT * INTO v_case FROM public.cases WHERE id=p_case;
 IF v_case.id IS NULL OR v_case.tenant_id::text IS DISTINCT FROM current_setting('app.tenant_id',true)
  OR NOT EXISTS(SELECT 1 FROM public.memberships m
   WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=v_case.tenant_id
    AND m.active AND (m.role IN ('preparer','submitter')
     OR (m.role='customer' AND v_case.owner_id=m.user_id))) THEN
  RAISE EXCEPTION 'border feed: not allowed for this case' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(v_rows) <> 'array' OR jsonb_array_length(v_rows) > 2000 THEN
  RAISE EXCEPTION 'border feed: rows must be an array of at most 2000' USING ERRCODE='22023';
 END IF;
 WITH wanted AS (
  SELECT o.tenant_id AS authority, r.*
   FROM (SELECT DISTINCT m.tenant_id FROM public.memberships m WHERE m.role='border' AND m.active) o
   CROSS JOIN jsonb_to_recordset(v_rows) AS r(checkpoint text, direction text, date date,
    traveller uuid, group_key uuid, group_label text, group_size integer, masked_name text,
    qr_ref text, qr_hash text, coverage text, permit text)
 ), upserted AS (
  INSERT INTO public.border_arrivals AS a(id,authority_tenant_id,checkpoint_code,direction,
   expected_date,traveller_key,group_key,group_label,group_size,masked_name,qr_ref,qr_hash,
   coverage_status,permit_status,source_case_id)
  SELECT gen_random_uuid(),w.authority,w.checkpoint,w.direction,w.date,w.traveller,w.group_key,
   w.group_label,w.group_size,w.masked_name,w.qr_ref,w.qr_hash,w.coverage,w.permit,p_case
   FROM wanted w
  ON CONFLICT (authority_tenant_id,checkpoint_code,direction,traveller_key) DO UPDATE SET
   expected_date=EXCLUDED.expected_date,group_key=EXCLUDED.group_key,
   group_label=EXCLUDED.group_label,group_size=EXCLUDED.group_size,
   masked_name=EXCLUDED.masked_name,qr_ref=EXCLUDED.qr_ref,qr_hash=EXCLUDED.qr_hash,
   coverage_status=EXCLUDED.coverage_status,permit_status=EXCLUDED.permit_status,revoked=false
   WHERE a.source_case_id=p_case AND (a.revoked OR
    (a.expected_date,a.group_key,a.group_label,a.group_size,a.masked_name,a.qr_ref,a.qr_hash,
     a.coverage_status,a.permit_status) IS DISTINCT FROM
    (EXCLUDED.expected_date,EXCLUDED.group_key,EXCLUDED.group_label,EXCLUDED.group_size,
     EXCLUDED.masked_name,EXCLUDED.qr_ref,EXCLUDED.qr_hash,EXCLUDED.coverage_status,
     EXCLUDED.permit_status))
  RETURNING 1
 )
 SELECT count(*) INTO v_count FROM upserted;
 UPDATE public.border_arrivals a SET revoked=true
  WHERE a.source_case_id=p_case AND NOT a.revoked
   AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rows) AS r(checkpoint text, direction text,
    traveller uuid) WHERE r.checkpoint=a.checkpoint_code AND r.direction=a.direction
    AND r.traveller=a.traveller_key);
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION border_feed_sync(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION border_feed_sync(uuid,jsonb) TO etravel_runtime;

-- Withdraws a cancelled trip's rows. It answers only the fact itself (a trip-scope refund the
-- insurer approved), so the insurer's decision request can call it without reading the case.
CREATE FUNCTION border_feed_withdraw(p_case uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_count integer;
BEGIN
 IF NOT public.border_feed_cancelled(p_case) THEN RETURN 0; END IF;
 UPDATE public.border_arrivals SET revoked=true WHERE source_case_id=p_case AND NOT revoked;
 GET DIAGNOSTICS v_count = ROW_COUNT;
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION border_feed_withdraw(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION border_feed_withdraw(uuid) TO etravel_runtime;
