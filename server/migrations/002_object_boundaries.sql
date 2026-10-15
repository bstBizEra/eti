DROP POLICY cases_tenant ON cases;
CREATE POLICY cases_tenant ON cases USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND
 (owner_id::text=current_setting('app.user_id',true) OR EXISTS(SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=cases.tenant_id AND m.active AND m.role IN ('preparer','submitter')))
) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true) AND
 (owner_id::text=current_setting('app.user_id',true) OR EXISTS(SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=cases.tenant_id AND m.active AND m.role IN ('preparer','submitter'))));
DROP POLICY snapshot_access ON snapshots;
CREATE POLICY snapshot_access ON snapshots USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=snapshots.case_id) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=snapshots.id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)) WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=snapshots.case_id));
DROP POLICY quotes_tenant ON quotes;
CREATE POLICY quotes_tenant ON quotes USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=quotes.case_id)) WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=quotes.case_id));
DROP POLICY payments_tenant ON payments;
CREATE POLICY payments_tenant ON payments USING(EXISTS(SELECT 1 FROM quotes q WHERE q.id=payments.quote_id)) WITH CHECK(EXISTS(SELECT 1 FROM quotes q WHERE q.id=payments.quote_id));
DROP POLICY binds_tenant ON bind_attempts;
CREATE POLICY binds_tenant ON bind_attempts USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=bind_attempts.case_id)) WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=bind_attempts.case_id));
ALTER TABLE payments ADD COLUMN snapshot_id uuid;
UPDATE payments p SET snapshot_id=q.snapshot_id FROM quotes q WHERE q.id=p.quote_id;
ALTER TABLE payments ALTER COLUMN snapshot_id SET NOT NULL;
ALTER TABLE payments ADD FOREIGN KEY(snapshot_id,tenant_id) REFERENCES snapshots(id,tenant_id);
ALTER TABLE payments ADD UNIQUE(snapshot_id);
ALTER TABLE payments ADD CHECK(synthetic);
ALTER TABLE quotes ADD CHECK(synthetic);
DROP POLICY decision_access ON decisions;
CREATE POLICY decision_access ON decisions USING(EXISTS(SELECT 1 FROM snapshots s WHERE s.id=decisions.snapshot_id)) WITH CHECK(reviewer_id::text=current_setting('app.user_id',true) AND EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=decisions.snapshot_id AND g.reviewer_id=decisions.reviewer_id AND g.stage=decisions.stage AND g.active));
DROP POLICY audit_access ON audit_events;
CREATE POLICY audit_access ON audit_events USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=audit_events.case_id) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=audit_events.snapshot_id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)) WITH CHECK(actor_id::text=current_setting('app.user_id',true) AND (EXISTS(SELECT 1 FROM cases c WHERE c.id=audit_events.case_id) OR EXISTS(SELECT 1 FROM review_grants g WHERE g.snapshot_id=audit_events.snapshot_id AND g.reviewer_id::text=current_setting('app.user_id',true) AND g.active)));
DROP POLICY outbox_tenant ON outbox_events;
CREATE POLICY outbox_tenant ON outbox_events USING(EXISTS(SELECT 1 FROM cases c WHERE c.id=outbox_events.case_id)) WITH CHECK(EXISTS(SELECT 1 FROM cases c WHERE c.id=outbox_events.case_id));
