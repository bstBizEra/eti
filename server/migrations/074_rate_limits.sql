-- Shared rate limits (ADR-088; Wave 1 of the 13 December next plan, Vily chose "Start Wave 1,
-- security first", 12 December 2026). Audit cycle 1 (10 December) found every rate limit kept
-- in memory per API process: behind the load balancer with two instances each limit doubles,
-- and a restart resets it. The windows now live here, shared by every instance.
--
-- One row per scope and key. The key is a keyed HMAC of the client address, user id or actor
-- pseudonym, made by the API; the database never sees the raw value. The runtime role has no
-- table privilege at all: it only calls rate_limit_take. The limits themselves stay in code
-- (owner decision, 12 December 2026: security limits are not Settings data).
-- Rollback: deploy the previous API (in-memory limits), then drop the function and table.
CREATE TABLE rate_limit_windows (
 scope text NOT NULL CHECK (scope ~ '^[a-z][a-z0-9._-]{0,39}$'),
 key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
 used integer NOT NULL CHECK (used >= 1),
 until timestamptz NOT NULL,
 PRIMARY KEY (scope, key_hash)
);
CREATE INDEX rate_limit_windows_until ON rate_limit_windows(until);
ALTER TABLE rate_limit_windows ENABLE ROW LEVEL SECURITY;

-- Takes p_cost uses from the key's fixed window of p_window_ms. Returns false, using nothing,
-- when they do not fit under p_limit; a window that has ended starts again. Concurrent calls
-- for one key serialise on the row, so the limit holds across instances. About one call in a
-- hundred also deletes windows that ended over an hour ago.
CREATE FUNCTION rate_limit_take(p_scope text, p_key_hash text, p_cost integer, p_limit integer,
 p_window_ms integer) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ok boolean;
BEGIN
 IF p_cost IS NULL OR p_limit IS NULL OR p_window_ms IS NULL OR p_cost < 1 OR p_limit < 1
  OR p_window_ms < 1000 OR p_window_ms > 86400000 THEN
  RAISE EXCEPTION 'RATE_LIMIT_ARGUMENTS';
 END IF;
 IF p_cost > p_limit THEN RETURN false; END IF;
 INSERT INTO public.rate_limit_windows AS w(scope,key_hash,used,until)
  VALUES(p_scope,p_key_hash,p_cost,clock_timestamp()+make_interval(secs=>p_window_ms/1000.0))
 ON CONFLICT(scope,key_hash) DO UPDATE SET
  used=CASE WHEN w.until<=clock_timestamp() THEN excluded.used ELSE w.used+excluded.used END,
  until=CASE WHEN w.until<=clock_timestamp() THEN excluded.until ELSE w.until END
  WHERE w.until<=clock_timestamp() OR w.used+excluded.used<=p_limit
 RETURNING true INTO ok;
 IF random() < 0.01 THEN
  DELETE FROM public.rate_limit_windows WHERE until < clock_timestamp()-interval '1 hour';
 END IF;
 RETURN coalesce(ok,false);
END $$;
REVOKE ALL ON FUNCTION rate_limit_take(text,text,integer,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rate_limit_take(text,text,integer,integer,integer) TO etravel_runtime;
