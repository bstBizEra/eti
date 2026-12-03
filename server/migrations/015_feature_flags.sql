-- Phase 0: server-side feature flags (ADR-021). A flag lets a feature ship dark and be
-- switched on per tenant and/or role without a deploy. Every flag defaults off.
-- Flags and rules are changed by migrations or the operations identity for now; an
-- audited editor belongs to the Phase 2 admin console.
CREATE TABLE feature_flags (
 key text PRIMARY KEY CHECK(key ~ '^[a-z0-9][a-z0-9._-]{1,63}$'),
 description text NOT NULL CHECK(length(description) BETWEEN 1 AND 300),
 default_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- A rule narrows a flag to a tenant, a role, or a role inside a tenant. The most
-- specific matching rule wins: tenant+role, then tenant, then role, then the default.
-- The role list repeats the memberships check (migration 014) so a typo cannot
-- silently match nobody; a migration adding a role updates both.
CREATE TABLE feature_flag_rules (
 id uuid PRIMARY KEY,
 flag_key text NOT NULL REFERENCES feature_flags(key) ON DELETE CASCADE,
 tenant_id uuid REFERENCES organisations(id),
 role text CHECK(role IN (
  'customer','preparer','submitter','tourism','security','insurer',
  'admin','staff','finance','hospital',
  'gov_ministry','gov_department','gov_province','gov_district','border')),
 enabled boolean NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(tenant_id IS NOT NULL OR role IS NOT NULL),
 UNIQUE NULLS NOT DISTINCT (flag_key, tenant_id, role)
);
CREATE INDEX feature_flag_rules_tenant ON feature_flag_rules(tenant_id) WHERE tenant_id IS NOT NULL;

-- Flag definitions hold no tenant data and are readable by every signed-in request.
ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;
CREATE POLICY feature_flags_read ON feature_flags FOR SELECT USING(true);
-- A rule for another tenant is never visible to, and so never affects, the actor.
ALTER TABLE feature_flag_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY feature_flag_rules_scope ON feature_flag_rules FOR SELECT USING(
 tenant_id IS NULL OR tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON feature_flags, feature_flag_rules TO etravel_runtime;

-- Seeded flags match open Phase 0 decisions. All stay off; nothing user-visible changes.
INSERT INTO feature_flags(key,description) VALUES
 ('ui.portal-accent-band','Portal accent band in the app header; awaiting design sign-off.'),
 ('portal.hospital','Hospital portal screens (planned; ADR-018). Placeholder only while off.'),
 ('portal.border','Border checkpoint portal screens (planned; ADR-018). Placeholder only while off.');
