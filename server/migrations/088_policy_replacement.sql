-- 088: replace a paid ePolicy instead of re-charging it (ADR-103; owner decision, Vily,
-- 18 December 2026, scenario-test gaps G1 and G2).
--
-- A change to a paid trip makes a NEW version of the same case: the earlier version's ePolicy
-- is "Replaced" and the new version is issued after its own (synthetic) payment, insurer review
-- as usual. Money: the premium already held on the case (successful payments less approved
-- refunds) is credit; the new version's payment charges only the difference, or refunds it.
-- People removed before the trip starts are therefore refunded in full (no cancellation band).
--
-- payments.amount_minor stays the PREMIUM of the paid version (refund estimates, insurer tasks
-- and claims read it); payments.credit_minor is the credit applied, so the cash of a payment
-- is amount_minor - credit_minor: positive is a charge, negative a replacement refund.
-- A payment fully covered by credit has method 'credit', takes no attempt and settles at once.
--
-- policy_replacements records one change of a paid individual trip: the version replaced, and
-- whether it was opened after the trip started (then only traveller names may change). A group
-- changes its roster through the insurer endorsement (ADR-034); its payment nets the same way.
--
-- Synthetic runtime (ADR-011): nothing here moves real money or changes real cover.
-- Rollback: restore finance_paid_payments from 038, drop finance_replacement_refunds and
-- policy_replacements, drop payments.credit_minor after no payment carries credit, and put
-- back the method check without 'credit'.

ALTER TABLE payments ADD COLUMN credit_minor bigint NOT NULL DEFAULT 0 CHECK(credit_minor >= 0);
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
 CHECK(method IN ('card','lao_qr','legacy_demo','credit'));
-- A credit payment is exactly one fully covered by the credit applied.
ALTER TABLE payments ADD CONSTRAINT payments_credit_method
 CHECK((method='credit') = (credit_minor > 0 AND credit_minor >= amount_minor));

CREATE TABLE policy_replacements (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 -- The paid version being replaced, and the version that replaced it once paid.
 from_snapshot uuid NOT NULL,
 from_case_version integer NOT NULL CHECK(from_case_version >= 1),
 to_snapshot uuid,
 -- Opened after the trip started: only traveller names may change (no payment, no penalty).
 names_only boolean NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','completed','discarded')),
 opened_by uuid NOT NULL REFERENCES users(id),
 opened_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(from_snapshot,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(to_snapshot,tenant_id) REFERENCES snapshots(id,tenant_id),
 CHECK((status='open') = (closed_at IS NULL)),
 CHECK((status='completed') = (to_snapshot IS NOT NULL))
);
-- One open change per trip.
CREATE UNIQUE INDEX policy_replacements_open ON policy_replacements(case_id) WHERE status='open';
CREATE INDEX policy_replacements_case ON policy_replacements(case_id,opened_at DESC);
ALTER TABLE policy_replacements ENABLE ROW LEVEL SECURITY;
CREATE POLICY policy_replacements_case ON policy_replacements
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=policy_replacements.case_id))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=policy_replacements.case_id));
GRANT SELECT,INSERT ON policy_replacements TO etravel_runtime;
GRANT UPDATE(to_snapshot,status,closed_at) ON policy_replacements TO etravel_runtime;

-- Premium lines: the cash each successful payment took (charge after credit), so a replaced
-- version is never counted twice. A payment covered by credit has no premium line.
CREATE OR REPLACE FUNCTION finance_paid_payments(p_from date, p_to date, p_currency text)
 RETURNS TABLE(payment_id uuid, provider_reference text, case_reference text, case_tenant_id uuid,
  case_tenant_kind text, insurer_id text, amount_minor bigint, currency text, paid_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT x.id,x.ref,x.case_reference,x.tenant_id,x.kind,x.insurer_id,x.amount_minor,x.currency,x.paid_at
 FROM (
  SELECT p.id,c.reference AS case_reference,c.tenant_id,o.kind,q.insurer_id,
   p.amount_minor - p.credit_minor AS amount_minor,p.currency,
   coalesce(a.reference, public.finance_legacy_reference(p.id)) AS ref,
   coalesce(a.completed_at,(SELECT min(e.created_at) FROM public.audit_events e
    WHERE e.case_id=c.id AND e.snapshot_id=p.snapshot_id
     AND e.action='payment.simulated_succeeded')) AS paid_at
  FROM public.payments p JOIN public.quotes q ON q.id=p.quote_id
  JOIN public.cases c ON c.id=q.case_id JOIN public.organisations o ON o.id=c.tenant_id
  LEFT JOIN public.payment_attempts a ON a.payment_id=p.id AND a.status='SUCCEEDED'
  WHERE p.status='SIMULATED_SUCCEEDED' AND p.currency=p_currency
   AND p.amount_minor > p.credit_minor
   AND public.actor_finance_role() IS NOT NULL) x
 WHERE x.paid_at >= (p_from::timestamp AT TIME ZONE 'Asia/Vientiane')
  AND x.paid_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Vientiane') $$;

-- Replacement refunds: a successful payment whose credit exceeded its premium returned the
-- difference (synthetic, at settlement). Statement refund lines and the ledger (any currency,
-- p_currency NULL) read these.
CREATE FUNCTION finance_replacement_refunds(p_from date, p_to date, p_currency text)
 RETURNS TABLE(payment_id uuid, provider_reference text, case_reference text, case_tenant_id uuid,
  case_tenant_kind text, insurer_id text, amount_minor bigint, currency text, paid_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p.id,public.finance_legacy_reference(p.id),c.reference,c.tenant_id,o.kind,q.insurer_id,
  p.credit_minor - p.amount_minor,p.currency,e.at
 FROM public.payments p JOIN public.quotes q ON q.id=p.quote_id
 JOIN public.cases c ON c.id=q.case_id JOIN public.organisations o ON o.id=c.tenant_id
 CROSS JOIN LATERAL (SELECT min(a.created_at) AS at FROM public.audit_events a
  WHERE a.case_id=c.id AND a.snapshot_id=p.snapshot_id
   AND a.action='payment.simulated_succeeded') e
 WHERE p.status='SIMULATED_SUCCEEDED' AND (p_currency IS NULL OR p.currency=p_currency)
  AND p.credit_minor > p.amount_minor
  AND public.actor_finance_role() IS NOT NULL
  AND e.at >= (p_from::timestamp AT TIME ZONE 'Asia/Vientiane')
  AND e.at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Vientiane') $$;
REVOKE ALL ON FUNCTION finance_replacement_refunds(date,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_replacement_refunds(date,date,text) TO etravel_runtime;

-- Government dashboard (ADR-075 rollup, as in 065): a replaced ePolicy is counted once, from
-- its newest version. Same signature, so the EXECUTE grant to etravel_gov_job stays.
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
    -- Migration 088: a group re-paid after a roster change counts once, from its newest task.
    AND NOT EXISTS(SELECT 1 FROM public.insurer_tasks later WHERE later.case_id=it_task.case_id
     AND later.created_at > it_task.created_at)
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
    -- Migration 088: a replaced individual ePolicy counts once, from its newest version.
    AND NOT EXISTS(SELECT 1 FROM public.individual_policy_trips later
     WHERE later.case_id=it.case_id AND later.created_at > it.created_at)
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
