-- Phase 3 step 3: claims (ADR-041). Ships dark behind `claims` (ADR-021). Everything here is
-- SYNTHETIC: no claim terms are signed with the Ministry of Finance or any insurer, no payout
-- rail exists, and no money moves. Three separate tracks per claim, as in every Phase 3 flow:
--   request  (traveller): draft -> submitted -> needs_info -> resubmitted -> closed | withdrawn
--   decision (insurer):   pending -> approved | partially_approved | declined
--   money    (synthetic): not_started -> payout_queued_synthetic -> paid_synthetic | failed_synthetic
-- Money cannot move before an approval (CHECK and trigger). One appeal per decision reopens
-- review, and the appeal decision must come from a different insurer member (trigger).
-- Medical detail lives in `claim_medical`, readable only by the claim's traveller and the
-- insurer's medical reviewers; it never enters claim events, audit rows or logs.

INSERT INTO feature_flags(key,description) VALUES
 ('claims','Traveller claims with insurer review, appeal and a synthetic payout track (ADR-041, Phase 3). Synthetic only.');

-- Medical reviewer capability inside the existing `insurer` role (ADR-041). A row grants it
-- to one active insurer member of one insurer tenant; the membership and its role are
-- unchanged. Written by migrations or the local seed only (no runtime grant): an admin
-- screen to grant it waits for the insurer's own access policy (ADR-041 PENDING).
CREATE TABLE claim_medical_reviewers (
 insurer_tenant_id uuid NOT NULL,
 user_id uuid NOT NULL,
 active boolean NOT NULL DEFAULT true,
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(insurer_tenant_id,user_id),
 FOREIGN KEY(user_id,insurer_tenant_id) REFERENCES memberships(user_id,tenant_id)
);
ALTER TABLE claim_medical_reviewers ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_medical_reviewers_read ON claim_medical_reviewers FOR SELECT USING(
 actor_is_insurer_of(insurer_tenant_id));
GRANT SELECT ON claim_medical_reviewers TO etravel_runtime;

-- True when the actor is an active insurer member of `tenant` (selected) holding the
-- medical reviewer capability there.
CREATE FUNCTION actor_is_medical_reviewer(tenant uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT actor_is_insurer_of(tenant) AND EXISTS(SELECT 1 FROM claim_medical_reviewers r
  WHERE r.insurer_tenant_id=tenant AND r.active
   AND r.user_id::text=current_setting('app.user_id',true)) $$;
GRANT EXECUTE ON FUNCTION actor_is_medical_reviewer(uuid) TO etravel_runtime;

CREATE TABLE claims (
 id uuid PRIMARY KEY,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^CLM-[0-9A-F]{8}$'),
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 case_id uuid,
 owner_id uuid REFERENCES users(id),
 traveller_index integer NOT NULL CHECK(traveller_index BETWEEN 0 AND 499),
 -- What an insurer sees of the insured person: first letter and asterisks.
 insured_label text NOT NULL CHECK(insured_label ~ '^.\*\*\*$'),
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 insurer_id text NOT NULL CHECK(insurer_id ~ '^[a-z0-9-]{1,40}$'),
 case_reference text NOT NULL CHECK(length(case_reference) BETWEEN 3 AND 40),
 claim_type text NOT NULL CHECK(claim_type ~ '^[a-z][a-z_]{1,39}$'),
 claim_type_label text NOT NULL CHECK(length(claim_type_label) BETWEEN 2 AND 120),
 -- The approved `claim_types` rule version in force at filing; NULL when the labelled
 -- synthetic default applied (no approved version). The list is copied so a later rule
 -- change never alters what this claim needs.
 claim_types_version_id uuid REFERENCES rule_set_versions(id),
 required_documents jsonb NOT NULL CHECK(jsonb_typeof(required_documents)='array'
  AND jsonb_array_length(required_documents) BETWEEN 1 AND 20),
 medical boolean NOT NULL,
 incident_date date NOT NULL,
 -- Coarse place only (town or province), never an address or coordinates.
 incident_place text NOT NULL CHECK(length(btrim(incident_place)) BETWEEN 2 AND 60),
 amount_claimed_minor bigint NOT NULL CHECK(amount_claimed_minor BETWEEN 1 AND 100000000000),
 currency text NOT NULL CHECK(currency IN ('LAK','USD')),
 -- Synthetic payout account, masked: bank name and last four digits only. A full account
 -- number is never sent to or stored by eTravel.
 payout_bank text NOT NULL CHECK(length(btrim(payout_bank)) BETWEEN 2 AND 80),
 payout_last4 text NOT NULL CHECK(payout_last4 ~ '^[0-9]{4}$'),
 source text NOT NULL DEFAULT 'traveller' CHECK(source IN ('traveller','hospital_billed')),
 -- Guarantee of payment (ADR-042, migration 036, built in parallel) links hospital-billed
 -- claims here later. No foreign key on purpose, so the migrations apply in either order.
 gop_id uuid,
 request_status text NOT NULL DEFAULT 'draft' CHECK(request_status IN
  ('draft','submitted','needs_info','resubmitted','closed','withdrawn')),
 decision_status text NOT NULL DEFAULT 'pending' CHECK(decision_status IN
  ('pending','approved','partially_approved','declined')),
 money_status text NOT NULL DEFAULT 'not_started' CHECK(money_status IN
  ('not_started','payout_queued_synthetic','paid_synthetic','failed_synthetic')),
 approved_amount_minor bigint,
 revision integer NOT NULL DEFAULT 1,
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 submitted_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,tenant_id) REFERENCES cases(id,tenant_id),
 CHECK(source<>'traveller' OR (case_id IS NOT NULL AND owner_id IS NOT NULL)),
 -- Money never moves before an approval.
 CHECK(money_status='not_started' OR decision_status IN ('approved','partially_approved')),
 CHECK((decision_status IN ('approved','partially_approved')) = (approved_amount_minor IS NOT NULL)),
 CHECK(approved_amount_minor IS NULL OR approved_amount_minor BETWEEN 1 AND amount_claimed_minor),
 CHECK(decision_status<>'approved' OR approved_amount_minor=amount_claimed_minor),
 CHECK(decision_status<>'partially_approved' OR approved_amount_minor<amount_claimed_minor),
 CHECK(request_status NOT IN ('draft','withdrawn') OR decision_status='pending'),
 CHECK((request_status='draft') = (submitted_at IS NULL))
);
CREATE INDEX claims_owner ON claims(tenant_id,owner_id,updated_at DESC);
CREATE INDEX claims_insurer_queue ON claims(insurer_tenant_id,request_status,updated_at);
CREATE INDEX claims_gop ON claims(gop_id) WHERE gop_id IS NOT NULL;

-- Sensitive medical detail, sealed by the API (AES-256-GCM, claim id as associated data).
CREATE TABLE claim_medical (
 claim_id uuid PRIMARY KEY REFERENCES claims(id),
 summary_cipher text NOT NULL CHECK(length(summary_cipher) BETWEEN 1 AND 8000),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE claim_documents (
 id uuid PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES claims(id),
 document text NOT NULL CHECK(length(document) BETWEEN 2 AND 120),
 -- The ADR-023 upload when that boundary is on; NULL means metadata only (no bytes held).
 upload_id uuid REFERENCES uploads(id),
 media_type text NOT NULL CHECK(media_type IN ('application/pdf','image/jpeg','image/png')),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 10485760),
 added_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(claim_id,upload_id)
);
CREATE INDEX claim_documents_claim ON claim_documents(claim_id,created_at);
CREATE TRIGGER claim_documents_immutable BEFORE UPDATE OR DELETE ON claim_documents
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Needs-info requests from the insurer and the traveller's replies, sealed by the API.
-- The API refuses identity-like and clinical wording here (medical detail has its own place).
CREATE TABLE claim_messages (
 id uuid PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES claims(id),
 side text NOT NULL CHECK(side IN ('insurer','traveller')),
 kind text NOT NULL CHECK(kind IN ('needs_info','reply')),
 body_cipher text NOT NULL CHECK(length(body_cipher) BETWEEN 1 AND 8000),
 author_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((side='insurer') = (kind='needs_info'))
);
CREATE INDEX claim_messages_claim ON claim_messages(claim_id,created_at);
CREATE TRIGGER claim_messages_immutable BEFORE UPDATE OR DELETE ON claim_messages
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Insurer decisions. Round 1 is the first decision; round 2 decides an appeal. A decision
-- carries a plain reason for the traveller (no clinical wording, checked by the API).
CREATE TABLE claim_decisions (
 id uuid PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES claims(id),
 insurer_tenant_id uuid NOT NULL REFERENCES organisations(id),
 round integer NOT NULL CHECK(round IN (1,2)),
 outcome text NOT NULL CHECK(outcome IN ('approved','partially_approved','declined')),
 approved_amount_minor bigint CHECK(approved_amount_minor IS NULL OR approved_amount_minor > 0),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 500),
 decider_kind text NOT NULL CHECK(decider_kind IN ('medical_reviewer','claims_handler')),
 decided_by uuid NOT NULL REFERENCES users(id),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((outcome='declined') = (approved_amount_minor IS NULL)),
 UNIQUE(claim_id,round)
);
CREATE TRIGGER claim_decisions_immutable BEFORE UPDATE OR DELETE ON claim_decisions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- One appeal per decision (UNIQUE), filed by the traveller on a declined or partial round-1
-- decision before any money moved. The appeal decision is final in this release.
CREATE TABLE claim_appeals (
 id uuid PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES claims(id),
 decision_id uuid NOT NULL UNIQUE REFERENCES claim_decisions(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 filed_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER claim_appeals_immutable BEFORE UPDATE OR DELETE ON claim_appeals
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Timeline and audit evidence: track and status only, never text, amounts or medical data.
-- Written only by the SECURITY DEFINER triggers below (no runtime INSERT or EXECUTE grant).
CREATE TABLE claim_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 claim_id uuid NOT NULL REFERENCES claims(id),
 track text NOT NULL CHECK(track IN ('request','decision','money','appeal','document')),
 status text NOT NULL CHECK(status ~ '^[a-z_]{2,40}$'),
 actor_id uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX claim_events_claim ON claim_events(claim_id,created_at);
CREATE TRIGGER claim_events_immutable BEFORE UPDATE OR DELETE ON claim_events
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

CREATE FUNCTION claim_event(claim uuid, track text, status text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.claim_events(claim_id,track,status,actor_id)
 VALUES(claim,track,status,nullif(current_setting('app.user_id',true),'')::uuid) $$;
REVOKE ALL ON FUNCTION claim_event(uuid,text,text) FROM PUBLIC;

-- Who may change what. Runs as the caller, so RLS still limits what it can see.
CREATE FUNCTION claim_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor text := current_setting('app.user_id',true);
 is_owner boolean := OLD.owner_id IS NOT NULL AND OLD.owner_id::text=actor
  AND OLD.tenant_id::text=current_setting('app.tenant_id',true);
 is_insurer boolean := actor_is_insurer_of(OLD.insurer_tenant_id);
 latest record;
BEGIN
 IF (NEW.id,NEW.reference,NEW.tenant_id,NEW.case_id,NEW.owner_id,NEW.traveller_index,
     NEW.insured_label,NEW.insurer_tenant_id,NEW.insurer_id,NEW.case_reference,NEW.claim_type,
     NEW.claim_type_label,NEW.claim_types_version_id,NEW.required_documents,NEW.medical,
     NEW.source,NEW.gop_id,NEW.currency,NEW.synthetic,NEW.created_at)
    IS DISTINCT FROM
    (OLD.id,OLD.reference,OLD.tenant_id,OLD.case_id,OLD.owner_id,OLD.traveller_index,
     OLD.insured_label,OLD.insurer_tenant_id,OLD.insurer_id,OLD.case_reference,OLD.claim_type,
     OLD.claim_type_label,OLD.claim_types_version_id,OLD.required_documents,OLD.medical,
     OLD.source,OLD.gop_id,OLD.currency,OLD.synthetic,OLD.created_at) THEN
  RAISE EXCEPTION 'Claim identity is immutable';
 END IF;
 -- Facts: only the traveller, only while the claim is a draft.
 IF (NEW.incident_date,NEW.incident_place,NEW.amount_claimed_minor,NEW.payout_bank,NEW.payout_last4)
    IS DISTINCT FROM
    (OLD.incident_date,OLD.incident_place,OLD.amount_claimed_minor,OLD.payout_bank,OLD.payout_last4)
    AND NOT (is_owner AND OLD.request_status='draft') THEN
  RAISE EXCEPTION 'Only the traveller edits a draft claim';
 END IF;

 -- Decision track.
 IF NEW.decision_status IS DISTINCT FROM OLD.decision_status
    OR NEW.approved_amount_minor IS DISTINCT FROM OLD.approved_amount_minor THEN
  SELECT d.* INTO latest FROM claim_decisions d WHERE d.claim_id=OLD.id ORDER BY d.round DESC LIMIT 1;
  IF OLD.decision_status='pending' AND NEW.decision_status<>'pending' THEN
   IF NOT is_insurer OR OLD.request_status NOT IN ('submitted','resubmitted')
      OR latest IS NULL OR latest.decided_by::text<>actor OR latest.outcome<>NEW.decision_status
      OR latest.approved_amount_minor IS DISTINCT FROM NEW.approved_amount_minor
      OR EXISTS(SELECT 1 FROM claim_decisions d WHERE d.claim_id=OLD.id AND d.round>latest.round)
      OR (latest.round=2) <> EXISTS(SELECT 1 FROM claim_appeals a JOIN claim_decisions d
          ON d.id=a.decision_id WHERE a.claim_id=OLD.id AND d.round=1) THEN
    RAISE EXCEPTION 'An insurer decision needs its recorded decision';
   END IF;
  ELSIF OLD.decision_status IN ('declined','partially_approved') AND NEW.decision_status='pending' THEN
   -- Appeal: the traveller reopens review of the latest decision they appealed.
   IF NOT is_owner OR NEW.approved_amount_minor IS NOT NULL OR OLD.money_status<>'not_started'
      OR latest IS NULL OR latest.round<>1
      OR NOT EXISTS(SELECT 1 FROM claim_appeals a WHERE a.decision_id=latest.id) THEN
    RAISE EXCEPTION 'Only a filed appeal reopens a claim decision';
   END IF;
  ELSE
   RAISE EXCEPTION 'Claim decision % cannot become %', OLD.decision_status, NEW.decision_status;
  END IF;
 END IF;

 -- Request track.
 IF NEW.request_status<>OLD.request_status THEN
  IF is_owner AND (
     (OLD.request_status='draft' AND NEW.request_status='submitted')
     OR (OLD.request_status='needs_info' AND NEW.request_status='resubmitted')) THEN
   -- Every required document must be attached before the insurer sees the claim.
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(OLD.required_documents) r(doc)
      WHERE NOT EXISTS(SELECT 1 FROM claim_documents x WHERE x.claim_id=OLD.id AND x.document=r.doc)) THEN
    RAISE EXCEPTION 'Required claim documents are missing';
   END IF;
   IF NEW.request_status='submitted' THEN NEW.submitted_at := now(); END IF;
  ELSIF is_owner AND NEW.request_status='withdrawn'
     AND OLD.request_status IN ('draft','submitted','needs_info','resubmitted')
     AND NEW.decision_status='pending' AND OLD.decision_status='pending' THEN
   IF OLD.request_status='draft' THEN
    RAISE EXCEPTION 'A draft claim is discarded, not withdrawn';
   END IF;
  ELSIF is_owner AND NEW.request_status='resubmitted' AND NEW.decision_status='pending'
     AND OLD.decision_status IN ('declined','partially_approved')
     AND OLD.request_status IN ('submitted','resubmitted','closed') THEN
   NULL; -- appeal, checked above
  ELSIF is_insurer AND OLD.request_status IN ('submitted','resubmitted')
     AND NEW.request_status='needs_info' AND OLD.decision_status='pending' THEN
   NULL;
  ELSIF is_insurer AND NEW.request_status='closed'
     AND OLD.request_status IN ('submitted','resubmitted')
     AND (NEW.decision_status='declined' OR NEW.money_status='paid_synthetic') THEN
   NULL;
  ELSE
   RAISE EXCEPTION 'Claim request % cannot become %', OLD.request_status, NEW.request_status;
  END IF;
 END IF;

 -- Money track (synthetic): insurer only, after an approval (also a table CHECK).
 IF NEW.money_status<>OLD.money_status THEN
  IF NOT is_insurer OR (OLD.money_status,NEW.money_status) NOT IN (
     ('not_started','payout_queued_synthetic'),
     ('payout_queued_synthetic','paid_synthetic'),
     ('payout_queued_synthetic','failed_synthetic'),
     ('failed_synthetic','payout_queued_synthetic')) THEN
   RAISE EXCEPTION 'Claim money % cannot become %', OLD.money_status, NEW.money_status;
  END IF;
  IF NEW.decision_status NOT IN ('approved','partially_approved') THEN
   RAISE EXCEPTION 'Claim money cannot move before an approval';
  END IF;
 END IF;
 NEW.revision := OLD.revision + 1;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER claims_guard BEFORE UPDATE ON claims FOR EACH ROW EXECUTE FUNCTION claim_guard();
CREATE TRIGGER claims_no_delete BEFORE DELETE ON claims
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

CREATE FUNCTION claim_track_events() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM claim_event(NEW.id,'request',NEW.request_status);
  RETURN NULL;
 END IF;
 IF NEW.request_status<>OLD.request_status THEN
  PERFORM claim_event(NEW.id,'request',NEW.request_status);
 END IF;
 IF NEW.decision_status<>OLD.decision_status THEN
  PERFORM claim_event(NEW.id,'decision',NEW.decision_status);
 END IF;
 IF NEW.money_status<>OLD.money_status THEN
  PERFORM claim_event(NEW.id,'money',NEW.money_status);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER claims_events AFTER INSERT OR UPDATE ON claims
 FOR EACH ROW EXECUTE FUNCTION claim_track_events();

CREATE FUNCTION claim_child_events() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_TABLE_NAME='claim_documents' THEN
  PERFORM claim_event(NEW.claim_id,'document','added');
 ELSIF TG_TABLE_NAME='claim_appeals' THEN
  PERFORM claim_event(NEW.claim_id,'appeal','filed');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER claim_documents_events AFTER INSERT ON claim_documents
 FOR EACH ROW EXECUTE FUNCTION claim_child_events();
CREATE TRIGGER claim_appeals_events AFTER INSERT ON claim_appeals
 FOR EACH ROW EXECUTE FUNCTION claim_child_events();

-- Decision rules the API repeats: the deciding insurer member's capability is recorded as
-- it is; a medical claim needs a medical reviewer; an appeal decision needs a filed appeal
-- and a different member from the first decision.
CREATE FUNCTION claim_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 c record;
 first record;
 reviewer boolean := actor_is_medical_reviewer(NEW.insurer_tenant_id);
BEGIN
 SELECT * INTO c FROM claims WHERE id=NEW.claim_id;
 IF c IS NULL OR c.insurer_tenant_id<>NEW.insurer_tenant_id
    OR c.request_status NOT IN ('submitted','resubmitted') OR c.decision_status<>'pending' THEN
  RAISE EXCEPTION 'This claim is not awaiting a decision';
 END IF;
 IF (NEW.decider_kind='medical_reviewer') <> reviewer THEN
  RAISE EXCEPTION 'Decider kind must match the member capability';
 END IF;
 IF c.medical AND NOT reviewer THEN
  RAISE EXCEPTION 'A medical claim needs a medical reviewer';
 END IF;
 IF NEW.outcome='approved' AND NEW.approved_amount_minor<>c.amount_claimed_minor
    OR NEW.outcome='partially_approved' AND NEW.approved_amount_minor>=c.amount_claimed_minor THEN
  RAISE EXCEPTION 'Approved amount does not match the outcome';
 END IF;
 IF NEW.round=2 THEN
  SELECT d.* INTO first FROM claim_decisions d WHERE d.claim_id=NEW.claim_id AND d.round=1;
  IF first IS NULL OR NOT EXISTS(SELECT 1 FROM claim_appeals a WHERE a.decision_id=first.id) THEN
   RAISE EXCEPTION 'An appeal decision needs a filed appeal';
  END IF;
  IF first.decided_by=NEW.decided_by THEN
   RAISE EXCEPTION 'An appeal is decided by a different reviewer';
  END IF;
 ELSIF EXISTS(SELECT 1 FROM claim_decisions d WHERE d.claim_id=NEW.claim_id) THEN
  RAISE EXCEPTION 'This claim already has its first decision';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER claim_decisions_guard BEFORE INSERT ON claim_decisions
 FOR EACH ROW EXECUTE FUNCTION claim_decision_guard();

CREATE FUNCTION claim_appeal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d record;
BEGIN
 SELECT x.* INTO d FROM claim_decisions x WHERE x.id=NEW.decision_id AND x.claim_id=NEW.claim_id;
 IF d IS NULL OR d.round<>1 OR d.outcome NOT IN ('declined','partially_approved')
    OR NOT EXISTS(SELECT 1 FROM claims c WHERE c.id=NEW.claim_id AND c.money_status='not_started'
     AND c.decision_status=d.outcome) THEN
  RAISE EXCEPTION 'Only a declined or partial first decision can be appealed before payout';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER claim_appeals_guard BEFORE INSERT ON claim_appeals
 FOR EACH ROW EXECUTE FUNCTION claim_appeal_guard();

-- Row access. The traveller who filed reads their claims in their own tenant; members of the
-- claim's insurer tenant read submitted claims (never drafts). Nobody else: agencies,
-- hospitals, border, government and eTravel operations roles read nothing here.
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY claims_read ON claims FOR SELECT USING(
 (tenant_id::text=current_setting('app.tenant_id',true)
  AND owner_id::text=current_setting('app.user_id',true))
 OR (request_status<>'draft' AND actor_is_insurer_of(insurer_tenant_id)));
CREATE POLICY claims_insert ON claims FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true)
 AND owner_id::text=current_setting('app.user_id',true)
 AND source='traveller' AND request_status='draft' AND decision_status='pending'
 AND money_status='not_started'
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=claims.owner_id
  AND m.tenant_id=claims.tenant_id AND m.active AND m.role='customer')
 -- A case of theirs whose current version has a successful (synthetic) payment with this insurer.
 AND EXISTS(SELECT 1 FROM cases c JOIN payments p ON p.snapshot_id=c.current_snapshot
  JOIN quotes q ON q.id=p.quote_id
  WHERE c.id=claims.case_id AND c.reference=claims.case_reference
   AND p.status='SIMULATED_SUCCEEDED' AND q.insurer_id=claims.insurer_id));
CREATE POLICY claims_update ON claims FOR UPDATE USING(
 (tenant_id::text=current_setting('app.tenant_id',true)
  AND owner_id::text=current_setting('app.user_id',true))
 OR (request_status<>'draft' AND actor_is_insurer_of(insurer_tenant_id)))
 WITH CHECK(true);
GRANT SELECT ON claims TO etravel_runtime;
GRANT INSERT(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,
 insurer_tenant_id,insurer_id,case_reference,claim_type,claim_type_label,claim_types_version_id,
 required_documents,medical,incident_date,incident_place,amount_claimed_minor,currency,
 payout_bank,payout_last4) ON claims TO etravel_runtime;
GRANT UPDATE(incident_date,incident_place,amount_claimed_minor,payout_bank,payout_last4,
 request_status,decision_status,money_status,approved_amount_minor) ON claims TO etravel_runtime;

-- Medical detail: the filing traveller, and medical reviewers of the claim's insurer.
-- Claims handlers (insurer members without the capability) read nothing here.
ALTER TABLE claim_medical ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_medical_read ON claim_medical FOR SELECT USING(EXISTS(
 SELECT 1 FROM claims c WHERE c.id=claim_medical.claim_id AND (
  (c.tenant_id::text=current_setting('app.tenant_id',true)
   AND c.owner_id::text=current_setting('app.user_id',true))
  OR actor_is_medical_reviewer(c.insurer_tenant_id))));
CREATE POLICY claim_medical_insert ON claim_medical FOR INSERT WITH CHECK(EXISTS(
 SELECT 1 FROM claims c WHERE c.id=claim_medical.claim_id
  AND c.tenant_id::text=current_setting('app.tenant_id',true)
  AND c.owner_id::text=current_setting('app.user_id',true)
  AND c.request_status IN ('draft','needs_info')));
CREATE POLICY claim_medical_update ON claim_medical FOR UPDATE USING(EXISTS(
 SELECT 1 FROM claims c WHERE c.id=claim_medical.claim_id
  AND c.tenant_id::text=current_setting('app.tenant_id',true)
  AND c.owner_id::text=current_setting('app.user_id',true)
  AND c.request_status IN ('draft','needs_info')));
GRANT SELECT,INSERT(claim_id,summary_cipher),UPDATE(summary_cipher,updated_at)
 ON claim_medical TO etravel_runtime;

-- Children are readable by whoever reads the claim (claims RLS applies in the subquery).
ALTER TABLE claim_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_documents_read ON claim_documents FOR SELECT USING(
 EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_documents.claim_id));
CREATE POLICY claim_documents_insert ON claim_documents FOR INSERT WITH CHECK(
 added_by::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_documents.claim_id
  AND c.owner_id::text=current_setting('app.user_id',true)
  AND c.tenant_id::text=current_setting('app.tenant_id',true)
  AND c.request_status IN ('draft','needs_info')
  AND claim_documents.document IN (SELECT jsonb_array_elements_text(c.required_documents)))
 AND (upload_id IS NULL OR EXISTS(SELECT 1 FROM uploads u, claims c
  WHERE u.id=claim_documents.upload_id AND c.id=claim_documents.claim_id
   AND u.uploaded_by::text=current_setting('app.user_id',true) AND u.deleted_at IS NULL
   AND u.case_id=c.case_id AND u.media_type=claim_documents.media_type
   AND u.byte_size=claim_documents.byte_size)));
GRANT SELECT,INSERT(id,claim_id,document,upload_id,media_type,byte_size,added_by)
 ON claim_documents TO etravel_runtime;

ALTER TABLE claim_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_messages_read ON claim_messages FOR SELECT USING(
 EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_messages.claim_id));
CREATE POLICY claim_messages_insert ON claim_messages FOR INSERT WITH CHECK(
 author_id::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_messages.claim_id AND (
  (claim_messages.side='traveller' AND c.owner_id::text=current_setting('app.user_id',true)
   AND c.tenant_id::text=current_setting('app.tenant_id',true))
  OR (claim_messages.side='insurer' AND actor_is_insurer_of(c.insurer_tenant_id)))));
GRANT SELECT,INSERT(id,claim_id,side,kind,body_cipher,author_id)
 ON claim_messages TO etravel_runtime;

ALTER TABLE claim_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_decisions_read ON claim_decisions FOR SELECT USING(
 EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_decisions.claim_id));
CREATE POLICY claim_decisions_insert ON claim_decisions FOR INSERT WITH CHECK(
 decided_by::text=current_setting('app.user_id',true)
 AND actor_is_insurer_of(insurer_tenant_id));
GRANT SELECT,INSERT(id,claim_id,insurer_tenant_id,round,outcome,approved_amount_minor,reason,
 decider_kind,decided_by) ON claim_decisions TO etravel_runtime;

ALTER TABLE claim_appeals ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_appeals_read ON claim_appeals FOR SELECT USING(
 EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_appeals.claim_id));
CREATE POLICY claim_appeals_insert ON claim_appeals FOR INSERT WITH CHECK(
 filed_by::text=current_setting('app.user_id',true)
 AND EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_appeals.claim_id
  AND c.owner_id::text=current_setting('app.user_id',true)
  AND c.tenant_id::text=current_setting('app.tenant_id',true)));
GRANT SELECT,INSERT(id,claim_id,decision_id,reason,filed_by) ON claim_appeals TO etravel_runtime;

ALTER TABLE claim_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY claim_events_read ON claim_events FOR SELECT USING(
 EXISTS(SELECT 1 FROM claims c WHERE c.id=claim_events.claim_id));
GRANT SELECT ON claim_events TO etravel_runtime;
