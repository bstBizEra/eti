ALTER TABLE import_batches ADD COLUMN selected_source_rows integer[];
ALTER TABLE import_batches ADD COLUMN selection_digest text;
ALTER TABLE import_batches ADD CONSTRAINT import_selection_pair CHECK (
 num_nonnulls(selected_source_rows,selection_digest)=0
 OR (num_nonnulls(selected_source_rows,selection_digest)=2 AND applied_version IS NOT NULL AND cardinality(selected_source_rows) BETWEEN 1 AND 1000 AND selection_digest ~ '^[0-9a-f]{64}$')
);
GRANT UPDATE(selected_source_rows,selection_digest) ON import_batches TO etravel_runtime;

CREATE OR REPLACE FUNCTION guard_import_batch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.applied_version IS NOT NULL OR NEW.id<>OLD.id OR NEW.tenant_id<>OLD.tenant_id OR NEW.case_id<>OLD.case_id OR NEW.actor_id<>OLD.actor_id OR NEW.declared_source_kind<>OLD.declared_source_kind OR NEW.source_digest<>OLD.source_digest OR NEW.rows_digest<>OLD.rows_digest OR NEW.accepted_count<>OLD.accepted_count OR NEW.error_count<>OLD.error_count OR NEW.applied_version IS NULL OR (NEW.selected_source_rows IS NULL)<>(NEW.selection_digest IS NULL) THEN
  RAISE EXCEPTION 'Import record is immutable';
 END IF;
 RETURN NEW;
END $$;
