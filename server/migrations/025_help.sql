-- Phase 1 step 8: help centre, contact requests and the public QR verify view (ADR-031).
--
-- 1. support_requests: one message from a signed-in traveller to the pilot team. There is no
--    support desk, ticketing system or staff UI yet (Phase 3); rows are read by the pilot team
--    through the operations identity only. The message is free text that may carry personal
--    data, so it is stored encrypted by the API (AES-256-GCM, tenant:id as associated data),
--    never in plain text. No attachments.
CREATE TABLE support_requests (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 user_id uuid NOT NULL REFERENCES users(id),
 topic text NOT NULL CHECK(topic IN (
  'buying','payment','wallet','sos','hospitals','family_claims','privacy','other')),
 -- Ciphertext of a 10..2000 character message (length checked by the API before sealing).
 message_cipher text NOT NULL CHECK(length(message_cipher) BETWEEN 20 AND 12000),
 -- A system case reference the traveller typed (ET-…), never a document number.
 case_reference text CHECK(case_reference ~ '^ET-[A-Z0-9-]{1,40}$'),
 reply_channel text NOT NULL CHECK(reply_channel IN ('email','phone','either')),
 -- Only RECEIVED exists until a staffed desk and its workflow are decided (Phase 3).
 status text NOT NULL DEFAULT 'RECEIVED' CHECK(status IN ('RECEIVED')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_requests_owner ON support_requests(user_id,tenant_id,created_at DESC);
CREATE TRIGGER support_requests_immutable BEFORE UPDATE OR DELETE ON support_requests
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- The sender reads and writes only their own rows in the selected tenant. No staff policy:
-- the pilot team has no in-app access until a support desk role exists.
ALTER TABLE support_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY support_requests_own_read ON support_requests FOR SELECT USING(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
CREATE POLICY support_requests_own_insert ON support_requests FOR INSERT WITH CHECK(
 user_id::text=current_setting('app.user_id',true)
 AND tenant_id::text=current_setting('app.tenant_id',true));
-- No UPDATE or DELETE; the status and creation time are set by the database.
GRANT SELECT ON support_requests TO etravel_runtime;
GRANT INSERT(id,tenant_id,user_id,topic,message_cipher,case_reference,reply_channel)
 ON support_requests TO etravel_runtime;

-- 2. Public QR verify. A signed-out visitor holds only the 256-bit token from the QR. The
--    runtime role cannot see a handle without a tenant context, so this helper answers one
--    question: for the SHA-256 hash of a token, which tenant and case owner hold it. It is an
--    exact match on the unique token_hash index (no prefix or range search), returns at most
--    one row and nothing else. The API then reads that one case under the owner's RLS
--    context in a read-only transaction and returns a masked view (ADR-031).
CREATE FUNCTION public_verification_scope(p_token_hash text)
 RETURNS TABLE(tenant_id uuid, owner_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.tenant_id,c.owner_id FROM public.verification_handles h
  JOIN public.cases c ON c.id=h.case_id AND c.tenant_id=h.tenant_id
  WHERE p_token_hash ~ '^[0-9a-f]{64}$' AND h.token_hash=p_token_hash
  LIMIT 1 $$;
REVOKE ALL ON FUNCTION public_verification_scope(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_verification_scope(text) TO etravel_runtime;

-- Ships dark (ADR-021). Evaluated for the tenant that holds the handle: while it is off the
-- public endpoint answers exactly as for an unknown reference. Signed-in verification is
-- unchanged whatever the flag says.
INSERT INTO feature_flags(key,description) VALUES
 ('traveller.public-verify','Signed-out public QR verify view with masked traveller data (ADR-031, Phase 1).');
