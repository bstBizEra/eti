CREATE TABLE profile_versions (
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 kind text NOT NULL CHECK(kind IN ('personal','company')),
 owner_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 payload text NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,kind,owner_id,version)
);
CREATE TRIGGER profile_versions_immutable BEFORE UPDATE OR DELETE ON profile_versions FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE profile_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY profile_scope ON profile_versions USING (
 tenant_id::text=current_setting('app.tenant_id',true) AND
 ((kind='personal' AND owner_id::text=current_setting('app.user_id',true) AND EXISTS(
   SELECT 1 FROM memberships m WHERE m.user_id=owner_id AND m.tenant_id=profile_versions.tenant_id AND m.active AND m.role='customer'
 )) OR (kind='company' AND owner_id=tenant_id AND EXISTS(
   SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=profile_versions.tenant_id AND m.active AND m.role IN ('preparer','submitter')
 )))
) WITH CHECK (
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_id::text=current_setting('app.user_id',true) AND
 ((kind='personal' AND owner_id::text=current_setting('app.user_id',true) AND EXISTS(
   SELECT 1 FROM memberships m WHERE m.user_id=owner_id AND m.tenant_id=profile_versions.tenant_id AND m.active AND m.role='customer'
 )) OR (kind='company' AND owner_id=tenant_id AND EXISTS(
   SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=profile_versions.tenant_id AND m.active AND m.role IN ('preparer','submitter')
 )))
);
GRANT SELECT,INSERT ON profile_versions TO etravel_runtime;
