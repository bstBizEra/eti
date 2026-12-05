-- Phase 2 step 5: border officer phone app (ADR-037). Synthetic data only.
--
-- 1. border_arrivals: the expected-crossing list a border officer downloads each morning
--    for the checkpoint(s) they hold (jurisdiction scope 'checkpoint', migration 014). One
--    row is one traveller-trip expected to cross one checkpoint in one direction on one day.
--    It is a minimal projection, not the case record: a masked name (first letter + fixed
--    '***' per word), an opaque QR reference and the SHA-256 of the traveller's QR token,
--    an optional opaque group label, and the insurance and TeleTour statuses as two separate
--    columns (Separate Status Rule). No document number, birth date, nationality, full
--    name, case reference or destination is stored here.
--    Rows are written by the migration/operations identity only (today: the synthetic dev
--    seed and tests). The feed from live case records and any MoPS checkpoint data is
--    PENDING (ADR-037); the runtime role has SELECT only.
CREATE TABLE border_arrivals (
 id uuid PRIMARY KEY,
 -- The border authority tenant whose officers receive this row.
 authority_tenant_id uuid NOT NULL REFERENCES organisations(id),
 checkpoint_code text NOT NULL CHECK(checkpoint_code ~ '^[A-Za-z0-9-]{1,32}$'),
 direction text NOT NULL CHECK(direction IN ('entry','exit')),
 expected_date date NOT NULL,
 -- Opaque id of one traveller-trip; the same key may appear at several checkpoints.
 traveller_key uuid NOT NULL,
 group_key uuid,
 group_label text CHECK(group_label ~ '^G-[A-Z0-9]{3,8}$'),
 group_size integer CHECK(group_size BETWEEN 2 AND 500),
 masked_name text NOT NULL CHECK(masked_name ~ '^[^\s*]\*\*\*( [^\s*]\*\*\*){0,5}$'),
 qr_ref text NOT NULL CHECK(qr_ref ~ '^[A-Z0-9]{8}$'),
 qr_hash text NOT NULL CHECK(qr_hash ~ '^[0-9a-f]{64}$'),
 coverage_status text NOT NULL CHECK(coverage_status IN (
  'NOT_STARTED','PAYMENT_PENDING','PAYMENT_FAILED','ISSUANCE_PENDING','ISSUANCE_BLOCKED_PERMIT',
  'DEMO_CONFIRMED','DEMO_DECLINED','BIND_UNKNOWN','CANNOT_CONFIRM')),
 permit_status text NOT NULL CHECK(permit_status IN (
  'NOT_APPLICABLE','NOT_SUBMITTED','TOURISM_REVIEW','SECURITY_REVIEW','DEMO_APPROVED',
  'RETURNED','REJECTED','CANNOT_CONFIRM')),
 -- Bumped by the database on every change, so a device can tell its copy is stale.
 version integer NOT NULL DEFAULT 1,
 -- The trip was withdrawn or replaced upstream: the row stays visible as "Cannot confirm".
 revoked boolean NOT NULL DEFAULT false,
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((group_key IS NULL) = (group_label IS NULL) AND (group_key IS NULL) = (group_size IS NULL)),
 UNIQUE(authority_tenant_id,checkpoint_code,direction,traveller_key)
);
CREATE INDEX border_arrivals_day ON border_arrivals(authority_tenant_id,checkpoint_code,expected_date);
CREATE INDEX border_arrivals_traveller ON border_arrivals(authority_tenant_id,traveller_key);

CREATE FUNCTION border_arrival_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.version := OLD.version + 1;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER border_arrivals_version BEFORE UPDATE ON border_arrivals
 FOR EACH ROW EXECUTE FUNCTION border_arrival_version();

-- An officer reads only rows for their own authority tenant and a checkpoint they hold.
-- actor_jurisdiction_codes (migration 014) needs an active membership in the selected
-- tenant, and only the border role can hold a checkpoint scope.
ALTER TABLE border_arrivals ENABLE ROW LEVEL SECURITY;
CREATE POLICY border_arrivals_checkpoint ON border_arrivals FOR SELECT USING(
 authority_tenant_id::text=current_setting('app.tenant_id',true)
 AND checkpoint_code IN (SELECT actor_jurisdiction_codes('checkpoint')));
GRANT SELECT ON border_arrivals TO etravel_runtime;

-- 2. border_events: what an officer recorded at a checkpoint: an entry or exit they
--    confirmed, or an issue they flagged (closed reason list plus a short note). Append
--    only. A confirmation never changes insurance, payment, permit or bind state.
--    The device's idempotency key makes a repeated sync one event; the partial unique
--    index makes one entry and one exit per traveller-trip per authority, so a second
--    checkpoint's confirmation is a conflict the server answers, not a second event.
CREATE TABLE border_events (
 id uuid PRIMARY KEY,
 authority_tenant_id uuid NOT NULL REFERENCES organisations(id),
 officer_id uuid NOT NULL,
 arrival_id uuid NOT NULL REFERENCES border_arrivals(id),
 traveller_key uuid NOT NULL,
 checkpoint_code text NOT NULL CHECK(checkpoint_code ~ '^[A-Za-z0-9-]{1,32}$'),
 kind text NOT NULL CHECK(kind IN ('entry','exit','flag')),
 reason text CHECK(reason IN (
  'qr_unreadable','not_on_list','headcount_mismatch','document_mismatch',
  'status_concern','other')),
 -- Free text is short and must not carry identity details (the UI says so); the API
 -- also rejects document-number-like and long digit runs.
 note text CHECK(length(note) BETWEEN 1 AND 280),
 -- The row version the officer saw when acting (from the downloaded list).
 arrival_version integer NOT NULL CHECK(arrival_version >= 1),
 idempotency_key uuid NOT NULL,
 -- The device clock when the officer acted; received_at is the server's.
 recorded_at timestamptz NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 FOREIGN KEY(officer_id,authority_tenant_id) REFERENCES memberships(user_id,tenant_id),
 CHECK((kind='flag') = (reason IS NOT NULL)),
 CHECK(kind='flag' OR note IS NULL),
 UNIQUE(authority_tenant_id,idempotency_key)
);
CREATE UNIQUE INDEX border_events_once ON border_events(authority_tenant_id,traveller_key,kind)
 WHERE kind IN ('entry','exit');
CREATE INDEX border_events_arrival ON border_events(arrival_id);
CREATE TRIGGER border_events_immutable BEFORE UPDATE OR DELETE ON border_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Read: same authority tenant, and only events for a traveller-trip the officer can see
-- in their own checkpoint list (border_arrivals RLS applies inside this subquery). So a
-- checkpoint learns that another checkpoint already confirmed the traveller, and nothing
-- about trips it does not expect.
-- Insert: the officer themselves, in the selected tenant, at a checkpoint they hold, for a
-- row of their own list whose traveller key matches.
ALTER TABLE border_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY border_events_read ON border_events FOR SELECT USING(
 authority_tenant_id::text=current_setting('app.tenant_id',true)
 AND EXISTS(SELECT 1 FROM border_arrivals a WHERE a.traveller_key=border_events.traveller_key
  AND a.authority_tenant_id=border_events.authority_tenant_id));
CREATE POLICY border_events_insert ON border_events FOR INSERT WITH CHECK(
 authority_tenant_id::text=current_setting('app.tenant_id',true)
 AND officer_id::text=current_setting('app.user_id',true)
 AND checkpoint_code IN (SELECT actor_jurisdiction_codes('checkpoint'))
 AND EXISTS(SELECT 1 FROM border_arrivals a WHERE a.id=border_events.arrival_id
  AND a.traveller_key=border_events.traveller_key
  AND a.checkpoint_code=border_events.checkpoint_code));
GRANT SELECT ON border_events TO etravel_runtime;
GRANT INSERT(id,authority_tenant_id,officer_id,arrival_id,traveller_key,checkpoint_code,kind,
 reason,note,arrival_version,idempotency_key,recorded_at) ON border_events TO etravel_runtime;

-- The planned-portal flag from migration 015 now switches the border phone app on.
UPDATE feature_flags SET description=
 'Border officer phone app: expected arrivals, offline QR check, entry/exit and issues (ADR-037). Placeholder while off.',
 updated_at=now() WHERE key='portal.border';
