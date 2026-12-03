-- Phase 0: upload storage boundary (ADR-023). One row describes one private file held in
-- object storage under a random key. The bytes never live in PostgreSQL. Uploaded files
-- may later carry identity, licence, medical or payment evidence, so they are treated as
-- sensitive from the start: tenant-scoped, visible only to the uploader and to actors who
-- can see the linked case, and downloadable only after a scanner marks them CLEAN.
-- An upload is evidence only. It never verifies a licence, approves, pays or binds.
--
-- The client's file name is deliberately not stored: names like "passport-<name>.pdf"
-- carry personal data, and downloads use a generic name instead.
CREATE TABLE uploads (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 case_id uuid,
 uploaded_by uuid NOT NULL REFERENCES users(id),
 purpose text NOT NULL CHECK(purpose IN ('licence','supporting_document')),
 media_type text NOT NULL CHECK(media_type IN ('application/pdf','image/jpeg','image/png')),
 -- 10 MiB, as uploadMaxBytes in shared/contracts.ts.
 byte_size integer NOT NULL CHECK(byte_size > 0 AND byte_size <= 10485760),
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 -- 32 random bytes in hex, chosen by the server. Never derived from a name or person.
 storage_key text NOT NULL UNIQUE CHECK(storage_key ~ '^[0-9a-f]{64}$'),
 scan_status text NOT NULL DEFAULT 'PENDING' CHECK(scan_status IN ('PENDING','CLEAN','REJECTED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id)
);
CREATE INDEX uploads_uploader ON uploads(tenant_id,uploaded_by,created_at DESC);
CREATE INDEX uploads_case ON uploads(case_id,created_at DESC) WHERE case_id IS NOT NULL;

-- Everything but the scan result and the soft-delete time is fixed at insert. The scan
-- result moves once from PENDING; deletion happens once and the database stamps the time.
-- Rows are never physically deleted until ADR-008 sets retention.
CREATE FUNCTION upload_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.case_id,NEW.uploaded_by,NEW.purpose,NEW.media_type,
     NEW.byte_size,NEW.sha256,NEW.storage_key,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.case_id,OLD.uploaded_by,OLD.purpose,OLD.media_type,
     OLD.byte_size,OLD.sha256,OLD.storage_key,OLD.created_at) THEN
  RAISE EXCEPTION 'Upload records are immutable';
 END IF;
 IF NEW.scan_status IS DISTINCT FROM OLD.scan_status AND OLD.scan_status <> 'PENDING' THEN
  RAISE EXCEPTION 'Upload scan status only moves once from PENDING';
 END IF;
 IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL THEN
   RAISE EXCEPTION 'Upload deletion cannot be undone or repeated';
  END IF;
  NEW.deleted_at := now();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER uploads_guard BEFORE UPDATE ON uploads
 FOR EACH ROW EXECUTE FUNCTION upload_guard();
CREATE TRIGGER uploads_no_delete BEFORE DELETE ON uploads
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Always inside the selected tenant. The uploader sees their own rows; anyone who can see
-- the linked case under the case policy (migration 002) sees rows linked to it. Reviewer
-- grants do not extend to uploads yet; purpose-scoped reviewer access is a later decision.
-- Soft-deleted rows stay visible to RLS (an UPDATE must still see its new row); the API
-- treats them as not found.
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
CREATE POLICY uploads_read ON uploads FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND (uploaded_by::text=current_setting('app.user_id',true)
  OR (case_id IS NOT NULL AND EXISTS(SELECT 1 FROM cases c WHERE c.id=uploads.case_id))));
CREATE POLICY uploads_insert ON uploads FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND uploaded_by::text=current_setting('app.user_id',true)
 AND (case_id IS NULL OR EXISTS(SELECT 1 FROM cases c WHERE c.id=uploads.case_id)));
-- Only the uploader soft-deletes, in the selected tenant.
CREATE POLICY uploads_delete_own ON uploads FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND uploaded_by::text=current_setting('app.user_id',true))
 WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND uploaded_by::text=current_setting('app.user_id',true));

-- The runtime role cannot choose the scan result, the creation time or a deletion at
-- insert, cannot change anything but deleted_at, and cannot DELETE. The scan result is
-- written by an operations/scanner identity (none exists yet: ADR-023 PENDING).
GRANT SELECT ON uploads TO etravel_runtime;
GRANT INSERT(id,tenant_id,case_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key)
 ON uploads TO etravel_runtime;
GRANT UPDATE(deleted_at) ON uploads TO etravel_runtime;

-- Rollout switch (ADR-021), seeded off. The upload API answers 404 while it is off for the
-- actor; authorization still comes from the session, RLS and the checks above.
INSERT INTO feature_flags(key,description) VALUES
 ('platform.uploads','Private file upload and download API (ADR-023). Local storage adapter only.');
