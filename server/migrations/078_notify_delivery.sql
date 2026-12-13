-- External notification delivery (ADR-096; owner approval 13 December 2026: "the outbox worker
-- and provider adapters, built against a stub and switched on when the SMS/email accounts
-- arrive in Wave 2").
--
-- The in-app notification (migration 016) stays the record. Each new notification is queued
-- here once per external channel its recipient can be reached on: the push channel when the
-- recipient has a registered device, and email or SMS when the recipient signed up with a
-- verified one-time-code destination (migration 019). A separate worker (server/notifyWorker.ts)
-- claims due rows, hands them to the channel adapter and settles them. No adapter is live in
-- this build: outside production the adapters are synthetic and send nothing; in production
-- the channels are off and the worker settles every row SKIPPED, so switching a channel on
-- later never sends a backlog.
--
-- Nothing here holds message text, an address or a phone number. The destination stays sealed
-- in otp_identities and push_devices and is opened only inside the worker.
--
-- Rollback: DROP TRIGGER notifications_delivery_enqueue ON notifications; DROP the six
-- functions, notification_deliveries and push_devices; the role can stay (it owns nothing).

-- 1. Registered push devices. The token is sealed with the data key (AAD push-device:<user>);
--    its HMAC keeps one row per device, so a phone that changes account moves to the new user.
CREATE TABLE push_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 platform text NOT NULL CHECK(platform IN ('ios','android')),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 token_sealed text NOT NULL CHECK(length(token_sealed) BETWEEN 40 AND 1200),
 created_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz
);
CREATE INDEX push_devices_user ON push_devices(user_id) WHERE revoked_at IS NULL;
-- The runtime role has no grant on the table: it registers and removes devices only through
-- the two functions below, for the signed-in user.
ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;

-- 2. One delivery per notification and channel. `outcome` is a short machine code (an error
--    class or skip reason), never provider text that could echo a destination.
CREATE TABLE notification_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 notification_id uuid NOT NULL REFERENCES notifications(id),
 channel text NOT NULL CHECK(channel IN ('email','sms','push')),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENT','FAILED','SKIPPED')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 10),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 outcome text CHECK(outcome ~ '^[a-z][a-z_]{0,39}$'),
 provider_ref text CHECK(length(provider_ref) BETWEEN 1 AND 200),
 synthetic boolean,
 created_at timestamptz NOT NULL DEFAULT now(),
 settled_at timestamptz,
 UNIQUE(notification_id,channel),
 CHECK((status='PENDING')=(settled_at IS NULL)),
 CHECK(status<>'SENT' OR (provider_ref IS NOT NULL AND synthetic IS NOT NULL))
);
CREATE INDEX notification_deliveries_due ON notification_deliveries(next_attempt_at)
 WHERE status='PENDING';
-- No runtime grant and no policy: only the definer functions below touch it.
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;

-- 3. Queue on insert. Runs as the table owner so whoever wrote the notification (the API or a
--    definer function such as notify_event) needs no access to the queue or the devices.
CREATE FUNCTION notification_delivery_enqueue() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.notification_deliveries(notification_id,channel)
  SELECT NEW.id,'push' WHERE EXISTS(SELECT 1 FROM public.push_devices p
   WHERE p.user_id=NEW.user_id AND p.revoked_at IS NULL)
  ON CONFLICT DO NOTHING;
 INSERT INTO public.notification_deliveries(notification_id,channel)
  SELECT NEW.id,o.channel FROM public.otp_identities o WHERE o.user_id=NEW.user_id
  ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION notification_delivery_enqueue() FROM PUBLIC;
CREATE TRIGGER notifications_delivery_enqueue AFTER INSERT ON notifications
 FOR EACH ROW EXECUTE FUNCTION notification_delivery_enqueue();

-- 4. Device registration for the signed-in user (app.user_id). At most ten active devices: the
--    oldest beyond that are revoked. Returns the device id.
CREATE FUNCTION push_device_register(p_token_hash text, p_token_sealed text, p_platform text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid := nullif(current_setting('app.user_id',true),'')::uuid; device uuid;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'push_device_register needs a signed-in user'; END IF;
 INSERT INTO public.push_devices(user_id,platform,token_hash,token_sealed)
  VALUES(actor,p_platform,p_token_hash,p_token_sealed)
  ON CONFLICT(token_hash) DO UPDATE SET user_id=EXCLUDED.user_id, platform=EXCLUDED.platform,
   token_sealed=EXCLUDED.token_sealed, last_seen_at=now(), revoked_at=NULL
  RETURNING id INTO device;
 UPDATE public.push_devices SET revoked_at=now()
  WHERE user_id=actor AND revoked_at IS NULL AND id IN (
   SELECT id FROM public.push_devices WHERE user_id=actor AND revoked_at IS NULL
    ORDER BY last_seen_at DESC, id OFFSET 10);
 RETURN device;
END $$;
REVOKE ALL ON FUNCTION push_device_register(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION push_device_register(text,text,text) TO etravel_runtime;

-- Removes one of the actor's own devices (sign-out, notifications turned off). Another user's
-- device is never touched: the answer is simply false.
CREATE FUNCTION push_device_remove(p_token_hash text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH gone AS (UPDATE public.push_devices SET revoked_at=now()
  WHERE token_hash=p_token_hash AND revoked_at IS NULL
   AND user_id::text=current_setting('app.user_id',true) RETURNING 1)
 SELECT EXISTS(SELECT 1 FROM gone) $$;
REVOKE ALL ON FUNCTION push_device_remove(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION push_device_remove(text) TO etravel_runtime;

-- 5. The worker's own role. Like etravel_gov_job it logs in as nothing; staging grants it to
--    eti_notify_job (infra/staging/bootstrap-notify-job.sql). It can only claim and settle
--    deliveries and drop a device the provider reports as gone; it reads no table directly.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='etravel_notify_job') THEN
 CREATE ROLE etravel_notify_job NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;
GRANT etravel_notify_job TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO etravel_notify_job;

-- Claims up to p_limit due deliveries (at most 100), skipping rows another worker holds. A
-- claim counts an attempt and leases the row for p_lease_seconds (30 to 900): a worker that
-- dies mid-send leaves the row due again after the lease, so delivery is at least once and
-- adapters receive the delivery id as their idempotency key.
CREATE FUNCTION notify_delivery_claim(p_limit integer, p_lease_seconds integer)
 RETURNS TABLE(id uuid, channel text, attempts integer, notification_id uuid, user_id uuid,
  kind text, reference text, notified_at timestamptz, destination_sealed text, devices jsonb)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH due AS (
  SELECT d.id FROM public.notification_deliveries d
   WHERE d.status='PENDING' AND d.next_attempt_at<=now()
   ORDER BY d.next_attempt_at, d.id
   LIMIT least(greatest(p_limit,1),100)
   FOR UPDATE SKIP LOCKED),
 claimed AS (
  UPDATE public.notification_deliveries d
   SET attempts=least(d.attempts+1,10),
    next_attempt_at=now()+make_interval(secs=>least(greatest(p_lease_seconds,30),900))
   FROM due WHERE d.id=due.id
   RETURNING d.id,d.channel,d.attempts,d.notification_id)
 SELECT c.id,c.channel,c.attempts,n.id,n.user_id,n.kind,n.params->>'reference',n.created_at,
  CASE WHEN c.channel IN ('email','sms') THEN (SELECT o.destination_sealed
   FROM public.otp_identities o WHERE o.user_id=n.user_id AND o.channel=c.channel) END,
  CASE WHEN c.channel='push' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'platform',p.platform,'sealed',p.token_sealed) ORDER BY p.last_seen_at DESC),
    '[]'::jsonb)
   FROM public.push_devices p WHERE p.user_id=n.user_id AND p.revoked_at IS NULL) END
 FROM claimed c JOIN public.notifications n ON n.id=c.notification_id $$;
REVOKE ALL ON FUNCTION notify_delivery_claim(integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_delivery_claim(integer,integer) TO etravel_notify_job;

-- Settles a claimed delivery: SENT, FAILED or SKIPPED; or PENDING with p_retry_seconds to try
-- again later. Only a PENDING row changes, so a late duplicate settle is a no-op (false).
CREATE FUNCTION notify_delivery_settle(p_id uuid, p_status text, p_outcome text,
 p_provider_ref text, p_synthetic boolean, p_retry_seconds integer)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_status='PENDING' THEN
  UPDATE public.notification_deliveries SET outcome=p_outcome,
   next_attempt_at=now()+make_interval(secs=>least(greatest(coalesce(p_retry_seconds,60),30),86400))
   WHERE id=p_id AND status='PENDING';
 ELSIF p_status IN ('SENT','FAILED','SKIPPED') THEN
  UPDATE public.notification_deliveries SET status=p_status, outcome=p_outcome,
   provider_ref=p_provider_ref, synthetic=p_synthetic, settled_at=now()
   WHERE id=p_id AND status='PENDING';
 ELSE
  RAISE EXCEPTION 'Unknown delivery status %', p_status;
 END IF;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION notify_delivery_settle(uuid,text,text,text,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_delivery_settle(uuid,text,text,text,boolean,integer)
 TO etravel_notify_job;

-- A provider said the device token is no longer registered: stop using it.
CREATE FUNCTION notify_device_gone(p_device uuid) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH gone AS (UPDATE public.push_devices SET revoked_at=now()
  WHERE id=p_device AND revoked_at IS NULL RETURNING 1)
 SELECT EXISTS(SELECT 1 FROM gone) $$;
REVOKE ALL ON FUNCTION notify_device_gone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_device_gone(uuid) TO etravel_notify_job;
