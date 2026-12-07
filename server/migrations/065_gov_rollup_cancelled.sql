-- 065: cancelled or refunded policies leave the government dashboard counts (ADR-075, owner
-- decision 7 December 2026: "Drop cancelled or refunded policies from the dashboard counts").
-- Until now insured_travellers, traveller_nights and individual_travellers kept a policy after
-- its cancellation was approved.
--
-- A policy counts as cancelled when the insurer approved a refund/cancel request on it
-- (decision_status approved or partially_approved, migration 034), whatever the money track
-- says: the insurer's decision ends the cover, the refund payout is a separate step. A
-- whole-trip request removes the trip; a request for some people removes that many people
-- (and their nights). Pending, declined and withdrawn requests change nothing. The request is
-- matched to the bound policy by its quote, for groups (insurer task) and individual trips.
--
-- The same owner decision also asked to count individual policies bound before migration 063;
-- that is a one-time data backfill (npm run gov:backfill-individual), not a schema change.
--
-- Synthetic runtime (ADR-011): every source row is synthetic and every cell stays
-- synthetic=true. Rollback: re-apply the 063 function body; the index can stay.

CREATE INDEX refund_requests_quote_decided ON refund_requests(quote_id, tenant_id)
 WHERE decision_status IN ('approved','partially_approved');

-- The rollup, as in 063 with cancellations removed. Same signature, so the EXECUTE grant to
-- etravel_gov_job stays.
CREATE OR REPLACE FUNCTION gov_rollup_month(p_period date, p_checkpoints jsonb,
  p_places_version text, p_borders_version text)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 n integer;
 skipped integer;
 next_month date;
BEGIN
 IF p_period IS NULL OR p_period <> date_trunc('month', p_period)::date THEN
  RAISE EXCEPTION 'The period must be the first day of a month';
 END IF;
 IF jsonb_typeof(p_checkpoints) <> 'object' THEN
  RAISE EXCEPTION 'The checkpoint map must be a JSON object';
 END IF;
 next_month := (p_period + interval '1 month')::date;
 PERFORM pg_advisory_xact_lock(hashtext('gov_rollup_month'), (p_period - date '2000-01-01'));

 DELETE FROM public.gov_stat_cells WHERE source='activity_rollup' AND period=p_period;

 CREATE TEMP TABLE IF NOT EXISTS gov_rollup_tmp(
  metric text, province_id integer, district_id integer, checkpoint_code text, value bigint
 ) ON COMMIT DROP;
 TRUNCATE gov_rollup_tmp;

 -- Insured travellers and their nights, by the month the trip starts, at the catalog
 -- destination: groups whose bind the insurer accepted, or that were bound under delegated
 -- authority and not declined since (people from the age-band counts); and individual trips
 -- with a confirmed bind (people from the trip row, migration 063). individual_travellers
 -- counts the individual part on its own. Migration 065: people on a cancellation the
 -- insurer approved (fully or partly) leave the count; a whole-trip request removes the trip.
 INSERT INTO gov_rollup_tmp
 SELECT m.metric, t.province_id, t.district_id, NULL,
  sum(CASE m.metric WHEN 'traveller_nights' THEN t.kept * (t.end_date - t.start_date)
       ELSE t.kept END)
 FROM (
  SELECT s.kind, s.province_id, s.district_id, s.start_date, s.end_date,
   CASE WHEN x.whole THEN 0 ELSE GREATEST(s.people - x.people_off, 0) END AS kept
  FROM (
   SELECT 'group' AS kind, tt.province_id, tt.district_id, tt.start_date, tt.end_date,
    (SELECT COALESCE(sum((v.value)::integer),0) FROM jsonb_each_text(tt.age_bands) v
      WHERE v.value ~ '^[0-9]{1,6}$') AS people,
    it_task.quote_id, it_task.tenant_id
   FROM public.insurer_task_trips tt
   JOIN public.insurer_tasks it_task ON it_task.id=tt.task_id
   WHERE tt.district_id IS NOT NULL
    AND tt.start_date >= p_period AND tt.start_date < next_month
    AND (EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=tt.task_id
      AND d.kind='bind' AND d.outcome='ACCEPTED_DEMO')
     -- Or bound under delegated authority (migration 059) and not declined by the insurer.
     OR (EXISTS(SELECT 1 FROM public.bind_attempts b
          WHERE b.quote_id=it_task.quote_id AND b.tenant_id=it_task.tenant_id
           AND b.status='SIMULATED_CONFIRMED' AND b.authority='delegated_demo')
      AND NOT EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=tt.task_id
       AND d.kind='bind' AND d.outcome='DECLINED_DEMO')))
   UNION ALL
   SELECT 'individual', it.province_id, it.district_id, it.start_date, it.end_date, it.people,
    b.quote_id, b.tenant_id
   FROM public.individual_policy_trips it
   JOIN public.bind_attempts b ON b.id=it.bind_id AND b.status='SIMULATED_CONFIRMED'
   WHERE it.start_date >= p_period AND it.start_date < next_month
  ) s
  CROSS JOIN LATERAL (
   SELECT COALESCE(bool_or(r.scope='trip'), false) AS whole,
    COALESCE(sum(r.selected_count) FILTER (WHERE r.scope='people'), 0) AS people_off
   FROM public.refund_requests r
   WHERE r.quote_id=s.quote_id AND r.tenant_id=s.tenant_id
    AND r.decision_status IN ('approved','partially_approved')
  ) x
 ) t CROSS JOIN (VALUES ('insured_travellers'),('traveller_nights'),('individual_travellers')) m(metric)
 WHERE m.metric <> 'individual_travellers' OR t.kind = 'individual'
 GROUP BY m.metric, t.province_id, t.district_id;

 -- Group tours approved: a TeleTour version both stages approved, counted once per case in
 -- the month the second approval landed, at the version's catalog destination.
 INSERT INTO gov_rollup_tmp
 SELECT 'group_tours_approved', a.province_id, a.district_id, NULL, count(DISTINCT a.case_id)
 FROM (
  SELECT s.case_id, s.province_id, s.district_id,
   (SELECT max(d.created_at) FROM public.decisions d WHERE d.snapshot_id=s.snapshot_id) AS at
  FROM public.teletour_submissions s
  WHERE s.district_id IS NOT NULL
   AND (SELECT count(DISTINCT d.stage) FROM public.decisions d
         WHERE d.snapshot_id=s.snapshot_id AND d.outcome='DEMO_APPROVED') = 2
 ) a
 WHERE (a.at AT TIME ZONE 'Asia/Vientiane') >= p_period
  AND (a.at AT TIME ZONE 'Asia/Vientiane') < next_month
 GROUP BY a.province_id, a.district_id;

 -- Hospital visits: notices a hospital desk recorded, by visit date, at the facility's place.
 INSERT INTO gov_rollup_tmp
 SELECT 'hospital_visits', f.province_id, f.district_id, NULL, count(*)
 FROM public.hospital_notices n JOIN public.facilities f ON f.id=n.facility_id
 WHERE n.visit_date >= p_period AND n.visit_date < next_month
 GROUP BY f.province_id, f.district_id;

 -- SOS cases: live desk cases by opening time, placed by the desk's area list. Drills are
 -- training and never counted (owner decision, 7 December 2026).
 INSERT INTO gov_rollup_tmp
 SELECT 'sos_cases', a.province_id, a.district_id, NULL, count(*)
 FROM public.sos_desk_cases c
 JOIN (VALUES ('vientiane',1,101),('luang_prabang',6,601),('vang_vieng',10,1005),('pakse',16,1601))
   a(area,province_id,district_id) ON a.area=c.area
 WHERE (c.opened_at AT TIME ZONE 'Asia/Vientiane') >= p_period
  AND (c.opened_at AT TIME ZONE 'Asia/Vientiane') < next_month
  AND NOT c.drill
 GROUP BY a.province_id, a.district_id;

 -- Border crossings: entries and exits officers recorded (flags are not crossings).
 INSERT INTO gov_rollup_tmp
 SELECT 'border_crossings', (p_checkpoints->>e.checkpoint_code)::integer, NULL,
  e.checkpoint_code, count(*)
 FROM public.border_events e
 WHERE e.kind IN ('entry','exit')
  AND (e.recorded_at AT TIME ZONE 'Asia/Vientiane') >= p_period
  AND (e.recorded_at AT TIME ZONE 'Asia/Vientiane') < next_month
  AND e.checkpoint_code ~ '^[0-9]{1,6}$'
  AND COALESCE(p_checkpoints->>e.checkpoint_code,'') ~ '^[1-9][0-9]{0,5}$'
 GROUP BY e.checkpoint_code;
 SELECT count(*) INTO skipped FROM public.border_events e
 WHERE e.kind IN ('entry','exit')
  AND (e.recorded_at AT TIME ZONE 'Asia/Vientiane') >= p_period
  AND (e.recorded_at AT TIME ZONE 'Asia/Vientiane') < next_month
  AND NOT (e.checkpoint_code ~ '^[0-9]{1,6}$'
   AND COALESCE(p_checkpoints->>e.checkpoint_code,'') ~ '^[1-9][0-9]{0,5}$');

 INSERT INTO public.gov_stat_cells(period,metric,province_id,district_id,checkpoint_code,value,
  catalog_version,source,synthetic,refreshed_at)
 SELECT p_period, t.metric, t.province_id, t.district_id, t.checkpoint_code,
  LEAST(t.value, 2147483647)::integer,
  CASE WHEN t.metric='border_crossings' THEN p_borders_version ELSE p_places_version END,
  'activity_rollup', true, now()
 FROM gov_rollup_tmp t WHERE t.value > 0;
 GET DIAGNOSTICS n = ROW_COUNT;

 INSERT INTO public.gov_rollup_runs(period,places_version,borders_version,cells,skipped_crossings,run_by)
 VALUES(p_period,p_places_version,p_borders_version,n,skipped,session_user);
 DROP TABLE gov_rollup_tmp;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION gov_rollup_month(date,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gov_rollup_month(date,jsonb,text,text) TO etravel_gov_job;
