GRANT INSERT ON organisations, memberships TO etravel_runtime;

CREATE TABLE kyc_versions (
  tenant_id uuid NOT NULL REFERENCES organisations(id),
  owner_id uuid NOT NULL REFERENCES users(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('DEMO_PENDING', 'DEMO_COMPLETE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_id, version)
);
CREATE TRIGGER kyc_versions_immutable BEFORE UPDATE OR DELETE ON kyc_versions
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE kyc_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY kyc_owner ON kyc_versions USING (
  tenant_id::text = current_setting('app.tenant_id', true)
  AND owner_id::text = current_setting('app.user_id', true)
  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = owner_id AND m.tenant_id = kyc_versions.tenant_id AND m.active)
) WITH CHECK (
  tenant_id::text = current_setting('app.tenant_id', true)
  AND owner_id::text = current_setting('app.user_id', true)
  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = owner_id AND m.tenant_id = kyc_versions.tenant_id AND m.active)
);
GRANT SELECT, INSERT ON kyc_versions TO etravel_runtime;
