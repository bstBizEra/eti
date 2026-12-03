-- Phase 0: in-app notification inbox (ADR-022). One row is one informational message for
-- one user in one tenant. Nothing here is delivered outside the app: email, SMS, push and
-- messaging channels need provider contracts first, and would read these rows through a
-- separate channel adapter and its own delivery records. A notification never approves,
-- pays for, binds or confirms anything; those stay with their own authorities.
--
-- The existing notification_records table (migration 011) is a different thing: the
-- immutable, case-scoped demo record that an insurer pre-review task was queued for the
-- insurer's channel. It is left unchanged.
CREATE TABLE notifications (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 case_id uuid,
 kind text NOT NULL CHECK(kind IN (
  'application.submitted','quote.offered','insurer.prereview.queued')),
 -- An i18n key, never free text. One template per kind for now.
 title_key text NOT NULL CHECK(title_key='notifications.'||kind),
 -- The event's resource (snapshot, quote or insurer task); with kind and recipient it
 -- makes delivery idempotent.
 source_id uuid NOT NULL,
 -- Display values only. Today just the system case reference (ET-…): never names,
 -- document numbers, dates of birth or other personal data.
 params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(
  jsonb_typeof(params)='object'
  AND params-'reference'='{}'::jsonb
  AND (NOT params ? 'reference' OR params->>'reference' ~ '^ET-[A-Z0-9-]{1,40}$')),
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 UNIQUE(user_id,kind,source_id)
);
CREATE INDEX notifications_inbox ON notifications(user_id,tenant_id,created_at DESC,id DESC);
CREATE INDEX notifications_unread ON notifications(user_id,tenant_id) WHERE read_at IS NULL;

-- Read state moves one way, and the database stamps the time.
CREATE FUNCTION notification_mark_read() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.read_at IS NOT NULL OR NEW.read_at IS NULL THEN
  RAISE EXCEPTION 'Notification read state only moves from unread to read';
 END IF;
 NEW.read_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER notifications_read_once BEFORE UPDATE ON notifications
 FOR EACH ROW EXECUTE FUNCTION notification_mark_read();

-- Memberships RLS shows the runtime role only the actor's own rows, so a policy cannot see
-- whether another user still belongs to the tenant. This helper answers exactly that, for
-- the actor's selected tenant only, and returns nothing else.
CREATE FUNCTION notification_recipient_active(recipient uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.memberships m
  WHERE m.user_id=recipient AND m.active
   AND m.tenant_id::text=current_setting('app.tenant_id',true)) $$;
REVOKE ALL ON FUNCTION notification_recipient_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_recipient_active(uuid) TO etravel_runtime;

-- An actor reads and marks only their own notifications in the selected tenant.
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY notifications_own_read ON notifications FOR SELECT USING(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
CREATE POLICY notifications_own_mark ON notifications FOR UPDATE USING(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true))
 WITH CHECK(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
-- Insert stays inside the actor's tenant, for an active member of it, and either for the
-- actor or for the owner of a case the actor can see there (case RLS, migration 002). So a
-- submitter can notify the preparer who owns a group case, but nobody can write into
-- another tenant's inbox or message an arbitrary member.
CREATE POLICY notifications_insert ON notifications FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND notification_recipient_active(user_id)
 AND (case_id IS NULL OR EXISTS(SELECT 1 FROM cases c WHERE c.id=notifications.case_id))
 AND (
  user_id::text=current_setting('app.user_id',true)
  OR EXISTS(SELECT 1 FROM cases c WHERE c.id=notifications.case_id
   AND c.tenant_id=notifications.tenant_id AND c.owner_id=notifications.user_id)));
-- No DELETE, and UPDATE of read_at only. Retention follows ADR-008 once decided.
GRANT SELECT,INSERT ON notifications TO etravel_runtime;
GRANT UPDATE(read_at) ON notifications TO etravel_runtime;

-- Ships dark (ADR-021). The API and inbox work whatever the flag says; the flag only
-- decides whether the header shows the bell.
INSERT INTO feature_flags(key,description) VALUES
 ('ui.notifications','In-app notification bell and inbox in the app header (ADR-022).');
