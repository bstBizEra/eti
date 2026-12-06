-- Phase 4 step 1: government oversight dashboard v1 (ADR-058). Ships dark behind
-- `gov.dashboard` (ADR-021, release ring 3). Government officers (gov_ministry,
-- gov_department, gov_province, gov_district; migration 014) read monthly COUNTS only,
-- filtered by the jurisdiction they hold. No table here holds a name, document number,
-- case reference, traveller key or any other per-person value: the unit is a cell of
-- (month, metric, province, district or checkpoint) with a whole-number count.
-- Everything is synthetic until a reviewed aggregation job replaces the seed (ADR-058).

INSERT INTO feature_flags(key,description) VALUES
 ('gov.dashboard','Government oversight dashboard: national, province and district counts only, no personal data (ADR-058).');

-- The actor's government role when the selected membership is an active gov_* one in an
-- organisation of kind 'government'; NULL otherwise. SECURITY DEFINER for the same reason as
-- actor_operations_role (migration 027): it reads only the actor's own membership row.
CREATE FUNCTION actor_gov_role() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.role FROM public.memberships m JOIN public.organisations o ON o.id=m.tenant_id
 WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id::text=current_setting('app.tenant_id',true)
  AND m.active AND o.kind='government'
  AND m.role IN ('gov_ministry','gov_department','gov_province','gov_district') $$;
REVOKE ALL ON FUNCTION actor_gov_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_gov_role() TO etravel_runtime;

-- Aggregate cells. Codes are ids from the versioned catalogs (public/reference, ADR-014):
-- province_id = lao-places pid, district_id = did, checkpoint_code = border-access id.
CREATE TABLE gov_stat_cells (
 period date NOT NULL CHECK(period = date_trunc('month', period)::date),
 metric text NOT NULL CHECK(metric IN (
  'insured_travellers','traveller_nights','group_tours_approved',
  'hospital_visits','sos_cases','border_crossings')),
 province_id integer NOT NULL CHECK(province_id > 0),
 -- Checkpoint cells belong to a province; every other metric is counted per district.
 district_id integer CHECK(district_id > 0),
 checkpoint_code text CHECK(checkpoint_code ~ '^[0-9]{1,6}$'),
 value integer NOT NULL CHECK(value >= 0),
 catalog_version text NOT NULL CHECK(length(catalog_version) BETWEEN 1 AND 80),
 -- Until ADR-058's aggregation job is reviewed every cell is seeded sample data.
 source text NOT NULL DEFAULT 'synthetic_seed' CHECK(source IN ('synthetic_seed')),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 refreshed_at timestamptz NOT NULL DEFAULT now(),
 CHECK((metric = 'border_crossings') = (checkpoint_code IS NOT NULL)),
 CHECK(metric = 'border_crossings' OR district_id IS NOT NULL)
);
CREATE UNIQUE INDEX gov_stat_cells_key ON gov_stat_cells(
 period, metric, province_id, COALESCE(district_id, 0), COALESCE(checkpoint_code, ''));
CREATE INDEX gov_stat_cells_area ON gov_stat_cells(province_id, district_id, period);

-- Read: a government officer, and only cells inside a jurisdiction they hold. National
-- officers read every cell; a province officer the cells of their provinces; a district
-- officer the cells of their districts (checkpoint cells carry no district, so a district
-- officer sees none). Every other role, eTravel staff included, reads nothing. Writes stay
-- with the migration identity (seed now, the reviewed aggregation job later).
ALTER TABLE gov_stat_cells ENABLE ROW LEVEL SECURITY;
CREATE POLICY gov_stat_cells_jurisdiction ON gov_stat_cells FOR SELECT USING(
 actor_gov_role() IS NOT NULL AND (
  EXISTS(SELECT 1 FROM actor_jurisdiction_codes('national'))
  OR province_id::text IN (SELECT actor_jurisdiction_codes('province'))
  OR district_id::text IN (SELECT actor_jurisdiction_codes('district'))));
GRANT SELECT ON gov_stat_cells TO etravel_runtime;

-- Disclosure policy, one row. A count from 1 to min_cell-1 is shown as "fewer than
-- min_cell" and never sent to the browser (ADR-058). Kept as data so the admin Settings
-- screen can show it; changing it is an admin decision recorded through that screen.
CREATE TABLE gov_dashboard_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 min_cell integer NOT NULL DEFAULT 5 CHECK(min_cell BETWEEN 3 AND 50),
 months_shown integer NOT NULL DEFAULT 6 CHECK(months_shown BETWEEN 3 AND 24),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO gov_dashboard_policy(id) VALUES(true);
GRANT SELECT ON gov_dashboard_policy TO etravel_runtime;
