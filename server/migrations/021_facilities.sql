-- Phase 1: hospital finder directory (ADR-029). One row is one medical facility a
-- traveller can look up: a hospital or clinic in a province and district of the Lao place
-- catalog (public/reference/lao-places.json, kept with the catalog version it was chosen
-- from). Directory data is reference data, not tenant data: any signed-in user reads the
-- active rows; only the eTravel admin and staff roles (migration 014) write them, through
-- the API, until the audited Phase 2 admin console exists.
--
-- A listing never says a facility is covered, approved or in an insurer's network:
-- `insurer_networks` is a placeholder list with no verified meaning yet (ADR-029 PENDING),
-- and the traveller UI always asks the traveller to confirm cover with their insurer.
-- `source` and `verified_on` say where a row came from and when someone last checked it;
-- a row without `verified_on` is shown as unverified.
CREATE TABLE facilities (
 id uuid PRIMARY KEY,
 name_en text NOT NULL CHECK(length(btrim(name_en)) BETWEEN 1 AND 160),
 name_lo text NOT NULL CHECK(length(btrim(name_lo)) BETWEEN 1 AND 160),
 kind text NOT NULL CHECK(kind IN ('hospital','clinic')),
 province_id integer NOT NULL CHECK(province_id > 0),
 district_id integer NOT NULL CHECK(district_id > 0),
 catalog_version text NOT NULL CHECK(length(catalog_version) BETWEEN 1 AND 80),
 address text NOT NULL DEFAULT '' CHECK(length(address) <= 300),
 -- Digits, spaces and + - ( ) only, so the tel: link cannot carry anything else.
 phone text CHECK(phone ~ '^\+?[0-9][0-9 ()-]{2,23}$'),
 opening_hours text NOT NULL DEFAULT '' CHECK(length(opening_hours) <= 200),
 emergency_24h boolean NOT NULL DEFAULT false,
 latitude double precision CHECK(latitude BETWEEN -90 AND 90),
 longitude double precision CHECK(longitude BETWEEN -180 AND 180),
 insurer_networks text[] NOT NULL DEFAULT '{}' CHECK(cardinality(insurer_networks) <= 20),
 source text NOT NULL CHECK(length(btrim(source)) BETWEEN 1 AND 200),
 verified_on date,
 active boolean NOT NULL DEFAULT true,
 created_by uuid REFERENCES users(id),
 updated_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 -- Coordinates come as a pair or not at all.
 CHECK((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX facilities_province ON facilities(province_id, name_en) WHERE active;

-- The database stamps the change time; the creator and creation time never move.
CREATE FUNCTION facility_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.created_by,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.created_by,OLD.created_at) THEN
  RAISE EXCEPTION 'Facility identity and creation are fixed';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER facilities_touch BEFORE UPDATE ON facilities
 FOR EACH ROW EXECUTE FUNCTION facility_touch();
-- Rows are retired with active=false, never deleted, so a saved list never points nowhere.
CREATE TRIGGER facilities_no_delete BEFORE DELETE ON facilities
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- True when the actor's selected membership is an active admin or staff one.
-- Memberships RLS (migration 001) already limits the lookup to the actor's own rows.
CREATE FUNCTION actor_is_directory_editor() RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT EXISTS(SELECT 1 FROM memberships m
  WHERE m.user_id::text=current_setting('app.user_id',true)
   AND m.tenant_id::text=current_setting('app.tenant_id',true)
   AND m.active AND m.role IN ('admin','staff')) $$;
GRANT EXECUTE ON FUNCTION actor_is_directory_editor() TO etravel_runtime;

-- Any signed-in request reads active rows; editors also see retired ones. An anonymous
-- transaction (no app.user_id) reads nothing.
ALTER TABLE facilities ENABLE ROW LEVEL SECURITY;
CREATE POLICY facilities_read ON facilities FOR SELECT USING(
 coalesce(current_setting('app.user_id',true),'')<>''
 AND (active OR actor_is_directory_editor()));
CREATE POLICY facilities_insert ON facilities FOR INSERT WITH CHECK(
 actor_is_directory_editor()
 AND created_by::text=current_setting('app.user_id',true)
 AND updated_by::text=current_setting('app.user_id',true));
CREATE POLICY facilities_update ON facilities FOR UPDATE USING(actor_is_directory_editor())
 WITH CHECK(actor_is_directory_editor()
  AND updated_by::text=current_setting('app.user_id',true));

-- No DELETE; timestamps and the creator stay with the database and the insert.
GRANT SELECT ON facilities TO etravel_runtime;
GRANT INSERT(id,name_en,name_lo,kind,province_id,district_id,catalog_version,address,phone,
 opening_hours,emergency_24h,latitude,longitude,insurer_networks,source,verified_on,active,
 created_by,updated_by) ON facilities TO etravel_runtime;
GRANT UPDATE(name_en,name_lo,kind,province_id,district_id,catalog_version,address,phone,
 opening_hours,emergency_24h,latitude,longitude,insurer_networks,source,verified_on,active,
 updated_by) ON facilities TO etravel_runtime;
