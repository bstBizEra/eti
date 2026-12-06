-- Trip dates for a found hospital cover check (ADR-042 amendment, 6 Dec 2026). A guarantee of
-- payment request must have an admission date inside the covered trip; the browser already
-- limits the date picker (PR #69), and this lets the API refuse it too. The trip dates live
-- only in the case's sealed payload, which the hospital tenant cannot read, so the API copies
-- the two dates it already shows the desk at check time into this row, beside the check.
-- Holds no traveller identity: a check id, the hospital tenant and two dates.
CREATE TABLE hospital_cover_check_trips (
 check_id uuid PRIMARY KEY REFERENCES hospital_cover_checks(id),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 start_date date NOT NULL,
 end_date date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_date >= start_date)
);
CREATE TRIGGER hospital_cover_check_trips_immutable BEFORE UPDATE OR DELETE ON hospital_cover_check_trips
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Read: staff of the same tenant at the check's facility, as for the check itself.
-- Insert: only for the actor's own FOUND check in their tenant, made in the last 30 minutes
-- (the window a check stays usable). The primary key keeps it to one row per check.
ALTER TABLE hospital_cover_check_trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY hospital_cover_check_trips_read ON hospital_cover_check_trips FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND EXISTS(SELECT 1 FROM hospital_cover_checks k WHERE k.id=hospital_cover_check_trips.check_id
  AND k.facility_id IN (SELECT actor_facility_ids())));
CREATE POLICY hospital_cover_check_trips_insert ON hospital_cover_check_trips FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND EXISTS(SELECT 1 FROM hospital_cover_checks k WHERE k.id=hospital_cover_check_trips.check_id
  AND k.tenant_id=hospital_cover_check_trips.tenant_id
  AND k.actor_id::text=current_setting('app.user_id',true)
  AND k.outcome='FOUND'
  AND k.facility_id IN (SELECT actor_facility_ids())
  AND k.created_at > now()-interval '30 minutes'));
GRANT SELECT ON hospital_cover_check_trips TO etravel_runtime;
GRANT INSERT(check_id,tenant_id,start_date,end_date) ON hospital_cover_check_trips TO etravel_runtime;
