-- Phase 1: family and friends profiles, "My people" (ADR-026). A saved person is an insured
-- candidate that one signed-in purchaser keeps for later trips. The purchaser is always the
-- signed-in account; saved people never become purchasers, and a case never points at a
-- saved person: "Add from my people" copies the details into the draft, and the draft stays
-- the source of truth for the case (docs/UX_Flow_Design_System.md: purchaser and insured are
-- distinct records).
--
-- Name, birth date, nationality and travel document number are sensitive. They live only in
-- `payload`, sealed by the API with AES-256-GCM under DATA_ENCRYPTION_KEY like case payloads
-- and profile_versions, with "<tenant>:person:<id>:<version>" as associated data. Age is
-- derived from the birth date and never stored. Relationship and claim times are in clear
-- because they carry no identity on their own.
CREATE TABLE saved_people (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 owner_id uuid NOT NULL REFERENCES users(id),
 relationship text NOT NULL CHECK(relationship IN (
  'self','spouse_partner','child','parent','sibling','friend','other')),
 payload text NOT NULL,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 -- Set once, only by saved_person_claim_redeem() below. A recorded intent only: it grants
 -- the claimant no access to any case or policy (ADR-012 PENDING).
 claimed_by uuid REFERENCES users(id),
 claimed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,tenant_id),
 CHECK((claimed_by IS NULL)=(claimed_at IS NULL))
);
CREATE INDEX saved_people_owner ON saved_people(tenant_id,owner_id,created_at);
-- One "self" per purchaser and workspace.
CREATE UNIQUE INDEX saved_people_one_self ON saved_people(tenant_id,owner_id)
 WHERE relationship='self';

-- Identity and ownership never change; the database stamps updated_at. A claim moves once
-- from unclaimed to claimed and is never undone or reassigned.
CREATE FUNCTION saved_people_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.owner_id,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.owner_id,OLD.created_at) THEN
  RAISE EXCEPTION 'Saved person identity is immutable';
 END IF;
 IF OLD.claimed_at IS NOT NULL AND (NEW.claimed_by,NEW.claimed_at)
    IS DISTINCT FROM (OLD.claimed_by,OLD.claimed_at) THEN
  RAISE EXCEPTION 'A recorded claim cannot be changed';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER saved_people_guard BEFORE UPDATE ON saved_people
 FOR EACH ROW EXECUTE FUNCTION saved_people_guard();

-- A row is visible to, and writable by, only the user who saved it, inside the selected
-- tenant, while that user is still an active member there. Other users of the same tenant
-- and every other tenant see nothing.
ALTER TABLE saved_people ENABLE ROW LEVEL SECURITY;
CREATE POLICY saved_people_owner ON saved_people USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND owner_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=saved_people.owner_id
  AND m.tenant_id=saved_people.tenant_id AND m.active))
 WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND owner_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=saved_people.owner_id
  AND m.tenant_id=saved_people.tenant_id AND m.active));
-- The runtime role cannot set or change a claim, the timestamps or the owner.
GRANT SELECT,DELETE ON saved_people TO etravel_runtime;
GRANT INSERT(id,tenant_id,owner_id,relationship,payload) ON saved_people TO etravel_runtime;
GRANT UPDATE(relationship,payload,version) ON saved_people TO etravel_runtime;

-- Share/claim links. Only the SHA-256 of the token is stored; the raw token (32 random
-- bytes) is shown once to the purchaser. A link is single use, expires within 7 days, and
-- at most one is open per person (the API revokes the earlier one). Links for children
-- (under 18 on the day the link is made) are refused by the API, which is the only place
-- the birth date can be read.
CREATE TABLE saved_person_claim_links (
 id uuid PRIMARY KEY,
 person_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 owner_id uuid NOT NULL REFERENCES users(id),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 redeemed_at timestamptz,
 redeemed_by uuid REFERENCES users(id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '7 days'),
 CHECK((redeemed_at IS NULL)=(redeemed_by IS NULL)),
 CHECK(revoked_at IS NULL OR redeemed_at IS NULL),
 -- Deleting a saved person removes its links with it.
 FOREIGN KEY(person_id,tenant_id) REFERENCES saved_people(id,tenant_id) ON DELETE CASCADE
);
CREATE INDEX saved_person_claim_links_person ON saved_person_claim_links(person_id)
 WHERE revoked_at IS NULL AND redeemed_at IS NULL;

CREATE FUNCTION saved_person_claim_link_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.person_id,NEW.tenant_id,NEW.owner_id,NEW.token_hash,NEW.created_at,NEW.expires_at)
    IS DISTINCT FROM
    (OLD.id,OLD.person_id,OLD.tenant_id,OLD.owner_id,OLD.token_hash,OLD.created_at,OLD.expires_at) THEN
  RAISE EXCEPTION 'Claim links are immutable';
 END IF;
 IF OLD.revoked_at IS NOT NULL OR OLD.redeemed_at IS NOT NULL THEN
  RAISE EXCEPTION 'A closed claim link cannot change';
 END IF;
 IF NEW.revoked_at IS NOT NULL THEN NEW.revoked_at := now(); END IF;
 IF NEW.redeemed_at IS NOT NULL THEN NEW.redeemed_at := now(); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER saved_person_claim_links_guard BEFORE UPDATE ON saved_person_claim_links
 FOR EACH ROW EXECUTE FUNCTION saved_person_claim_link_guard();

-- The purchaser sees and revokes only their own links, for their own saved people.
ALTER TABLE saved_person_claim_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY saved_person_claim_links_owner ON saved_person_claim_links USING(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND owner_id::text=current_setting('app.user_id',true))
 WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND owner_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM saved_people p WHERE p.id=saved_person_claim_links.person_id
  AND p.tenant_id=saved_person_claim_links.tenant_id));
GRANT SELECT ON saved_person_claim_links TO etravel_runtime;
GRANT INSERT(id,person_id,tenant_id,owner_id,token_hash,expires_at)
 ON saved_person_claim_links TO etravel_runtime;
GRANT UPDATE(revoked_at) ON saved_person_claim_links TO etravel_runtime;

-- Redemption by a signed-in traveller, who is normally in another workspace (each retail
-- traveller has their own tenant). RLS keeps that traveller from seeing the purchaser's
-- rows, so this one SECURITY DEFINER function does exactly one thing: given a token hash,
-- it closes an open, unexpired link and records who claimed the person. It returns only a
-- status word, never the person's details, and it grants no access to any case or policy.
CREATE FUNCTION saved_person_claim_redeem(token text) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 claimant uuid;
 link public.saved_person_claim_links%ROWTYPE;
BEGIN
 IF token IS NULL OR token !~ '^[0-9a-f]{64}$' THEN RETURN 'NOT_FOUND'; END IF;
 IF coalesce(current_setting('app.user_id',true),'') !~ '^[0-9a-f-]{36}$' THEN
  RETURN 'DENIED';
 END IF;
 claimant := current_setting('app.user_id',true)::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=claimant AND m.active
   AND m.role='customer' AND m.tenant_id::text=current_setting('app.tenant_id',true)) THEN
  RETURN 'DENIED';
 END IF;
 SELECT * INTO link FROM public.saved_person_claim_links WHERE token_hash=token FOR UPDATE;
 IF NOT FOUND OR link.revoked_at IS NOT NULL THEN RETURN 'NOT_FOUND'; END IF;
 IF link.redeemed_at IS NOT NULL THEN RETURN 'USED'; END IF;
 IF link.expires_at<=now() THEN RETURN 'EXPIRED'; END IF;
 IF link.owner_id=claimant THEN RETURN 'OWN_LINK'; END IF;
 UPDATE public.saved_person_claim_links SET redeemed_at=now(),redeemed_by=claimant
  WHERE id=link.id;
 UPDATE public.saved_people SET claimed_by=claimant,claimed_at=now()
  WHERE id=link.person_id AND claimed_at IS NULL;
 RETURN 'CLAIMED';
END $$;
REVOKE ALL ON FUNCTION saved_person_claim_redeem(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION saved_person_claim_redeem(text) TO etravel_runtime;
