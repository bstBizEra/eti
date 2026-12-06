-- Trip facts for the insurer's bind decision (ADR-034 amendment, UX test finding 4, 6 Dec 2026).
-- The insurer decided from reference, package, traveller count and premium only. The case
-- payload is sealed for the agency tenant, so the API copies the few facts an underwriter
-- needs when it queues the task: trip dates, destination as typed, and traveller counts by
-- age band on the start date. No names, birth dates or document numbers.
CREATE TABLE insurer_task_trips (
 task_id uuid PRIMARY KEY REFERENCES insurer_tasks(id),
 start_date date NOT NULL,
 end_date date NOT NULL,
 destination text NOT NULL CHECK(length(destination) BETWEEN 1 AND 120),
 -- {"under18": n, "adult": n, "over64": n, "unknown": n}: counts only.
 age_bands jsonb NOT NULL CHECK(jsonb_typeof(age_bands)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_date >= start_date)
);
CREATE TRIGGER insurer_task_trips_immutable BEFORE UPDATE OR DELETE ON insurer_task_trips
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Read: whoever can read the task (insurer_task_scope: the case's viewers and members of the
-- task's insurer tenant). Insert: the agency tenant that owns the task's case.
ALTER TABLE insurer_task_trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY insurer_task_trips_read ON insurer_task_trips FOR SELECT USING(
 EXISTS(SELECT 1 FROM insurer_tasks t WHERE t.id=insurer_task_trips.task_id));
CREATE POLICY insurer_task_trips_insert ON insurer_task_trips FOR INSERT WITH CHECK(
 EXISTS(SELECT 1 FROM insurer_tasks t JOIN cases c ON c.id=t.case_id AND c.tenant_id=t.tenant_id
  WHERE t.id=insurer_task_trips.task_id
   AND t.tenant_id::text=current_setting('app.tenant_id',true)));
GRANT SELECT, INSERT ON insurer_task_trips TO etravel_runtime;

-- TeleTour state of the case behind each of the actor's insurer tasks: the latest TeleTour
-- version's review state and, once both stages approved it, when. The insurer reads no
-- TeleTour row itself; this returns only a state word and a time, and only for tasks of the
-- actor's own insurer tenant while they are an active insurer member there.
CREATE FUNCTION insurer_task_teletour(p_tasks uuid[])
 RETURNS TABLE(task_id uuid, state text, tour_version integer, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT t.id,
  CASE
   WHEN s.id IS NULL THEN 'NOT_SUBMITTED'
   WHEN EXISTS(SELECT 1 FROM public.decisions d WHERE d.snapshot_id=s.id AND d.outcome='REJECTED') THEN 'REJECTED'
   WHEN EXISTS(SELECT 1 FROM public.decisions d WHERE d.snapshot_id=s.id AND d.outcome='RETURNED') THEN 'RETURNED'
   WHEN (SELECT count(DISTINCT d.stage) FROM public.decisions d WHERE d.snapshot_id=s.id
          AND d.outcome='DEMO_APPROVED')=2 THEN 'APPROVED'
   ELSE 'IN_REVIEW'
  END,
  s.version,
  CASE WHEN (SELECT count(DISTINCT d.stage) FROM public.decisions d WHERE d.snapshot_id=s.id
          AND d.outcome='DEMO_APPROVED')=2
   THEN (SELECT max(d.created_at) FROM public.decisions d WHERE d.snapshot_id=s.id) END
 FROM public.insurer_tasks t
 LEFT JOIN LATERAL (SELECT x.id,x.version FROM public.snapshots x
   WHERE x.case_id=t.case_id AND x.tenant_id=t.tenant_id AND x.purpose='teletour'
   ORDER BY x.version DESC LIMIT 1) s ON true
 WHERE t.id=ANY(p_tasks)
  AND t.insurer_tenant_id::text=current_setting('app.tenant_id',true)
  AND EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
   AND m.tenant_id=t.insurer_tenant_id AND m.active AND m.role='insurer') $$;
REVOKE ALL ON FUNCTION insurer_task_teletour(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurer_task_teletour(uuid[]) TO etravel_runtime;
