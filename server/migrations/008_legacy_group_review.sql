ALTER TABLE snapshots ADD COLUMN legacy_review_required boolean NOT NULL DEFAULT false;

-- Mark pre-007 group snapshots without changing their immutable payload or hash.
ALTER TABLE snapshots DISABLE TRIGGER snapshots_immutable;
UPDATE snapshots s SET legacy_review_required=true
FROM cases c, schema_migrations m
WHERE c.id=s.case_id AND c.kind='group' AND m.version=7 AND s.created_at < m.applied_at;
ALTER TABLE snapshots ENABLE TRIGGER snapshots_immutable;
