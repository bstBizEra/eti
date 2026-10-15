ALTER TABLE snapshots ADD COLUMN purpose text NOT NULL DEFAULT 'insurance'
 CHECK(purpose IN ('insurance','teletour'));
ALTER TABLE snapshots DROP CONSTRAINT snapshots_case_id_version_key;
ALTER TABLE snapshots ADD UNIQUE(case_id,purpose,version);

ALTER TABLE quotes ADD COLUMN insurer_id text NOT NULL DEFAULT 'legacy_demo'
 CHECK(insurer_id IN ('legacy_demo','demo-a','demo-b','demo-c','demo-d','demo-e'));

CREATE TABLE verification_handles (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 traveller_index integer NOT NULL CHECK(traveller_index>=0),
 insured_hash text NOT NULL,
 token_hash text NOT NULL UNIQUE,
 token_cipher text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(case_id,traveller_index)
);
CREATE TRIGGER verification_handles_immutable BEFORE UPDATE OR DELETE ON verification_handles
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE verification_handles ENABLE ROW LEVEL SECURITY;
CREATE POLICY verification_case_scope ON verification_handles
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=verification_handles.case_id))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=verification_handles.case_id));
GRANT SELECT,INSERT ON verification_handles TO etravel_runtime;
