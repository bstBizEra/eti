-- 063: the government dashboard also counts individual travellers (ADR-073, owner decision
-- 7 December 2026: "Count individual travellers on the government dashboard, not only group
-- trips"). Until now the rollup (ADR-070, migrations 060/061) counted insured travellers only
-- from group insurer tasks; an individual policy queues no insurer task, so its destination
-- never left the sealed case payload.
--
-- 1. When an individual trip is bound (simulated or delegated demo bind confirmed), the API
--    now copies four trip facts beside the bind: start and end date, how many people, and the
--    catalog province and district ids of the destination. No name, birth date, document,
--    amount or case payload. Only catalog destinations are kept; typed ones stay uncounted.
-- 2. The rollup adds those people to insured_travellers and traveller_nights, and writes a
--    new metric, individual_travellers (the part of insured_travellers that bought alone).
--    The dashboard derives travellers in group tours as the difference and applies the
--    small-cell rule to all three together (server/govDashboard.ts).
--
-- Synthetic runtime (ADR-011): every source row is synthetic and every cell stays
-- synthetic=true. Binds made before this migration have no trip row and are not counted
-- (their destination is only in the sealed payload). Rollback: re-apply the 061 function
-- body; the table and the metric value can stay, unused.

CREATE TABLE individual_policy_trips (
 bind_id uuid PRIMARY KEY REFERENCES bind_attempts(id),
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 start_date date NOT NULL,
 end_date date NOT NULL CHECK(end_date >= start_date),
 people integer NOT NULL CHECK(people BETWEEN 1 AND 1000),
 province_id integer NOT NULL CHECK(province_id > 0),
 district_id integer NOT NULL CHECK(district_id > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id)
);
CREATE INDEX individual_policy_trips_start ON individual_policy_trips(start_date);
CREATE TRIGGER individual_policy_trips_immutable BEFORE UPDATE OR DELETE ON individual_policy_trips
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Write-only for the API: the acting tenant may add the row for its own individual case's
-- confirmed bind. Nobody reads it through the API (no SELECT grant or policy); only
-- gov_rollup_month, running as the table owner, reads it to count.
ALTER TABLE individual_policy_trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY individual_policy_trips_insert ON individual_policy_trips FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND EXISTS(SELECT 1 FROM bind_attempts b JOIN cases c ON c.id=b.case_id AND c.tenant_id=b.tenant_id
  WHERE b.id=individual_policy_trips.bind_id AND b.case_id=individual_policy_trips.case_id
   AND b.tenant_id=individual_policy_trips.tenant_id
   AND b.status='SIMULATED_CONFIRMED' AND c.kind='individual'));
GRANT INSERT ON individual_policy_trips TO etravel_runtime;

-- 3. The new metric.
ALTER TABLE gov_stat_cells DROP CONSTRAINT gov_stat_cells_metric_check;
ALTER TABLE gov_stat_cells ADD CONSTRAINT gov_stat_cells_metric_check CHECK(metric IN (
 'insured_travellers','individual_travellers','traveller_nights','group_tours_approved',
 'hospital_visits','sos_cases','border_crossings'));

-- 4. The rollup, as in 061 plus individual trips. Same signature, so the EXECUTE grant to
--    etravel_gov_job stays.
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
 -- counts the individual part on its own.
 INSERT INTO gov_rollup_tmp
 SELECT m.metric, t.province_id, t.district_id, NULL,
  sum(CASE m.metric WHEN 'traveller_nights' THEN t.people * (t.end_date - t.start_date)
       ELSE t.people END)
 FROM (
  SELECT 'group' AS kind, tt.province_id, tt.district_id, tt.start_date, tt.end_date,
   (SELECT COALESCE(sum((v.value)::integer),0) FROM jsonb_each_text(tt.age_bands) v
     WHERE v.value ~ '^[0-9]{1,6}$') AS people
  FROM public.insurer_task_trips tt
  WHERE tt.district_id IS NOT NULL
   AND tt.start_date >= p_period AND tt.start_date < next_month
   AND (EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=tt.task_id
     AND d.kind='bind' AND d.outcome='ACCEPTED_DEMO')
    -- Or bound under delegated authority (migration 059) and not declined by the insurer.
    OR (EXISTS(SELECT 1 FROM public.insurer_tasks t JOIN public.bind_attempts b
          ON b.quote_id=t.quote_id AND b.tenant_id=t.tenant_id
         WHERE t.id=tt.task_id AND b.status='SIMULATED_CONFIRMED' AND b.authority='delegated_demo')
     AND NOT EXISTS(SELECT 1 FROM public.insurer_decisions d WHERE d.task_id=tt.task_id
      AND d.kind='bind' AND d.outcome='DECLINED_DEMO')))
  UNION ALL
  SELECT 'individual', it.province_id, it.district_id, it.start_date, it.end_date, it.people
  FROM public.individual_policy_trips it
  JOIN public.bind_attempts b ON b.id=it.bind_id AND b.status='SIMULATED_CONFIRMED'
  WHERE it.start_date >= p_period AND it.start_date < next_month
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
