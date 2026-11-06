-- Summary data is frozen with new encrypted snapshots. Older snapshots use read-time fallback.
ALTER TABLE snapshots ADD COLUMN review_destination text;
ALTER TABLE snapshots ADD COLUMN review_traveller_count integer CHECK (review_traveller_count >= 0);
ALTER TABLE snapshots ADD CONSTRAINT review_summary_pair CHECK ((review_destination IS NULL) = (review_traveller_count IS NULL));
