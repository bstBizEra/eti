ALTER TABLE organisations
 ADD COLUMN parent_id uuid REFERENCES organisations(id) ON DELETE RESTRICT,
 ADD CONSTRAINT organisations_kind_check CHECK(kind IN (
  'individual','operator','insurer','agency','ministry','department','province','border_office'
 ));

CREATE FUNCTION guard_organisation_parent_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(7934613);
 IF NEW.parent_id IS NOT NULL AND EXISTS(
  WITH RECURSIVE ancestors(id,parent_id) AS (
   SELECT id,parent_id FROM organisations WHERE id=NEW.parent_id
   UNION
   SELECT o.id,o.parent_id FROM organisations o JOIN ancestors a ON o.id=a.parent_id
  )
  SELECT 1 FROM ancestors WHERE id=NEW.id
 ) THEN
  RAISE EXCEPTION 'Organisation hierarchy cannot contain a cycle' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER organisations_parent_cycle BEFORE INSERT OR UPDATE OF parent_id ON organisations
 FOR EACH ROW EXECUTE FUNCTION guard_organisation_parent_cycle();

CREATE TABLE platform_admin_grants (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 granted_by text NOT NULL,
 evidence_ref text NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_admin_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_admin_self_read ON platform_admin_grants FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true) AND active);
GRANT SELECT ON platform_admin_grants TO etravel_runtime;

CREATE TABLE platform_admin_events (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action IN ('organisation.created','organisation.updated','membership.upserted')),
 organisation_id uuid NOT NULL REFERENCES organisations(id),
 object_id uuid NOT NULL,
 before_state jsonb,
 after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER platform_admin_events_immutable BEFORE UPDATE OR DELETE ON platform_admin_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE platform_admin_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_admin_events_read ON platform_admin_events FOR SELECT
 USING(EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active));
CREATE POLICY platform_admin_events_insert ON platform_admin_events FOR INSERT
 WITH CHECK(actor_id::text=current_setting('app.user_id',true) AND EXISTS(
  SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active
 ));
GRANT SELECT,INSERT ON platform_admin_events TO etravel_runtime;

ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisation_member_read ON organisations FOR SELECT USING(
 EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=organisations.id
  AND m.user_id::text=current_setting('app.user_id',true) AND m.active)
 OR EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active)
);
CREATE POLICY organisation_admin_insert ON organisations FOR INSERT WITH CHECK(
 EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active)
);
CREATE POLICY organisation_admin_update ON organisations FOR UPDATE
 USING(EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active))
 WITH CHECK(EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active));
GRANT INSERT ON organisations TO etravel_runtime;
GRANT UPDATE(name,kind,parent_id) ON organisations TO etravel_runtime;

DROP POLICY membership_actor ON memberships;
CREATE POLICY membership_actor ON memberships FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true));
CREATE POLICY membership_admin_read ON memberships FOR SELECT USING(
 EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active)
);
CREATE POLICY membership_admin_insert ON memberships FOR INSERT WITH CHECK(
 user_id::text<>current_setting('app.user_id',true) AND
 EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active)
);
CREATE POLICY membership_admin_update ON memberships FOR UPDATE
 USING(user_id::text<>current_setting('app.user_id',true) AND EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active))
 WITH CHECK(user_id::text<>current_setting('app.user_id',true) AND EXISTS(SELECT 1 FROM platform_admin_grants g
  WHERE g.user_id::text=current_setting('app.user_id',true) AND g.active));
GRANT INSERT ON memberships TO etravel_runtime;
GRANT UPDATE(role,active) ON memberships TO etravel_runtime;
