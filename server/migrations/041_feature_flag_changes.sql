-- Release rollout audit (ADR-046). Every rule the release CLI (`scripts/pilot.ts`, run as
-- `npm run release` or `npm run pilot`) writes leaves one append-only row here, inserted in the
-- same transaction as the feature_flag_rules write, naming the operator, the reason and the
-- environment. admin_audit_events is not reused: it needs a tenant and a signed-in user, and the
-- CLI is an operator tool run with the migration/operations identity.
--
-- No flag default or rule changes here. Keys and tenants are kept without foreign keys so the
-- record outlives a removed flag or organisation.
CREATE TABLE feature_flag_changes (
 id uuid PRIMARY KEY,
 run_id uuid NOT NULL,
 flag_key text NOT NULL CHECK(flag_key ~ '^[a-z0-9][a-z0-9._-]{1,63}$'),
 tenant_id uuid,
 role text CHECK(role IN (
  'customer','preparer','submitter','tourism','security','insurer',
  'admin','staff','finance','hospital',
  'gov_ministry','gov_department','gov_province','gov_district','border')),
 enabled_before boolean,
 enabled_after boolean NOT NULL,
 ring smallint CHECK(ring BETWEEN 0 AND 9),
 manifest_version integer CHECK(manifest_version >= 1),
 operator text NOT NULL CHECK(length(btrim(operator)) BETWEEN 2 AND 100),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 500),
 environment text NOT NULL CHECK(length(environment) BETWEEN 1 AND 64),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(tenant_id IS NOT NULL OR role IS NOT NULL),
 CHECK(enabled_before IS DISTINCT FROM enabled_after)
);
CREATE INDEX feature_flag_changes_flag ON feature_flag_changes(flag_key, created_at DESC);

CREATE TRIGGER feature_flag_changes_immutable BEFORE UPDATE OR DELETE ON feature_flag_changes
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER feature_flag_changes_no_truncate BEFORE TRUNCATE ON feature_flag_changes
 FOR EACH STATEMENT EXECUTE FUNCTION immutable_record();

-- RLS on with no policy and no grant: the runtime role can neither read nor write the record.
-- Only the migration/operations identity (table owner) appends, as for feature_flag_rules.
ALTER TABLE feature_flag_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON feature_flag_changes FROM PUBLIC;
