DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='etravel_runtime') THEN CREATE ROLE etravel_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;
GRANT etravel_runtime TO CURRENT_USER;
CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY, issuer text NOT NULL, subject text NOT NULL, name text NOT NULL, UNIQUE(issuer,subject));
CREATE TABLE organisations (id uuid PRIMARY KEY, name text NOT NULL, kind text NOT NULL);
CREATE TABLE memberships (user_id uuid REFERENCES users(id), tenant_id uuid REFERENCES organisations(id), role text NOT NULL CHECK(role IN ('customer','preparer','submitter','tourism','security')), active boolean NOT NULL DEFAULT true, PRIMARY KEY(user_id,tenant_id));
CREATE TABLE sessions (token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), csrf text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE oidc_transactions (state_hash text PRIMARY KEY, verifier text NOT NULL, nonce text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE cases (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES organisations(id), owner_id uuid NOT NULL REFERENCES users(id), reference text NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN ('individual','group')), status text NOT NULL CHECK(status IN ('DRAFT','SUBMITTED')), version integer NOT NULL DEFAULT 1,
 payload text NOT NULL, current_snapshot uuid, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,tenant_id)
);
CREATE TABLE snapshots (
 id uuid PRIMARY KEY, case_id uuid NOT NULL, tenant_id uuid NOT NULL, version integer NOT NULL,
 payload text NOT NULL, snapshot_hash text NOT NULL, insured_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id), UNIQUE(case_id,version), UNIQUE(id,tenant_id)
);
ALTER TABLE cases ADD FOREIGN KEY(current_snapshot,tenant_id) REFERENCES snapshots(id,tenant_id);
CREATE TABLE review_grants (snapshot_id uuid NOT NULL, tenant_id uuid NOT NULL, reviewer_id uuid NOT NULL REFERENCES users(id), stage text NOT NULL CHECK(stage IN ('tourism','security')), active boolean NOT NULL DEFAULT true, FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id), PRIMARY KEY(snapshot_id,reviewer_id,stage));
CREATE TABLE decisions (id uuid PRIMARY KEY, snapshot_id uuid NOT NULL, tenant_id uuid NOT NULL, reviewer_id uuid NOT NULL REFERENCES users(id), stage text NOT NULL CHECK(stage IN ('tourism','security')), outcome text NOT NULL CHECK(outcome IN ('DEMO_APPROVED','RETURNED','REJECTED')), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id), UNIQUE(snapshot_id,stage));
CREATE TABLE quotes (id uuid PRIMARY KEY, case_id uuid NOT NULL, tenant_id uuid NOT NULL, snapshot_id uuid NOT NULL, insured_hash text NOT NULL, product_id text NOT NULL, product_name text NOT NULL, terms_version text NOT NULL, amount_minor bigint NOT NULL CHECK(amount_minor>0), currency text NOT NULL, expires_at timestamptz NOT NULL, accepted_at timestamptz, synthetic boolean NOT NULL DEFAULT true, FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id), FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id), UNIQUE(id,tenant_id));
CREATE TABLE payments (id uuid PRIMARY KEY, quote_id uuid NOT NULL, tenant_id uuid NOT NULL, idempotency_key uuid NOT NULL, status text NOT NULL CHECK(status IN ('PENDING','SIMULATED_SUCCEEDED','SIMULATED_FAILED')), amount_minor bigint NOT NULL, currency text NOT NULL, synthetic boolean NOT NULL DEFAULT true, FOREIGN KEY(quote_id,tenant_id) REFERENCES quotes(id,tenant_id), UNIQUE(tenant_id,idempotency_key), UNIQUE(quote_id));
CREATE TABLE bind_attempts (id uuid PRIMARY KEY, case_id uuid NOT NULL, tenant_id uuid NOT NULL, quote_id uuid NOT NULL, status text NOT NULL CHECK(status IN ('SIMULATED_CONFIRMED','SIMULATED_DECLINED','SIMULATED_UNKNOWN')), synthetic boolean NOT NULL DEFAULT true CHECK(synthetic), FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id), FOREIGN KEY(quote_id,tenant_id) REFERENCES quotes(id,tenant_id), UNIQUE(quote_id));
CREATE TABLE commands (tenant_id uuid NOT NULL, key uuid NOT NULL, operation text NOT NULL, request_hash text NOT NULL, resource_id uuid NOT NULL, PRIMARY KEY(tenant_id,key));
CREATE TABLE audit_events (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, case_id uuid NOT NULL, snapshot_id uuid, actor_id uuid NOT NULL REFERENCES users(id), action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id));
CREATE TABLE outbox_events (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, case_id uuid NOT NULL, event_type text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz, FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id));
CREATE INDEX cases_tenant_updated ON cases(tenant_id,updated_at DESC);
CREATE INDEX grants_reviewer ON review_grants(reviewer_id,active);
CREATE INDEX audit_case_time ON audit_events(case_id,created_at);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Immutable record'; END $$;
CREATE TRIGGER snapshots_immutable BEFORE UPDATE OR DELETE ON snapshots FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER decisions_immutable BEFORE UPDATE OR DELETE ON decisions FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_actor ON memberships USING(user_id::text=current_setting('app.user_id',true));
ALTER TABLE cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY cases_tenant ON cases USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE review_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY grants_access ON review_grants USING(reviewer_id::text=current_setting('app.user_id',true) OR tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY snapshot_access ON snapshots USING(tenant_id::text=current_setting('app.tenant_id',true) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=snapshots.id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY decision_access ON decisions USING(tenant_id::text=current_setting('app.tenant_id',true) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=decisions.snapshot_id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)) WITH CHECK(reviewer_id::text=current_setting('app.user_id',true) AND EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=decisions.snapshot_id AND g.reviewer_id=decisions.reviewer_id AND g.stage=decisions.stage AND g.active));
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_access ON audit_events USING(tenant_id::text=current_setting('app.tenant_id',true) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=audit_events.snapshot_id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)) WITH CHECK(actor_id::text=current_setting('app.user_id',true) AND (tenant_id::text=current_setting('app.tenant_id',true) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=audit_events.snapshot_id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)));
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY quotes_tenant ON quotes USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY payments_tenant ON payments USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE bind_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY binds_tenant ON bind_attempts USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY commands_tenant ON commands USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY outbox_tenant ON outbox_events USING(tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
GRANT USAGE ON SCHEMA public TO etravel_runtime;
GRANT SELECT ON users,organisations,memberships TO etravel_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON sessions,oidc_transactions TO etravel_runtime;
GRANT INSERT ON users TO etravel_runtime;
GRANT SELECT,INSERT,UPDATE ON cases,quotes,payments,review_grants,outbox_events TO etravel_runtime;
GRANT SELECT,INSERT ON snapshots,decisions,bind_attempts,commands,audit_events TO etravel_runtime;
