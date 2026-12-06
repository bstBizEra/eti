-- Linked sign-in methods (ADR-055, linking rules of ADR-052). A signed-in traveller may add a
-- social provider or the one-time code to their account and remove one, from Account. Identity
-- stays the pair (issuer, subject): nothing here matches or links by e-mail. Every write goes
-- through the SECURITY DEFINER functions below, which take the user from `app.user_id` (the
-- session the API resolved), never from an argument.

-- When the person behind a session last really signed in (staff broker, traveller broker,
-- one-time code or development login). Set on session creation only; nothing refreshes it.
-- Linking and unlinking need it to be under five minutes old. Sessions that existed before
-- this migration have none and count as stale (fail closed).
ALTER TABLE sessions ADD COLUMN authenticated_at timestamptz;

-- A link in progress: the traveller broker round trip that adds a provider to the signed-in
-- user. Kept apart from traveller_oidc_transactions so a link state can never sign anyone in
-- and a sign-in state can never link. Bound to the user and to the exact session (SHA-256 of
-- its token); at most ten minutes; deleted when used.
CREATE TABLE traveller_link_transactions (
 state_hash text PRIMARY KEY CHECK(state_hash ~ '^[0-9a-f]{64}$'),
 user_id uuid NOT NULL REFERENCES users(id),
 session_hash text NOT NULL CHECK(session_hash ~ '^[0-9a-f]{64}$'),
 verifier text NOT NULL,
 nonce text NOT NULL,
 provider text NOT NULL CHECK(provider IN ('google','microsoft','facebook','line','wechat')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX traveller_link_transactions_expiry ON traveller_link_transactions(expires_at);
-- A session reads, creates and deletes only its own user's link transactions; anyone may
-- delete expired ones.
ALTER TABLE traveller_link_transactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY traveller_link_transactions_read ON traveller_link_transactions FOR SELECT
 USING(user_id::text=current_setting('app.user_id',true));
CREATE POLICY traveller_link_transactions_insert ON traveller_link_transactions FOR INSERT
 WITH CHECK(user_id::text=current_setting('app.user_id',true));
CREATE POLICY traveller_link_transactions_delete ON traveller_link_transactions FOR DELETE
 USING(user_id::text=current_setting('app.user_id',true) OR expires_at<now());
GRANT SELECT,INSERT,DELETE ON traveller_link_transactions TO etravel_runtime;

-- Audit: links, unlinks and their refusals join the sign-in events. Provider and reason only;
-- never a subject, destination or claim value. A refused unlink names no provider: the row
-- may be another user's (reason `not_found`), and the audit must not reveal their method.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid='public.traveller_signin_events'::regclass AND contype='c' LOOP
  EXECUTE format('ALTER TABLE public.traveller_signin_events DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE traveller_signin_events ALTER COLUMN provider DROP NOT NULL;
ALTER TABLE traveller_signin_events
 ADD CONSTRAINT traveller_signin_events_action_check CHECK(action IN (
  'identity.account_created','identity.signed_in','identity.refused',
  'identity.linked','identity.link_refused','identity.unlinked','identity.unlink_refused')),
 ADD CONSTRAINT traveller_signin_events_provider_check
  CHECK(provider IN ('google','microsoft','facebook','line','wechat','otp')),
 ADD CONSTRAINT traveller_signin_events_reason_check CHECK(reason IN (
  'idp_missing','idp_mismatch','collision','stale_session','not_traveller','last_method',
  'not_found','otp_exists')),
 -- Refusals carry a reason; nothing else does.
 ADD CONSTRAINT traveller_signin_events_reason_present
  CHECK((action IN ('identity.refused','identity.link_refused','identity.unlink_refused'))
   = (reason IS NOT NULL)),
 -- Only a refused sign-in has no user: every link and unlink event names its user.
 ADD CONSTRAINT traveller_signin_events_user_present
  CHECK((action='identity.refused') = (user_id IS NULL)),
 ADD CONSTRAINT traveller_signin_events_provider_present
  CHECK(provider IS NOT NULL OR action='identity.unlink_refused'),
 -- 'otp' appears only for link and unlink events.
 ADD CONSTRAINT traveller_signin_events_otp_scope
  CHECK(provider IS DISTINCT FROM 'otp' OR action IN
   ('identity.linked','identity.link_refused','identity.unlinked','identity.unlink_refused'));

-- The user named by `app.user_id` when that user is a traveller: a 'customer' membership and
-- at least one identity row (only traveller sign-in and the one-time code create those; staff,
-- partner and development users have none). NULL otherwise.
CREATE FUNCTION traveller_link_actor() RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 raw text := current_setting('app.user_id', true);
 actor uuid;
BEGIN
 IF raw IS NULL OR raw !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RETURN NULL;
 END IF;
 actor := raw::uuid;
 IF EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=actor AND m.active AND m.role='customer')
   AND EXISTS(SELECT 1 FROM public.user_identities i WHERE i.user_id=actor) THEN
  RETURN actor;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION traveller_link_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION traveller_link_actor() TO etravel_runtime;

-- A refused link or unlink attempt by the signed-in user (stale session, not a traveller, idp
-- claim missing or mismatched, ...). Provider and reason only.
CREATE FUNCTION traveller_link_refused(p_action text, p_provider text, p_reason text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 raw text := current_setting('app.user_id', true);
BEGIN
 IF p_action NOT IN ('identity.link_refused','identity.unlink_refused') THEN
  RAISE EXCEPTION 'Not a refusal action';
 END IF;
 IF raw IS NULL OR raw !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=raw::uuid) THEN
  RAISE EXCEPTION 'No signed-in user';
 END IF;
 INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
  VALUES(raw::uuid,p_action,p_provider,p_reason);
END $$;

-- Attach a verified traveller-broker identity to the signed-in traveller. Returns 'linked'
-- (attached), 'unchanged' (already this user's), 'collision' (another user holds it: nothing
-- changes) or 'not_traveller'. UNIQUE(issuer,subject) makes a race between two users end with
-- exactly one owner: INSERT ... ON CONFLICT waits for the other transaction and then sees its
-- row. An identity that is another user's original account key (users.issuer/subject) is also
-- a collision, even after that user unlinked it.
CREATE FUNCTION traveller_link(p_issuer text, p_subject text, p_provider text) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := public.traveller_link_actor();
 owner uuid;
BEGIN
 IF actor IS NULL THEN RETURN 'not_traveller'; END IF;
 IF p_provider NOT IN ('google','microsoft','facebook','line','wechat')
   OR NOT public.traveller_issuer_allowed(p_issuer) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Issuer is not a traveller broker';
 END IF;
 SELECT u.id INTO owner FROM public.users u WHERE u.issuer=p_issuer AND u.subject=p_subject;
 IF owner IS NOT NULL AND owner<>actor THEN
  INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
   VALUES(actor,'identity.link_refused',p_provider,'collision');
  RETURN 'collision';
 END IF;
 INSERT INTO public.user_identities(user_id,issuer,subject,provider)
  VALUES(actor,p_issuer,p_subject,p_provider)
  ON CONFLICT(issuer,subject) DO NOTHING;
 IF FOUND THEN
  INSERT INTO public.traveller_signin_events(user_id,action,provider)
   VALUES(actor,'identity.linked',p_provider);
  RETURN 'linked';
 END IF;
 SELECT i.user_id INTO owner FROM public.user_identities i
  WHERE i.issuer=p_issuer AND i.subject=p_subject;
 IF owner=actor THEN RETURN 'unchanged'; END IF;
 INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
  VALUES(actor,'identity.link_refused',p_provider,'collision');
 RETURN 'collision';
END $$;

-- Attach the one-time-code destination named in `app.otp_destination` to the signed-in
-- traveller (recovery path for a social-only account), right after a code for it was
-- verified. Returns 'linked', 'unchanged', 'collision' (the destination signs another account
-- in), 'otp_exists' (this user already has a different destination) or 'not_traveller'.
CREATE FUNCTION traveller_link_otp(p_channel text, p_sealed text) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := public.traveller_link_actor();
 dest text := current_setting('app.otp_destination', true);
 existing public.otp_identities;
BEGIN
 IF actor IS NULL THEN RETURN 'not_traveller'; END IF;
 IF dest IS NULL OR dest !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'One-time-code destination is not set';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.otp_challenges c WHERE c.destination_hash=dest
   AND c.verified_at IS NOT NULL AND c.verified_at > now()-interval '1 minute') THEN
  RAISE EXCEPTION 'No verified one-time code for this destination';
 END IF;
 -- One destination at a time per account, and one account per destination.
 PERFORM 1 FROM public.users u WHERE u.id=actor FOR UPDATE;
 SELECT * INTO existing FROM public.otp_identities o WHERE o.destination_hash=dest;
 IF FOUND THEN
  IF existing.user_id=actor THEN RETURN 'unchanged'; END IF;
  INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
   VALUES(actor,'identity.link_refused','otp','collision');
  RETURN 'collision';
 END IF;
 IF EXISTS(SELECT 1 FROM public.otp_identities o WHERE o.user_id=actor) THEN
  INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
   VALUES(actor,'identity.link_refused','otp','otp_exists');
  RETURN 'otp_exists';
 END IF;
 BEGIN
  INSERT INTO public.otp_identities(user_id,channel,destination_hash,destination_sealed)
   VALUES(actor,p_channel,dest,p_sealed);
 EXCEPTION WHEN unique_violation THEN
  -- Another account verified the same destination at the same moment and won.
  INSERT INTO public.traveller_signin_events(user_id,action,provider,reason)
   VALUES(actor,'identity.link_refused','otp','collision');
  RETURN 'collision';
 END;
 INSERT INTO public.user_identities(user_id,issuer,subject,provider)
  VALUES(actor,'etravel-otp',actor::text,'otp')
  ON CONFLICT(issuer,subject) DO NOTHING;
 INSERT INTO public.traveller_signin_events(user_id,action,provider)
  VALUES(actor,'identity.linked','otp');
 RETURN 'linked';
END $$;

-- Remove one of the signed-in traveller's own methods. Returns 'unlinked', 'last_method'
-- (it is the only one left: nothing changes) or 'not_found' (no such row for this user,
-- including another user's row). The user's row is locked first, so two concurrent unlinks
-- cannot both pass the last-method check. Removing 'otp' also removes the destination, so it
-- no longer signs this account in.
CREATE FUNCTION traveller_unlink(p_identity uuid) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid := public.traveller_link_actor();
 target public.user_identities;
BEGIN
 IF actor IS NULL THEN RETURN 'not_traveller'; END IF;
 PERFORM 1 FROM public.users u WHERE u.id=actor FOR UPDATE;
 SELECT * INTO target FROM public.user_identities i WHERE i.id=p_identity AND i.user_id=actor;
 IF NOT FOUND THEN
  INSERT INTO public.traveller_signin_events(user_id,action,reason)
   VALUES(actor,'identity.unlink_refused','not_found');
  RETURN 'not_found';
 END IF;
 IF (SELECT count(*) FROM public.user_identities i WHERE i.user_id=actor) <= 1 THEN
  INSERT INTO public.traveller_signin_events(user_id,action,reason)
   VALUES(actor,'identity.unlink_refused','last_method');
  RETURN 'last_method';
 END IF;
 DELETE FROM public.user_identities i WHERE i.id=target.id;
 IF target.provider='otp' THEN
  DELETE FROM public.otp_identities o WHERE o.user_id=actor;
 END IF;
 INSERT INTO public.traveller_signin_events(user_id,action,provider)
  VALUES(actor,'identity.unlinked',target.provider);
 RETURN 'unlinked';
END $$;

REVOKE ALL ON FUNCTION traveller_link_refused(text,text,text), traveller_link(text,text,text),
 traveller_link_otp(text,text), traveller_unlink(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION traveller_link_refused(text,text,text), traveller_link(text,text,text),
 traveller_link_otp(text,text), traveller_unlink(uuid) TO etravel_runtime;
