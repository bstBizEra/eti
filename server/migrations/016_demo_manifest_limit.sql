ALTER TABLE import_batches DROP CONSTRAINT import_batches_accepted_count_check;
ALTER TABLE import_batches ADD CONSTRAINT import_batches_accepted_count_check
  CHECK (accepted_count BETWEEN 0 AND 10000);
ALTER TABLE import_batches DROP CONSTRAINT import_selection_pair;
ALTER TABLE import_batches ADD CONSTRAINT import_selection_pair CHECK (
  num_nonnulls(selected_source_rows, selection_digest) = 0
  OR (num_nonnulls(selected_source_rows, selection_digest) = 2
    AND applied_version IS NOT NULL
    AND cardinality(selected_source_rows) BETWEEN 1 AND 10000
    AND selection_digest ~ '^[0-9a-f]{64}$')
);
