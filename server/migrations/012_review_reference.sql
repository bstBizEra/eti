-- Copy the case reference into immutable snapshot metadata for scoped queue searches.
ALTER TABLE snapshots ADD COLUMN case_reference text;
ALTER TABLE snapshots DISABLE TRIGGER snapshots_immutable;
UPDATE snapshots s SET case_reference=c.reference FROM cases c WHERE c.id=s.case_id AND c.tenant_id=s.tenant_id;
ALTER TABLE snapshots ENABLE TRIGGER snapshots_immutable;
CREATE FUNCTION snapshot_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.case_reference := (SELECT reference FROM cases WHERE id=NEW.case_id AND tenant_id=NEW.tenant_id);
 RETURN NEW;
END $$;
CREATE TRIGGER snapshot_reference BEFORE INSERT ON snapshots FOR EACH ROW EXECUTE FUNCTION snapshot_reference();
ALTER TABLE snapshots ALTER COLUMN case_reference SET NOT NULL;
CREATE INDEX snapshots_case_reference ON snapshots(case_reference);
