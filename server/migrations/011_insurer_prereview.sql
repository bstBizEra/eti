ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check
 CHECK(role IN ('customer','preparer','submitter','tourism','security','insurer'));

CREATE TABLE provisional_confirmations (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 snapshot_id uuid NOT NULL,
 payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
 status text NOT NULL CHECK(status='DEMO_PAYMENT_RECEIVED'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id)
);
CREATE TRIGGER provisional_confirmations_immutable BEFORE UPDATE OR DELETE ON provisional_confirmations
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE provisional_confirmations ENABLE ROW LEVEL SECURITY;
CREATE POLICY provisional_case_scope ON provisional_confirmations
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=provisional_confirmations.case_id))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=provisional_confirmations.case_id));
GRANT SELECT,INSERT ON provisional_confirmations TO etravel_runtime;

CREATE TABLE insurer_tasks (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 snapshot_id uuid NOT NULL,
 quote_id uuid NOT NULL,
 payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
 insurer_id text NOT NULL,
 case_reference text NOT NULL,
 product_name text NOT NULL,
 traveller_count integer NOT NULL CHECK(traveller_count>0),
 amount_minor bigint NOT NULL CHECK(amount_minor>0),
 currency text NOT NULL,
 status text NOT NULL CHECK(status='PRE_REVIEW_DEMO'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id),
 FOREIGN KEY(quote_id,tenant_id) REFERENCES quotes(id,tenant_id)
);
CREATE INDEX insurer_tasks_inbox ON insurer_tasks(insurer_tenant_id,created_at DESC);
CREATE TRIGGER insurer_tasks_immutable BEFORE UPDATE OR DELETE ON insurer_tasks
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE insurer_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY insurer_task_scope ON insurer_tasks
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=insurer_tasks.case_id) OR (
  insurer_tenant_id::text=current_setting('app.tenant_id',true) AND
  EXISTS(SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
   AND m.tenant_id=insurer_tasks.insurer_tenant_id AND m.active AND m.role='insurer')
 ))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=insurer_tasks.case_id));
GRANT SELECT,INSERT ON insurer_tasks TO etravel_runtime;

CREATE TABLE notification_records (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 task_id uuid NOT NULL UNIQUE REFERENCES insurer_tasks(id),
 channel text NOT NULL CHECK(channel='LOCAL_QUEUE'),
 status text NOT NULL CHECK(status='QUEUED_DEMO'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id)
);
CREATE TRIGGER notification_records_immutable BEFORE UPDATE OR DELETE ON notification_records
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
ALTER TABLE notification_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_case_scope ON notification_records
 USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=notification_records.case_id))
 WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=notification_records.case_id));
GRANT SELECT,INSERT ON notification_records TO etravel_runtime;
