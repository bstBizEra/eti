-- Admin Settings, step 1 (ADR-060). Ships dark behind `admin.settings`.
-- Every business value that changes without a code release lives in a versioned Settings
-- section: contacts and hotlines now; sign-in providers, insurer partners and products/rates
-- in later steps (migrations 050-052 add their own tables or columns, never a second
-- settings table). Bodies are validated by the zod contracts in shared/settings.ts.
--
-- Lifecycle (same as rule_set_versions, ADR-039): draft -> submitted -> approved -> retired,
-- or submitted -> rejected. Only the author edits and submits a draft. Sensitive sections
-- need a second operations admin or finance member to decide (four-eyes); a low-risk
-- section (contacts) may be published by its author, still with a full audit record.
-- Approving retires the section's previous approved version in the same transaction, so a
-- tenant holds at most one approved (active) version per section.
CREATE TABLE setting_versions (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 section text NOT NULL
  CHECK(section IN ('contacts','signin_providers','insurer_partners','products')),
 version integer NOT NULL CHECK(version BETWEEN 1 AND 100000),
 status text NOT NULL DEFAULT 'draft'
  CHECK(status IN ('draft','submitted','approved','rejected','retired')),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text) <= 60000),
 note text CHECK(note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
 revision integer NOT NULL DEFAULT 1 CHECK(revision >= 1),
 created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 submitted_by uuid REFERENCES users(id),
 submitted_at timestamptz,
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 decision_reason text CHECK(decision_reason IS NULL
  OR length(btrim(decision_reason)) BETWEEN 10 AND 500),
 retired_at timestamptz,
 UNIQUE(tenant_id,section,version),
 CHECK((status='draft') = (submitted_by IS NULL)),
 CHECK((status IN ('draft','submitted')) = (decided_by IS NULL)),
 CHECK((status='retired') = (retired_at IS NOT NULL)),
 CHECK(status<>'rejected' OR decision_reason IS NOT NULL),
 -- Four-eyes for every section except the author-published ones.
 CHECK(decided_by IS NULL OR section IN ('contacts')
  OR (decided_by<>created_by AND decided_by<>submitted_by))
);
CREATE UNIQUE INDEX setting_versions_one_active ON setting_versions(tenant_id,section)
 WHERE status='approved';
CREATE INDEX setting_versions_history ON setting_versions(tenant_id,section,version DESC);

-- Sections a single author may publish (submit and approve) without a second person.
CREATE FUNCTION setting_section_self_publish(p_section text) RETURNS boolean
 LANGUAGE sql IMMUTABLE AS $$ SELECT p_section IN ('contacts') $$;

-- Transitions and who may make them, checked from the request settings so a missed API
-- check still cannot edit an approved version or let an author approve a sensitive one.
-- Authors are operations admins only; approvers are operations admins or finance.
CREATE FUNCTION setting_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
 role text := public.actor_operations_role();
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.section,NEW.version,NEW.created_by,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.section,OLD.version,OLD.created_by,OLD.created_at) THEN
  RAISE EXCEPTION 'Setting version identity is immutable';
 END IF;
 IF OLD.status='draft' AND NEW.status='draft' THEN
  IF actor IS DISTINCT FROM OLD.created_by OR role IS DISTINCT FROM 'admin' THEN
   RAISE EXCEPTION 'Only the author edits a draft setting version';
  END IF;
  NEW.revision := OLD.revision + 1;
  NEW.updated_at := now();
  RETURN NEW;
 END IF;
 IF (NEW.body,NEW.note) IS DISTINCT FROM (OLD.body,OLD.note) THEN
  RAISE EXCEPTION 'Only a draft setting version can change';
 END IF;
 IF OLD.status='draft' AND NEW.status='submitted' THEN
  IF actor IS DISTINCT FROM OLD.created_by OR NEW.submitted_by IS DISTINCT FROM actor
     OR role IS DISTINCT FROM 'admin' THEN
   RAISE EXCEPTION 'Only the author submits a draft setting version';
  END IF;
  NEW.submitted_at := now();
 ELSIF OLD.status='submitted' AND NEW.status IN ('approved','rejected') THEN
  IF NEW.decided_by IS DISTINCT FROM actor OR role NOT IN ('admin','finance') THEN
   RAISE EXCEPTION 'An operations admin or finance member decides a setting version';
  END IF;
  IF NOT public.setting_section_self_publish(OLD.section)
     AND (actor=OLD.created_by OR actor=OLD.submitted_by) THEN
   RAISE EXCEPTION 'A second admin or finance member decides this setting version';
  END IF;
  NEW.decided_at := now();
 ELSIF OLD.status='approved' AND NEW.status='retired' THEN
  IF role NOT IN ('admin','finance') THEN
   RAISE EXCEPTION 'Only an approver retires a setting version';
  END IF;
  NEW.retired_at := now();
 ELSE
  RAISE EXCEPTION 'Setting version status % cannot become %', OLD.status, NEW.status;
 END IF;
 IF (NEW.submitted_by IS DISTINCT FROM OLD.submitted_by AND OLD.status<>'draft')
    OR (NEW.decided_by IS DISTINCT FROM OLD.decided_by AND OLD.status<>'submitted')
    OR (NEW.decision_reason IS DISTINCT FROM OLD.decision_reason AND OLD.status<>'submitted') THEN
  RAISE EXCEPTION 'Setting version decisions are immutable';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER setting_versions_guard BEFORE UPDATE ON setting_versions
 FOR EACH ROW EXECUTE FUNCTION setting_version_guard();
CREATE TRIGGER setting_versions_no_delete BEFORE DELETE ON setting_versions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Operations admin, staff and finance of the selected operations tenant read its versions;
-- admins write drafts as themselves; the trigger decides every later change.
ALTER TABLE setting_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY setting_versions_read ON setting_versions FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role() IS NOT NULL);
CREATE POLICY setting_versions_insert ON setting_versions FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND created_by::text=current_setting('app.user_id',true)
 AND actor_operations_role()='admin' AND status='draft');
CREATE POLICY setting_versions_update ON setting_versions FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role() IS NOT NULL)
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON setting_versions TO etravel_runtime;
GRANT INSERT(id,tenant_id,section,version,body,note,created_by) ON setting_versions
 TO etravel_runtime;
GRANT UPDATE(body,note,status,submitted_by,decided_by,decision_reason) ON setting_versions
 TO etravel_runtime;

-- Public sections: the approved body of the publishing operations tenant (rules_publisher,
-- migration 033), readable without a session. Only sections listed here are ever served
-- this way; their contracts hold public contact data only, never secrets or personal data.
CREATE FUNCTION settings_public(p_section text)
 RETURNS TABLE(id uuid, version integer, body jsonb, approved_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT v.id,v.version,v.body,v.decided_at FROM public.setting_versions v
 JOIN public.rules_publisher p ON p.tenant_id=v.tenant_id
 WHERE v.status='approved' AND v.section=p_section AND p_section IN ('contacts') $$;
REVOKE ALL ON FUNCTION settings_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION settings_public(text) TO etravel_runtime;

-- Console audit: setting transitions join the admin_audit_events trail. Every redefinition
-- of this CHECK lists all console audit prefixes (033 rules, 037 sos, 039 support, 049
-- settings), so the result is the same whichever migration a database applies last.
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check
 CHECK(action ~ '^(member|role|pii|rules|sos|support|settings)\.[a-z_]{2,40}$');
ALTER TABLE admin_audit_events ADD COLUMN setting_version_id uuid
 REFERENCES setting_versions(id);
GRANT INSERT(setting_version_id) ON admin_audit_events TO etravel_runtime;

-- Ships dark (ADR-021).
INSERT INTO feature_flags(key,description) VALUES
 ('admin.settings','Admin Settings: versioned, audited business settings (contacts, sign-in providers, insurers, products) (ADR-060).');
