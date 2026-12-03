-- Phase 1: traveller onboarding and one-time-code sign-in (ADR-025). A traveller proves
-- control of an email address or phone number with a short-lived code and either signs in
-- to the account that destination belongs to or, the first time, gets a new account with a
-- personal organisation and a customer membership. Real delivery waits for ADR-016 and a
-- chosen gateway: the API refuses the whole flow in production until then.
--
-- No destination or code is ever stored in clear. `destination_hash` and `code_hash` are
-- HMAC-SHA-256 values under keys derived from DATA_ENCRYPTION_KEY, so a database copy alone
-- cannot test guesses against them. The verified destination is kept sealed (AES-256-GCM)
-- only so that a later gateway can send recovery codes to it.

-- One code request. Expires within ten minutes, five wrong guesses lock it, and it is used
-- at most once. A newer request for the same destination supersedes older ones.
CREATE TABLE otp_challenges (
 id uuid PRIMARY KEY,
 destination_hash text NOT NULL CHECK(destination_hash ~ '^[0-9a-f]{64}$'),
 code_hash text NOT NULL CHECK(code_hash ~ '^[0-9a-f]{64}$'),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 -- Set when the code matched; consumed_at is also set when superseded or used.
 verified_at timestamptz,
 consumed_at timestamptz,
 CHECK(expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
 CHECK(verified_at IS NULL OR consumed_at IS NOT NULL)
);
CREATE INDEX otp_challenges_destination ON otp_challenges(destination_hash,created_at DESC);

-- The verified destination that signs a traveller in. One destination, one account.
CREATE TABLE otp_identities (
 user_id uuid PRIMARY KEY REFERENCES users(id),
 channel text NOT NULL CHECK(channel IN ('email','sms')),
 destination_hash text NOT NULL UNIQUE CHECK(destination_hash ~ '^[0-9a-f]{64}$'),
 destination_sealed text NOT NULL CHECK(length(destination_sealed) BETWEEN 40 AND 1000),
 verified_at timestamptz NOT NULL DEFAULT now()
);

-- Before sign-in there is no user or tenant, so each request names the one destination it
-- is handling in `app.otp_destination` (the HMAC, never the address). RLS then shows only
-- that destination's challenges and identity: a request cannot list, read or change the
-- codes of any other address or phone number.
ALTER TABLE otp_challenges ENABLE ROW LEVEL SECURITY;
CREATE POLICY otp_challenges_destination ON otp_challenges
 USING(destination_hash=current_setting('app.otp_destination',true))
 WITH CHECK(destination_hash=current_setting('app.otp_destination',true));
GRANT SELECT,INSERT,DELETE ON otp_challenges TO etravel_runtime;
GRANT UPDATE(attempts,verified_at,consumed_at) ON otp_challenges TO etravel_runtime;

-- A signed-in traveller may also read their own identity row (for a later "signed in
-- with" display). Inserts happen only through otp_register_traveller below.
ALTER TABLE otp_identities ENABLE ROW LEVEL SECURITY;
CREATE POLICY otp_identities_read ON otp_identities FOR SELECT USING(
 destination_hash=current_setting('app.otp_destination',true)
 OR user_id::text=current_setting('app.user_id',true));
GRANT SELECT ON otp_identities TO etravel_runtime;

-- Self-registration. The runtime role cannot create organisations or memberships, so this
-- SECURITY DEFINER function does exactly one thing: for the destination named in
-- `app.otp_destination`, and only right after a code for it was verified in this
-- transaction's minute, create the user, a personal organisation (kind 'individual'), a
-- 'customer' membership and the identity row. The UNIQUE destination stops a second account.
CREATE FUNCTION otp_register_traveller(p_user uuid, p_tenant uuid, p_channel text, p_sealed text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 dest text := current_setting('app.otp_destination', true);
BEGIN
 IF dest IS NULL OR dest !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'One-time-code destination is not set';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.otp_challenges c WHERE c.destination_hash=dest
   AND c.verified_at IS NOT NULL AND c.verified_at > now()-interval '1 minute') THEN
  RAISE EXCEPTION 'No verified one-time code for this destination';
 END IF;
 INSERT INTO public.users(id,issuer,subject,name) VALUES(p_user,'etravel-otp',p_user::text,'Traveller');
 INSERT INTO public.organisations(id,name,kind) VALUES(p_tenant,'Personal travel workspace','individual');
 INSERT INTO public.memberships(user_id,tenant_id,role) VALUES(p_user,p_tenant,'customer');
 INSERT INTO public.otp_identities(user_id,channel,destination_hash,destination_sealed)
  VALUES(p_user,p_channel,dest,p_sealed);
END $$;
REVOKE ALL ON FUNCTION otp_register_traveller(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION otp_register_traveller(uuid,uuid,text,text) TO etravel_runtime;

-- Ships dark (ADR-021). Before sign-in no tenant or role is known, so the welcome screen and
-- the code endpoints follow this flag's global default only; the passport-scan helper on
-- the signed-in screens follows the actor's resolved flag as usual.
INSERT INTO feature_flags(key,description) VALUES
 ('traveller.signin','One-time-code sign-in, self-registration and passport MRZ fill (ADR-025, Phase 1).');
