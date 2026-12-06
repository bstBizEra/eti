-- Phase 4 step 2: the government dashboard counts eTravel's own records (ADR-070).
--
-- Migration 053 shipped the dashboard with seeded sample cells. This adds the reviewed job
-- that turns eTravel activity into the same kind of cell: a whole-number count per month,
-- metric and province/district (or border checkpoint). The job reads source tables that no
-- government role can read and writes only counts; no name, case, traveller key, facility or
-- officer leaves it. Which set of cells the dashboard shows is part of the disclosure policy
-- that an operations admin approves in Settings (four-eyes, migration 057), so switching from
-- the sample to real counts is a recorded decision, not a deploy.
--
-- Every source row is still synthetic in this runtime (ADR-011), so every cell keeps
-- synthetic=true. Months follow Vientiane time.

-- 1. Where a trip goes, kept beside the facts the API already copies out of the sealed case
--    payload. Province and district catalog ids only, and only when the traveller or agency
--    chose the destination from the catalog; free-text destinations stay uncounted.
ALTER TABLE insurer_task_trips
 ADD COLUMN province_id integer CHECK(province_id > 0),
 ADD COLUMN district_id integer CHECK(district_id > 0),
 ADD CONSTRAINT insurer_task_trips_place CHECK((province_id IS NULL) = (district_id IS NULL));
ALTER TABLE teletour_submissions
 ADD COLUMN province_id integer CHECK(province_id > 0),
 ADD COLUMN district_id integer CHECK(district_id > 0),
 ADD CONSTRAINT teletour_submissions_place CHECK((province_id IS NULL) = (district_id IS NULL));

-- 2. Cells carry their source. The sample and the activity cells live side by side, so the
--    key now includes the source and the dashboard reads one source at a time.
ALTER TABLE gov_stat_cells DROP CONSTRAINT gov_stat_cells_source_check;
ALTER TABLE gov_stat_cells ADD CONSTRAINT gov_stat_cells_source_check
 CHECK(source IN ('synthetic_seed','activity_rollup'));
DROP INDEX gov_stat_cells_key;
CREATE UNIQUE INDEX gov_stat_cells_key ON gov_stat_cells(
 source, period, metric, province_id, COALESCE(district_id, 0), COALESCE(checkpoint_code, ''));

ALTER TABLE gov_dashboard_policy
 ADD COLUMN data_source text NOT NULL DEFAULT 'synthetic_seed'
  CHECK(data_source IN ('synthetic_seed','activity_rollup'));

-- Approving a policy version now also sets the source (missing = the sample, as before).
CREATE OR REPLACE FUNCTION setting_apply_gov_dashboard_policy() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.rules_publisher p WHERE p.tenant_id=NEW.tenant_id) THEN
  RETURN NULL;
 END IF;
 IF jsonb_typeof(NEW.body->'minCell')<>'number' OR jsonb_typeof(NEW.body->'monthsShown')<>'number' THEN
  RAISE EXCEPTION 'The dashboard policy needs whole numbers for minCell and monthsShown';
 END IF;
 IF NEW.body ? 'dataSource'
  AND COALESCE(NEW.body->>'dataSource','') NOT IN ('synthetic_seed','activity_rollup') THEN
  RAISE EXCEPTION 'The dashboard data source must be synthetic_seed or activity_rollup';
 END IF;
 UPDATE public.gov_dashboard_policy
  SET min_cell=(NEW.body->>'minCell')::integer,
      months_shown=(NEW.body->>'monthsShown')::integer,
      data_source=COALESCE(NEW.body->>'dataSource','synthetic_seed'),
      updated_at=now()
  WHERE id;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION setting_apply_gov_dashboard_policy() FROM PUBLIC;

-- 3. The job's own role. It logs in as nothing; an operator grants it to the login that runs
--    `npm run gov:rollup` (the script also switches to it when the connection may). The only
--    thing it can do is call gov_rollup_month.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='etravel_gov_job') THEN
 CREATE ROLE etravel_gov_job NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;
GRANT etravel_gov_job TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO etravel_gov_job;
GRANT SELECT ON gov_dashboard_policy TO etravel_gov_job;

-- One row per run: when, which month, how many cells, what was skipped. No source ids.
CREATE TABLE gov_rollup_runs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 period date NOT NULL CHECK(period = date_trunc('month', period)::date),
 places_version text NOT NULL CHECK(length(places_version) BETWEEN 1 AND 80),
 borders_version text NOT NULL CHECK(length(borders_version) BETWEEN 1 AND 80),
 cells integer NOT NULL CHECK(cells >= 0),
 -- Border events at a checkpoint the catalog map does not place in a province.
 skipped_crossings integer NOT NULL CHECK(skipped_crossings >= 0),
 run_by text NOT NULL,
 finished_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gov_rollup_runs_period ON gov_rollup_runs(period, finished_at DESC);
ALTER TABLE gov_rollup_runs ENABLE ROW LEVEL SECURITY;
-- Nobody reads or writes it through the API; the job writes it through the function below.

-- 4. The rollup. Replaces the activity cells of one month in one transaction, so a dashboard
--    reader sees the month before or after a run, never half of one. Re-running a month gives
--    the same cells (idempotent); two runs of the same month queue on an advisory lock.
--    p_checkpoints maps border-access ids to lao-places province ids ({"4":1,...}); the job
--    builds it from the catalogs it ships with, because the catalogs are files, not tables.
CREATE FUNCTION gov_rollup_month(p_period date, p_checkpoints jsonb,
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

 -- Insured travellers and their nights: groups whose bind the insurer accepted, or that were
 -- bound under delegated authority and not declined since, by the month
 -- the trip starts, at the catalog destination. Counts come from the age-band counts.
 INSERT INTO gov_rollup_tmp
 SELECT m.metric, t.province_id, t.district_id, NULL,
  sum(CASE m.metric WHEN 'insured_travellers' THEN t.people
       ELSE t.people * (t.end_date - t.start_date) END)
 FROM (
  SELECT tt.province_id, tt.district_id, tt.start_date, tt.end_date,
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
 ) t CROSS JOIN (VALUES ('insured_travellers'),('traveller_nights')) m(metric)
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

 -- SOS cases: desk cases by opening time, placed by the desk's area list. Every desk case is
 -- a drill today (migration 037 CHECK), so this counts drills until live SOS exists.
 INSERT INTO gov_rollup_tmp
 SELECT 'sos_cases', a.province_id, a.district_id, NULL, count(*)
 FROM public.sos_desk_cases c
 JOIN (VALUES ('vientiane',1,101),('luang_prabang',6,601),('vang_vieng',10,1005),('pakse',16,1601))
   a(area,province_id,district_id) ON a.area=c.area
 WHERE (c.opened_at AT TIME ZONE 'Asia/Vientiane') >= p_period
  AND (c.opened_at AT TIME ZONE 'Asia/Vientiane') < next_month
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
