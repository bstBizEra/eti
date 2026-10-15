CREATE TABLE import_batches (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),
 declared_source_kind text NOT NULL CHECK(declared_source_kind IN ('csv','xlsx')),
 source_digest text NOT NULL,
 rows_digest text NOT NULL,
 accepted_count integer NOT NULL CHECK(accepted_count BETWEEN 0 AND 1000),
 error_count integer NOT NULL CHECK(error_count>=0),
 applied_version integer,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id)
);
CREATE FUNCTION guard_import_batch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.applied_version IS NOT NULL OR NEW.id<>OLD.id OR NEW.tenant_id<>OLD.tenant_id OR NEW.case_id<>OLD.case_id OR NEW.actor_id<>OLD.actor_id OR NEW.declared_source_kind<>OLD.declared_source_kind OR NEW.source_digest<>OLD.source_digest OR NEW.rows_digest<>OLD.rows_digest OR NEW.accepted_count<>OLD.accepted_count OR NEW.error_count<>OLD.error_count THEN
  RAISE EXCEPTION 'Import record is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER import_batch_guard BEFORE UPDATE ON import_batches FOR EACH ROW EXECUTE FUNCTION guard_import_batch();
CREATE TRIGGER import_batch_no_delete BEFORE DELETE ON import_batches FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_case_scope ON import_batches USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=import_batches.case_id)) WITH CHECK(
 actor_id::text=current_setting('app.user_id',true) AND EXISTS(SELECT 1 FROM cases c WHERE c.id=import_batches.case_id AND c.status='DRAFT')
);
GRANT SELECT,INSERT ON import_batches TO etravel_runtime;
GRANT UPDATE(applied_version) ON import_batches TO etravel_runtime;
CREATE INDEX import_batches_case_time ON import_batches(case_id,created_at DESC);
