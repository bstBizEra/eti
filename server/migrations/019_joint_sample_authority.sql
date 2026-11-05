ALTER TABLE organisations ADD COLUMN registration_owner_id uuid REFERENCES users(id);

DROP POLICY membership_actor ON memberships;
CREATE POLICY membership_actor_read ON memberships FOR SELECT USING (
  user_id::text = current_setting('app.user_id', true)
);
CREATE POLICY membership_local_registration ON memberships FOR INSERT WITH CHECK (
  user_id::text = current_setting('app.user_id', true)
  AND tenant_id::text = current_setting('app.tenant_id', true)
  AND EXISTS (
    SELECT 1 FROM organisations o WHERE o.id = memberships.tenant_id
    AND o.registration_owner_id = memberships.user_id
    AND ((o.kind = 'individual' AND memberships.role = 'customer')
      OR (o.kind = 'agency' AND memberships.role = 'submitter'))
  )
);

CREATE TABLE teletour_demo_fees (
  snapshot_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  code text NOT NULL CHECK (code = 'DEMO_FREE'),
  amount_minor bigint NOT NULL CHECK (amount_minor = 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (snapshot_id, tenant_id) REFERENCES snapshots(id, tenant_id)
);
INSERT INTO teletour_demo_fees(snapshot_id,tenant_id,code,amount_minor)
SELECT id,tenant_id,'DEMO_FREE',0 FROM snapshots WHERE purpose = 'teletour';
CREATE TRIGGER teletour_demo_fee_immutable BEFORE UPDATE OR DELETE ON teletour_demo_fees
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE teletour_demo_fees ENABLE ROW LEVEL SECURITY;
CREATE POLICY teletour_demo_fee_access ON teletour_demo_fees USING (
  EXISTS (SELECT 1 FROM snapshots s WHERE s.id = teletour_demo_fees.snapshot_id)
) WITH CHECK (
  tenant_id::text = current_setting('app.tenant_id', true)
  AND EXISTS (SELECT 1 FROM snapshots s WHERE s.id = teletour_demo_fees.snapshot_id)
);
GRANT SELECT, INSERT ON teletour_demo_fees TO etravel_runtime;

CREATE POLICY sample_teletour_officer_insert ON sample_teletour_documents FOR INSERT WITH CHECK (
  fee_code = 'DEMO_FREE' AND fee_minor = 0
  AND EXISTS (
    SELECT 1 FROM review_grants g WHERE g.snapshot_id = sample_teletour_documents.snapshot_id
    AND g.reviewer_id::text = current_setting('app.user_id', true)
    AND g.reviewer_tenant_id::text = current_setting('app.tenant_id', true)
    AND g.active
  )
);
