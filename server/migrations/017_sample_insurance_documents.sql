CREATE SEQUENCE sample_insurance_number_seq;
GRANT USAGE ON SEQUENCE sample_insurance_number_seq TO etravel_runtime;

CREATE TABLE sample_insurance_documents (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  quote_id uuid NOT NULL REFERENCES quotes(id),
  bind_id uuid NOT NULL REFERENCES bind_attempts(id),
  number text NOT NULL UNIQUE,
  token_hash text NOT NULL UNIQUE,
  token_cipher text NOT NULL,
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic),
  no_coverage boolean NOT NULL DEFAULT true CHECK (no_coverage),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(case_id, tenant_id) REFERENCES cases(id, tenant_id),
  FOREIGN KEY(snapshot_id, tenant_id) REFERENCES snapshots(id, tenant_id),
  UNIQUE(case_id)
);
CREATE TRIGGER sample_insurance_immutable BEFORE UPDATE OR DELETE ON sample_insurance_documents
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE sample_insurance_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY sample_insurance_owner ON sample_insurance_documents USING (
  EXISTS (SELECT 1 FROM cases c WHERE c.id = sample_insurance_documents.case_id)
) WITH CHECK (
  EXISTS (SELECT 1 FROM cases c WHERE c.id = sample_insurance_documents.case_id)
);
GRANT SELECT, INSERT ON sample_insurance_documents TO etravel_runtime;
