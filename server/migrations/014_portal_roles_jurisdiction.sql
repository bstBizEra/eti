-- Phase 0: roles for the planned portals and the jurisdiction they act in.
-- New roles start with no case access: every existing policy and API action names
-- the roles it allows, so a new role reads nothing until a later change grants it.
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check CHECK(role IN (
 'customer','preparer','submitter','tourism','security','insurer',
 'admin','staff','finance','hospital',
 'gov_ministry','gov_department','gov_province','gov_district','border'));

-- Which jurisdiction scope each role may hold. Roles not listed hold none.
CREATE FUNCTION jurisdiction_scope_for_role(role text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE role
  WHEN 'gov_ministry' THEN 'national'
  WHEN 'gov_department' THEN 'national'
  WHEN 'gov_province' THEN 'province'
  WHEN 'gov_district' THEN 'district'
  WHEN 'border' THEN 'checkpoint'
 END $$;

-- Codes are source identifiers from the versioned place and border catalogs
-- (public/reference). ADR-014: they are not yet authority codes, so each row keeps
-- the catalog version it was chosen from.
CREATE TABLE jurisdiction_assignments (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 scope text NOT NULL CHECK(scope IN ('national','province','district','checkpoint')),
 code text NOT NULL CHECK(code ~ '^[A-Za-z0-9-]{1,32}$'),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 160),
 catalog_version text NOT NULL CHECK(length(catalog_version) BETWEEN 1 AND 80),
 active boolean NOT NULL DEFAULT true,
 granted_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(user_id,tenant_id) REFERENCES memberships(user_id,tenant_id),
 UNIQUE(user_id,tenant_id,scope,code)
);
CREATE INDEX jurisdiction_actor ON jurisdiction_assignments(user_id,tenant_id) WHERE active;

CREATE FUNCTION jurisdiction_matches_role() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE member_role text;
BEGIN
 SELECT role INTO member_role FROM memberships WHERE user_id=NEW.user_id AND tenant_id=NEW.tenant_id;
 IF jurisdiction_scope_for_role(member_role) IS DISTINCT FROM NEW.scope THEN
  RAISE EXCEPTION 'Role % cannot hold a % jurisdiction', member_role, NEW.scope;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER jurisdiction_role_check BEFORE INSERT OR UPDATE ON jurisdiction_assignments
 FOR EACH ROW EXECUTE FUNCTION jurisdiction_matches_role();

-- A role change cannot leave an active assignment the new role may not hold.
CREATE FUNCTION membership_role_keeps_jurisdiction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM jurisdiction_assignments j WHERE j.user_id=NEW.user_id
   AND j.tenant_id=NEW.tenant_id AND j.active
   AND jurisdiction_scope_for_role(NEW.role) IS DISTINCT FROM j.scope) THEN
  RAISE EXCEPTION 'Deactivate jurisdiction assignments before changing this role';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER membership_role_jurisdiction BEFORE UPDATE OF role ON memberships
 FOR EACH ROW EXECUTE FUNCTION membership_role_keeps_jurisdiction();

-- The runtime role reads only the signed-in user's assignments in the selected tenant.
-- Granting or revoking stays with the migration identity until the admin console
-- (Phase 2) adds an audited, four-eyes path.
ALTER TABLE jurisdiction_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY jurisdiction_actor ON jurisdiction_assignments USING(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON jurisdiction_assignments TO etravel_runtime;

-- For later policies: the active codes the current actor holds for a scope.
CREATE FUNCTION actor_jurisdiction_codes(wanted text) RETURNS SETOF text
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT j.code FROM jurisdiction_assignments j JOIN memberships m
  ON m.user_id=j.user_id AND m.tenant_id=j.tenant_id AND m.active
 WHERE j.active AND j.scope=wanted
  AND j.user_id::text=current_setting('app.user_id',true)
  AND j.tenant_id::text=current_setting('app.tenant_id',true) $$;
GRANT EXECUTE ON FUNCTION actor_jurisdiction_codes(text) TO etravel_runtime;
