-- Phase 1 pilot readiness (ADR-032): privacy-safe funnel events for the 50-traveller pilot.
-- One row is one allow-listed event from one signed-in actor in one tenant. The actor is
-- stored only as an HMAC pseudonym computed by the API with a key derived from
-- DATA_ENCRYPTION_KEY (server/pilot.ts); the raw user id never reaches this table. The
-- tenant id is kept so the operator can filter the pilot cohort. Properties are a closed
-- set of enums, booleans and small integers: no free text, names, document numbers,
-- phone numbers or coordinates. shared/pilot.ts holds the same lists for the API.
CREATE TABLE pilot_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 actor_hash text NOT NULL CHECK(actor_hash ~ '^[0-9a-f]{64}$'),
 event text NOT NULL CHECK(event IN (
  'app_opened','trip_started','quote_viewed','payment_started','payment_succeeded_demo',
  'wallet_opened','wallet_opened_offline','sos_opened','hospital_list_opened','help_opened')),
 props jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(
  jsonb_typeof(props)='object'
  AND props - ARRAY['lang','online','standalone','viewport','tab','travellers','elapsed_s']
   = '{}'::jsonb
  AND (NOT props ? 'lang' OR props->>'lang' IN ('en','lo'))
  AND (NOT props ? 'online' OR jsonb_typeof(props->'online')='boolean')
  AND (NOT props ? 'standalone' OR jsonb_typeof(props->'standalone')='boolean')
  AND (NOT props ? 'viewport' OR props->>'viewport' IN ('phone','tablet','desktop'))
  AND (NOT props ? 'tab' OR props->>'tab' IN ('home','trips','sos','claims','me'))
  AND (NOT props ? 'travellers' OR (jsonb_typeof(props->'travellers')='number'
   AND props->>'travellers' ~ '^[0-9]{1,2}$' AND (props->>'travellers')::int BETWEEN 1 AND 50))
  AND (NOT props ? 'elapsed_s' OR (jsonb_typeof(props->'elapsed_s')='number'
   AND props->>'elapsed_s' ~ '^[0-9]{1,5}$' AND (props->>'elapsed_s')::int <= 86400))),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pilot_events_cohort ON pilot_events(tenant_id,event,created_at);
CREATE INDEX pilot_events_age ON pilot_events(created_at);

-- The runtime role may only append, in the actor's selected tenant and only where the actor
-- holds an active membership (memberships RLS shows the actor only their own rows). It has
-- no SELECT, UPDATE or DELETE: nobody reads funnel data through the app. Analysis is an
-- operator query with the migration identity (docs/ENGINEERING.md, "Phase 1 pilot").
ALTER TABLE pilot_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY pilot_events_append ON pilot_events FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND EXISTS(SELECT 1 FROM memberships m
  WHERE m.tenant_id=pilot_events.tenant_id AND m.active
   AND m.user_id::text=current_setting('app.user_id',true)));
GRANT INSERT ON pilot_events TO etravel_runtime;

-- Retention: 90 days by default, PENDING the owner's ADR-008 decision. The operator runs
-- `SELECT pilot_events_purge();` (or with another interval) as the migration identity; the
-- runtime role cannot call it. Returns the number of rows removed.
CREATE FUNCTION pilot_events_purge(keep interval DEFAULT interval '90 days') RETURNS bigint
 LANGUAGE plpgsql AS $$
DECLARE removed bigint;
BEGIN
 IF keep IS NULL OR keep < interval '1 day' THEN
  RAISE EXCEPTION 'Keep at least one day of pilot events';
 END IF;
 DELETE FROM pilot_events WHERE created_at < now() - keep;
 GET DIAGNOSTICS removed = ROW_COUNT;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION pilot_events_purge(interval) FROM PUBLIC;

-- Ships dark (ADR-021). Turned on per pilot tenant with `npm run pilot`.
INSERT INTO feature_flags(key,description) VALUES
 ('pilot.analytics','Privacy-safe pilot funnel events from the traveller app (ADR-032, Phase 1).');
