CREATE TABLE trip_memberships (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('case','legacy_qr')),
 legacy_anchor_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(legacy_anchor_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 UNIQUE(id,case_id,tenant_id)
);
CREATE INDEX trip_memberships_case ON trip_memberships(case_id);
CREATE TRIGGER trip_memberships_immutable BEFORE UPDATE OR DELETE ON trip_memberships
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE trip_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY trip_membership_case_scope ON trip_memberships
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=trip_memberships.case_id))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=trip_memberships.case_id));
GRANT SELECT,INSERT ON trip_memberships TO etravel_runtime;

ALTER TABLE verification_handles ADD COLUMN membership_id uuid;
CREATE TEMP TABLE legacy_qr_memberships ON COMMIT DROP AS
 SELECT h.id AS handle_id,gen_random_uuid() AS membership_id,h.case_id,h.tenant_id,
 COALESCE(c.current_snapshot,(
  SELECT s.id FROM snapshots s WHERE s.case_id=h.case_id AND s.purpose='teletour'
  ORDER BY s.version DESC LIMIT 1
 )) AS anchor_id
 FROM verification_handles h JOIN cases c ON c.id=h.case_id;
INSERT INTO trip_memberships(id,case_id,tenant_id,source,legacy_anchor_id)
 SELECT membership_id,case_id,tenant_id,'legacy_qr',anchor_id FROM legacy_qr_memberships;
ALTER TABLE verification_handles DISABLE TRIGGER verification_handles_immutable;
UPDATE verification_handles h SET membership_id=m.membership_id
 FROM legacy_qr_memberships m WHERE m.handle_id=h.id;
ALTER TABLE verification_handles ENABLE TRIGGER verification_handles_immutable;
ALTER TABLE verification_handles ALTER COLUMN membership_id SET NOT NULL;
ALTER TABLE verification_handles DROP CONSTRAINT verification_handles_case_id_traveller_index_key;
ALTER TABLE verification_handles ADD CONSTRAINT verification_membership_case_fk
 FOREIGN KEY(membership_id,case_id,tenant_id) REFERENCES trip_memberships(id,case_id,tenant_id);
ALTER TABLE verification_handles ADD UNIQUE(case_id,membership_id);
