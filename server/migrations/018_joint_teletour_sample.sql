CREATE SEQUENCE sample_teletour_number_seq;
GRANT USAGE ON SEQUENCE sample_teletour_number_seq TO etravel_runtime;

CREATE TABLE teletour_endorsements (
  id uuid PRIMARY KEY,
  snapshot_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES users(id),
  stage text NOT NULL CHECK (stage IN ('tourism','security')),
  snapshot_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(snapshot_id, tenant_id) REFERENCES snapshots(id, tenant_id),
  UNIQUE(snapshot_id, stage)
);
CREATE TRIGGER teletour_endorsement_immutable BEFORE UPDATE OR DELETE ON teletour_endorsements
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE teletour_endorsements ENABLE ROW LEVEL SECURITY;
CREATE POLICY teletour_endorsement_access ON teletour_endorsements USING (
  EXISTS (SELECT 1 FROM snapshots s WHERE s.id=teletour_endorsements.snapshot_id)
) WITH CHECK (
  reviewer_id::text=current_setting('app.user_id',true) AND
  EXISTS (SELECT 1 FROM review_grants g WHERE g.snapshot_id=teletour_endorsements.snapshot_id
    AND g.reviewer_id=teletour_endorsements.reviewer_id AND g.stage=teletour_endorsements.stage AND g.active)
);
GRANT SELECT, INSERT ON teletour_endorsements TO etravel_runtime;

CREATE TABLE sample_teletour_documents (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  number text NOT NULL UNIQUE,
  fee_code text NOT NULL DEFAULT 'DEMO_FREE' CHECK (fee_code='DEMO_FREE'),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor=0),
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic),
  no_permit boolean NOT NULL DEFAULT true CHECK (no_permit),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(case_id, tenant_id) REFERENCES cases(id, tenant_id),
  FOREIGN KEY(snapshot_id, tenant_id) REFERENCES snapshots(id, tenant_id),
  UNIQUE(snapshot_id)
);
CREATE TRIGGER sample_teletour_immutable BEFORE UPDATE OR DELETE ON sample_teletour_documents
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE sample_teletour_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY sample_teletour_owner ON sample_teletour_documents USING (
  EXISTS (SELECT 1 FROM cases c WHERE c.id=sample_teletour_documents.case_id)
) WITH CHECK (
  EXISTS (SELECT 1 FROM cases c WHERE c.id=sample_teletour_documents.case_id)
);
GRANT SELECT, INSERT ON sample_teletour_documents TO etravel_runtime;
