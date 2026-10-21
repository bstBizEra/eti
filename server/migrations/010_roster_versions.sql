ALTER TABLE cases ADD COLUMN roster_version integer NOT NULL DEFAULT 1 CHECK(roster_version>0);
-- Historical encrypted snapshots are not rewritten; NULL records unknown legacy roster lineage.
ALTER TABLE snapshots ADD COLUMN roster_version integer CHECK(roster_version>0);
