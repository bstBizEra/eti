ALTER TABLE review_grants ADD COLUMN reviewer_tenant_id uuid;
UPDATE review_grants g SET reviewer_tenant_id=(
 SELECT min(m.tenant_id::text)::uuid FROM memberships m
 WHERE m.user_id=g.reviewer_id AND m.role=g.stage AND m.active
 HAVING count(*)=1
);
-- Ambiguous historical assignments require explicit reassignment.
UPDATE review_grants SET active=false WHERE reviewer_tenant_id IS NULL;
ALTER TABLE review_grants ADD FOREIGN KEY(reviewer_id,reviewer_tenant_id) REFERENCES memberships(user_id,tenant_id);
ALTER TABLE review_grants ADD CHECK(NOT active OR reviewer_tenant_id IS NOT NULL);
DROP POLICY grants_access ON review_grants;
CREATE POLICY grants_access ON review_grants USING(
 (tenant_id::text=current_setting('app.tenant_id',true) AND EXISTS(
  SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
  AND m.tenant_id=review_grants.tenant_id AND m.active AND m.role IN ('preparer','submitter')
 )) OR (
  reviewer_id::text=current_setting('app.user_id',true) AND active
  AND reviewer_tenant_id::text=current_setting('app.tenant_id',true) AND EXISTS(
   SELECT 1 FROM memberships m WHERE m.user_id=review_grants.reviewer_id
   AND m.tenant_id=review_grants.reviewer_tenant_id AND m.active AND m.role=review_grants.stage
  )
 )
) WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true) AND EXISTS(
 SELECT 1 FROM memberships m WHERE m.user_id::text=current_setting('app.user_id',true)
 AND m.tenant_id=review_grants.tenant_id AND m.active AND m.role IN ('preparer','submitter')
));
