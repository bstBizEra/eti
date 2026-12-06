-- Traveller sign-in through the traveller broker (ADR-054, decision ADR-052). Travellers may
-- sign in with Google, Microsoft, Facebook, LINE or WeChat through a separate traveller OIDC
-- broker (TRAVELLER_OIDC_ISSUER); eTI stays the relying party. Identity is the pair (issuer,
-- subject): no row here is ever found, matched or linked by e-mail. Staff and partner people
-- keep the ADR-050 broker (OIDC_ISSUER), whose first sign-in still creates a user with no
-- membership (ADR-051); nothing here touches that path.
--
-- A first sign-in does not create an account. The API keeps a short-lived pending record and
-- shows a consent screen; only an explicit accept runs traveller_register below. Decline
-- deletes the pending record and leaves nothing behind.

-- Sign-in methods of a user. `provider` is the broker source the traveller chose, or 'otp'
-- for the one-time-code account (ADR-025). UNIQUE(issuer,subject): one identity, one user.
CREATE TABLE user_identities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 issuer text NOT NULL CHECK(length(issuer) BETWEEN 1 AND 300),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
 provider text NOT NULL CHECK(provider IN ('google','microsoft','facebook','line','wechat','otp')),
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(issuer,subject)
);
CREATE INDEX user_identities_user ON user_identities(user_id);
-- A signed-in user reads only their own rows. The runtime role cannot insert, change or
-- delete any: writes happen only through the SECURITY DEFINER functions below (and
-- otp_register_traveller).
ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_identities_own ON user_identities FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true));
GRANT SELECT ON user_identities TO etravel_runtime;

-- Existing one-time-code accounts get their identity row (issuer 'etravel-otp', subject = the
-- user id, as migration 019 created them). The sealed destination stays in otp_identities.
INSERT INTO user_identities(user_id,issuer,subject,provider,created_at,last_used_at)
 SELECT o.user_id,'etravel-otp',o.user_id::text,'otp',o.verified_at,o.verified_at
 FROM otp_identities o;

-- Login transactions for the traveller broker, kept apart from the staff oidc_transactions so
-- a state issued for one broker can never be redeemed at the other's callback.
CREATE TABLE traveller_oidc_transactions (
 state_hash text PRIMARY KEY CHECK(state_hash ~ '^[0-9a-f]{64}$'),
 verifier text NOT NULL,
 nonce text NOT NULL,
 provider text NOT NULL CHECK(provider IN ('google','microsoft','facebook','line','wechat')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX traveller_oidc_transactions_expiry ON traveller_oidc_transactions(expires_at);
GRANT SELECT,INSERT,DELETE ON traveller_oidc_transactions TO etravel_runtime;

-- A verified first sign-in waiting for the traveller's consent. At most ten minutes, used
-- once. `token_hash` is an HMAC (key derived from DATA_ENCRYPTION_KEY) of the random token in
-- the browser's cookie, so a database copy cannot redeem it. Only the broker subject (as a
-- SHA-256 here and sealed with the display name in `sealed`, AES-256-GCM) and the provider
-- are kept; no e-mail, picture, locale or token.
CREATE TABLE traveller_signin_pending (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 issuer text NOT NULL CHECK(length(issuer) BETWEEN 1 AND 300),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[0-9a-f]{64}$'),
 provider text NOT NULL CHECK(provider IN ('google','microsoft','facebook','line','wechat')),
 sealed text NOT NULL CHECK(length(sealed) BETWEEN 40 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX traveller_signin_pending_expiry ON traveller_signin_pending(expires_at);
-- Before sign-in there is no user, so each request names its one pending record in
-- `app.traveller_pending` (the HMAC, never the token), as migration 019 does for codes. A
-- request reads, creates and deletes only that record; anyone may delete expired ones.
ALTER TABLE traveller_signin_pending ENABLE ROW LEVEL SECURITY;
CREATE POLICY traveller_signin_pending_read ON traveller_signin_pending FOR SELECT
 USING(token_hash=current_setting('app.traveller_pending',true));
CREATE POLICY traveller_signin_pending_insert ON traveller_signin_pending FOR INSERT
 WITH CHECK(token_hash=current_setting('app.traveller_pending',true));
CREATE POLICY traveller_signin_pending_delete ON traveller_signin_pending FOR DELETE
 USING(token_hash=current_setting('app.traveller_pending',true) OR expires_at<now());
GRANT SELECT,INSERT,DELETE ON traveller_signin_pending TO etravel_runtime;

-- Audit evidence for traveller broker sign-ins: one row when an account is created, one per
-- sign-in, and one per refused callback (the broker's `idp` claim missing or not the provider
-- eTI asked for). Provider and reason only: a refused row names no user, subject or claim
-- value. Append-only, like admin_audit_events and feature_flag_changes; admin_audit_events is
-- not reused because it needs a tenant and an operations actor. Written only by the definer
-- functions below; a user reads their own.
CREATE TABLE traveller_signin_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid REFERENCES users(id),
 action text NOT NULL
  CHECK(action IN ('identity.account_created','identity.signed_in','identity.refused')),
 provider text NOT NULL CHECK(provider IN ('google','microsoft','facebook','line','wechat')),
 reason text CHECK(reason IN ('idp_missing','idp_mismatch')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((action='identity.refused') = (reason IS NOT NULL)),
 CHECK((action='identity.refused') = (user_id IS NULL))
);
CREATE INDEX traveller_signin_events_user ON traveller_signin_events(user_id,created_at DESC);
CREATE TRIGGER traveller_signin_events_immutable BEFORE UPDATE OR DELETE ON traveller_signin_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER traveller_signin_events_no_truncate BEFORE TRUNCATE ON traveller_signin_events
 FOR EACH STATEMENT EXECUTE FUNCTION immutable_record();
ALTER TABLE traveller_signin_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY traveller_signin_events_own ON traveller_signin_events FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true));
GRANT SELECT ON traveller_signin_events TO etravel_runtime;

-- True when `p_issuer` may hold self-provisioned traveller accounts: not the development or
-- one-time-code issuers, and no user of that issuer exists without an identity row (users
-- created by the staff callback have none). A staff broker issuer therefore never qualifies,
-- even if the API were misconfigured to treat it as the traveller broker.
CREATE FUNCTION traveller_issuer_allowed(p_issuer text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_issuer IS NOT NULL AND p_issuer NOT IN ('local-development','etravel-otp')
  AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.issuer=p_issuer
   AND NOT EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=u.id)) $$;
REVOKE ALL ON FUNCTION traveller_issuer_allowed(text) FROM PUBLIC;

-- Self-registration after consent. For the pending record named in `app.traveller_pending`
-- (unexpired; deleted here, so it works once), and only when `p_subject` is the subject it was
-- created for: create the user, a personal organisation (kind 'individual'), a 'customer'
-- membership, the identity row and the audit row. Refuses an issuer that is not a traveller
-- issuer and an (issuer,subject) that already has an identity (SQLSTATE 23505).
CREATE FUNCTION traveller_register(p_user uuid, p_tenant uuid, p_subject text, p_name text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 token text := current_setting('app.traveller_pending', true);
 pending public.traveller_signin_pending;
BEGIN
 IF token IS NULL OR token !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Traveller sign-in is not set';
 END IF;
 DELETE FROM public.traveller_signin_pending p WHERE p.token_hash=token AND p.expires_at>now()
  RETURNING * INTO pending;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='No pending traveller sign-in';
 END IF;
 IF p_subject IS NULL
   OR encode(sha256(convert_to(p_subject,'UTF8')),'hex') IS DISTINCT FROM pending.subject_hash THEN
  RAISE EXCEPTION 'Subject does not match the pending traveller sign-in';
 END IF;
 IF NOT public.traveller_issuer_allowed(pending.issuer) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Issuer is not a traveller broker';
 END IF;
 IF EXISTS(SELECT 1 FROM public.user_identities i WHERE i.issuer=pending.issuer AND i.subject=p_subject)
   OR EXISTS(SELECT 1 FROM public.users u WHERE u.issuer=pending.issuer AND u.subject=p_subject) THEN
  RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='Traveller identity already exists';
 END IF;
 INSERT INTO public.users(id,issuer,subject,name,first_signin_at,last_signin_at)
  VALUES(p_user,pending.issuer,p_subject,
   coalesce(nullif(left(btrim(p_name),160),''),'Traveller'),now(),now());
 INSERT INTO public.organisations(id,name,kind) VALUES(p_tenant,'Personal travel workspace','individual');
 INSERT INTO public.memberships(user_id,tenant_id,role) VALUES(p_user,p_tenant,'customer');
 INSERT INTO public.user_identities(user_id,issuer,subject,provider)
  VALUES(p_user,pending.issuer,p_subject,pending.provider);
 INSERT INTO public.traveller_signin_events(user_id,action,provider)
  VALUES(p_user,'identity.account_created',pending.provider);
END $$;

-- Sign-in of a known traveller identity: stamps last_used_at and the user's last_signin_at,
-- appends the audit row and returns the user, or NULL when (issuer,subject) has no identity
-- for provider `p_provider` (the broker's verified `idp` claim) or the issuer is not a
-- traveller issuer. Never creates anything.
CREATE FUNCTION traveller_signin(p_issuer text, p_subject text, p_provider text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 found_user uuid;
 found_provider text;
BEGIN
 IF NOT public.traveller_issuer_allowed(p_issuer) THEN RETURN NULL; END IF;
 UPDATE public.user_identities SET last_used_at=now()
  WHERE issuer=p_issuer AND subject=p_subject AND provider=p_provider AND provider<>'otp'
  RETURNING user_id,provider INTO found_user,found_provider;
 IF found_user IS NULL THEN RETURN NULL; END IF;
 UPDATE public.users SET last_signin_at=now() WHERE id=found_user;
 INSERT INTO public.traveller_signin_events(user_id,action,provider)
  VALUES(found_user,'identity.signed_in',found_provider);
 RETURN found_user;
END $$;

-- A callback refused because the broker's `idp` claim was missing or named another source
-- than the provider eTI asked for (a live broker session answers any hint with its own user).
-- Records the requested provider and the reason only.
CREATE FUNCTION traveller_signin_refused(p_provider text, p_reason text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.traveller_signin_events(action,provider,reason)
  VALUES('identity.refused',p_provider,p_reason) $$;

REVOKE ALL ON FUNCTION traveller_register(uuid,uuid,text,text),
 traveller_signin(text,text,text), traveller_signin_refused(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION traveller_register(uuid,uuid,text,text),
 traveller_signin(text,text,text), traveller_signin_refused(text,text) TO etravel_runtime;

-- One-time-code registration (migration 019) now also writes the 'otp' identity row. Same
-- checks and inserts as before, plus that one row.
CREATE OR REPLACE FUNCTION otp_register_traveller(p_user uuid, p_tenant uuid, p_channel text, p_sealed text)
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
 INSERT INTO public.user_identities(user_id,issuer,subject,provider)
  VALUES(p_user,'etravel-otp',p_user::text,'otp');
END $$;

-- Ship dark (ADR-021). Before sign-in no tenant or role is known, so each provider button and
-- its login route follow the flag's global default only, as `traveller.signin` does. Each
-- provider can be switched off alone. Release ring 2 with flag-scoped gates (release/rings.json).
INSERT INTO feature_flags(key,description) VALUES
 ('traveller.signin.google','Traveller sign-in with Google through the traveller broker (ADR-054).'),
 ('traveller.signin.microsoft','Traveller sign-in with a Microsoft personal account through the traveller broker (ADR-054).'),
 ('traveller.signin.facebook','Traveller sign-in with Facebook through the traveller broker (ADR-054).'),
 ('traveller.signin.line','Traveller sign-in with LINE through the traveller broker (ADR-054).'),
 ('traveller.signin.wechat','Traveller sign-in with WeChat through the traveller broker (ADR-054).');
