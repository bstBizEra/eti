-- Phase 3 step 6: finance screens (ADR-044). Ships dark behind `finance.console` (ADR-021).
-- EVERYTHING HERE IS SYNTHETIC. The settlement file is a demonstration file for the payment
-- simulator (ADR-027); no bank, payment provider, insurer or agency account is read or paid.
-- "Settled" and "paid" statement states are simulator states, never a transfer.
--
-- Access: active `finance` and `admin` members of an eTravel operations organisation read
-- everything here in their own operations tenant; only `finance` imports, drafts, voids and
-- marks settled; a draft is approved by a DIFFERENT finance or admin member (four-eyes).
-- Outside operations: an insurer reads only its own approved settlement statements and an
-- agency (tour operator preparer/submitter) only its own approved commission statements.
-- Staff, customers, hospitals, border, government and other tenants read nothing.
INSERT INTO feature_flags(key,description) VALUES
 ('finance.console','Finance screens: synthetic reconciliation, ledger, insurer settlement and agency commission statements (ADR-044). No real money moves.');

-- 'finance' or 'admin' when the selected membership is that operations role; NULL otherwise.
CREATE FUNCTION actor_finance_role() RETURNS text
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT r FROM (SELECT public.actor_operations_role() AS r) x WHERE r IN ('finance','admin') $$;
GRANT EXECUTE ON FUNCTION actor_finance_role() TO etravel_runtime;

-- The simulator reference of a desk payment that has no attempts (ADR-027 legacy path).
CREATE FUNCTION finance_legacy_reference(p_payment uuid) RETURNS text
 LANGUAGE sql IMMUTABLE AS $$
 SELECT 'DEMO-' || upper(substr(replace(p_payment::text,'-',''),1,8)) || '-00' $$;
GRANT EXECUTE ON FUNCTION finance_legacy_reference(uuid) TO etravel_runtime;

-- ---------------------------------------------------------------------------------------
-- Reconciliation: one import per uploaded or pasted synthetic settlement file. Imports,
-- lines and exceptions are immutable facts; only an exception's resolution moves, once.
-- ---------------------------------------------------------------------------------------
CREATE TABLE finance_settlement_imports (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 reference text NOT NULL UNIQUE CHECK(reference ~ '^REC-[0-9A-F]{8}$'),
 provider text NOT NULL DEFAULT 'demo-simulator' CHECK(provider='demo-simulator'),
 source text NOT NULL CHECK(source IN ('upload','paste')),
 file_name text CHECK(file_name IS NULL OR file_name ~ '^[A-Za-z0-9 ._()-]{1,120}$'),
 file_sha256 text NOT NULL CHECK(file_sha256 ~ '^[0-9a-f]{64}$'),
 line_count integer NOT NULL CHECK(line_count BETWEEN 1 AND 2000),
 matched_count integer NOT NULL CHECK(matched_count >= 0),
 unmatched_count integer NOT NULL CHECK(unmatched_count >= 0),
 mismatch_count integer NOT NULL CHECK(mismatch_count >= 0),
 duplicate_count integer NOT NULL CHECK(duplicate_count >= 0),
 imported_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 UNIQUE(id,tenant_id),
 CHECK(matched_count+unmatched_count+mismatch_count+duplicate_count = line_count)
);
CREATE INDEX finance_settlement_imports_tenant ON finance_settlement_imports(tenant_id,created_at DESC);

CREATE TABLE finance_settlement_lines (
 id uuid PRIMARY KEY,
 import_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 line_no integer NOT NULL CHECK(line_no BETWEEN 1 AND 2000),
 provider_reference text NOT NULL CHECK(provider_reference ~ '^DEMO-[0-9A-F]{8}-[0-9]{2}$'),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000000),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 paid_at timestamptz NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('matched','unmatched','amount_mismatch','duplicate')),
 -- The recorded synthetic payment the line matched; NULL when unmatched.
 payment_id uuid REFERENCES payments(id),
 case_reference text CHECK(case_reference IS NULL OR length(case_reference) BETWEEN 1 AND 40),
 recorded_amount_minor bigint,
 recorded_currency text,
 FOREIGN KEY(import_id,tenant_id) REFERENCES finance_settlement_imports(id,tenant_id),
 UNIQUE(import_id,line_no),
 UNIQUE(id,tenant_id),
 CHECK((outcome='unmatched') = (payment_id IS NULL)),
 CHECK((payment_id IS NULL) = (recorded_amount_minor IS NULL)),
 CHECK((payment_id IS NULL) = (recorded_currency IS NULL)),
 CHECK(outcome<>'matched' OR (amount_minor=recorded_amount_minor AND currency=recorded_currency)),
 CHECK(outcome<>'amount_mismatch'
  OR amount_minor<>recorded_amount_minor OR currency<>recorded_currency)
);
CREATE INDEX finance_settlement_lines_reference ON finance_settlement_lines(tenant_id,provider_reference)
 WHERE payment_id IS NOT NULL;

-- A duplicate capture (the same capture reported twice, or a second capture for a quote whose
-- payment already succeeded). Recorded as an exception, not an ADR-040 refund request: that
-- track needs an insurer decision on premium and allows one open request per case (ADR-044).
CREATE TABLE finance_exceptions (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 reference text NOT NULL UNIQUE CHECK(reference ~ '^FEX-[0-9A-F]{8}$'),
 kind text NOT NULL CHECK(kind='duplicate_payment'),
 line_id uuid NOT NULL UNIQUE,
 payment_id uuid NOT NULL REFERENCES payments(id),
 case_reference text CHECK(case_reference IS NULL OR length(case_reference) BETWEEN 1 AND 40),
 amount_minor bigint NOT NULL CHECK(amount_minor > 0),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
 -- refund_pending_provider: a refund of the duplicate is needed, and waits for a payment
 -- provider refund API (PENDING); nothing is refunded here.
 resolution text CHECK(resolution IS NULL OR resolution IN ('refund_pending_provider','not_a_duplicate')),
 resolved_by uuid REFERENCES users(id),
 resolved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 FOREIGN KEY(line_id,tenant_id) REFERENCES finance_settlement_lines(id,tenant_id),
 CHECK((status='open') = (resolution IS NULL)),
 CHECK((status='open') = (resolved_by IS NULL))
);
CREATE INDEX finance_exceptions_queue ON finance_exceptions(tenant_id,status,created_at DESC);

CREATE FUNCTION finance_exception_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.reference,NEW.kind,NEW.line_id,NEW.payment_id,NEW.case_reference,
     NEW.amount_minor,NEW.currency,NEW.created_at,NEW.synthetic)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.reference,OLD.kind,OLD.line_id,OLD.payment_id,OLD.case_reference,
     OLD.amount_minor,OLD.currency,OLD.created_at,OLD.synthetic) THEN
  RAISE EXCEPTION 'Finance exception facts are immutable';
 END IF;
 IF OLD.status<>'open' THEN
  RAISE EXCEPTION 'A finance exception is resolved once';
 END IF;
 IF public.actor_operations_role() IS DISTINCT FROM 'finance'
    OR NEW.resolved_by::text IS DISTINCT FROM current_setting('app.user_id',true) THEN
  RAISE EXCEPTION 'Only operations finance resolves a finance exception';
 END IF;
 NEW.resolved_at := now();
 RETURN NEW;
END $$;
CREATE TRIGGER finance_exceptions_guard BEFORE UPDATE ON finance_exceptions
 FOR EACH ROW EXECUTE FUNCTION finance_exception_guard();
CREATE TRIGGER finance_exceptions_no_delete BEFORE DELETE ON finance_exceptions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER finance_settlement_imports_immutable BEFORE UPDATE OR DELETE ON finance_settlement_imports
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER finance_settlement_lines_immutable BEFORE UPDATE OR DELETE ON finance_settlement_lines
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- ---------------------------------------------------------------------------------------
-- Statements: insurer settlement (premiums - refunds = net due) and agency commission
-- (placeholder rate on premiums - refunds). draft -> approved_by_finance (a different
-- finance/admin member) -> marked_settled_synthetic (insurer) / marked_paid_synthetic
-- (agency); a draft may be voided. Totals, rate and lines are fixed when the draft is made.
-- ---------------------------------------------------------------------------------------
CREATE TABLE finance_statements (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organisations(id),
 reference text NOT NULL UNIQUE CHECK(reference ~ '^(STL|COM)-[0-9A-F]{8}$'),
 kind text NOT NULL CHECK(kind IN ('insurer_settlement','agency_commission')),
 party_tenant_id uuid NOT NULL REFERENCES organisations(id),
 party_name text NOT NULL CHECK(length(btrim(party_name)) BETWEEN 2 AND 160),
 insurer_id text CHECK(insurer_id IS NULL OR insurer_id ~ '^[a-z0-9-]{1,40}$'),
 period_start date NOT NULL,
 period_end date NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 premiums_minor bigint NOT NULL CHECK(premiums_minor >= 0),
 refunds_minor bigint NOT NULL CHECK(refunds_minor >= 0),
 rate_bps integer CHECK(rate_bps IS NULL OR rate_bps BETWEEN 0 AND 10000),
 rate_source text CHECK(rate_source IS NULL OR rate_source='placeholder_constant'),
 net_minor bigint NOT NULL,
 line_count integer NOT NULL CHECK(line_count BETWEEN 0 AND 5000),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved_by_finance',
  'marked_settled_synthetic','marked_paid_synthetic','void')),
 created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 approved_by uuid REFERENCES users(id),
 approved_at timestamptz,
 settled_by uuid REFERENCES users(id),
 settled_at timestamptz,
 voided_at timestamptz,
 settlement_reference text CHECK(settlement_reference IS NULL
  OR settlement_reference ~ '^SIM-(STL|COM)-[0-9A-F]{8}$'),
 synthetic boolean NOT NULL DEFAULT true CHECK(synthetic),
 UNIQUE(id,tenant_id),
 CHECK(period_end >= period_start AND period_end - period_start < 92),
 CHECK((kind='insurer_settlement') = (insurer_id IS NOT NULL)),
 CHECK((kind='agency_commission') = (rate_bps IS NOT NULL)),
 CHECK((rate_bps IS NULL) = (rate_source IS NULL)),
 CHECK(kind<>'insurer_settlement' OR net_minor = premiums_minor - refunds_minor),
 CHECK(kind<>'agency_commission'
  OR net_minor = floor((premiums_minor - refunds_minor)::numeric * rate_bps / 10000)),
 CHECK(status<>'marked_settled_synthetic' OR kind='insurer_settlement'),
 CHECK(status<>'marked_paid_synthetic' OR kind='agency_commission'),
 -- Four-eyes: the approver is never the person who drafted the statement.
 CHECK(approved_by IS NULL OR approved_by<>created_by),
 CHECK((status IN ('draft','void')) = (approved_by IS NULL)),
 CHECK((status IN ('marked_settled_synthetic','marked_paid_synthetic')) = (settled_by IS NOT NULL)),
 CHECK((settled_by IS NULL) = (settlement_reference IS NULL)),
 CHECK((status='void') = (voided_at IS NOT NULL))
);
-- One live statement per party, period and currency.
CREATE UNIQUE INDEX finance_statements_one_live ON finance_statements(
 kind,party_tenant_id,coalesce(insurer_id,''),period_start,period_end,currency) WHERE status<>'void';
CREATE INDEX finance_statements_tenant ON finance_statements(tenant_id,created_at DESC);
CREATE INDEX finance_statements_party ON finance_statements(party_tenant_id,kind,created_at DESC)
 WHERE status NOT IN ('draft','void');

CREATE TABLE finance_statement_lines (
 id uuid PRIMARY KEY,
 statement_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 line_kind text NOT NULL CHECK(line_kind IN ('premium','refund')),
 -- Payment id (premium) or refund request id (refund); references only, no personal data.
 source_id uuid NOT NULL,
 source_reference text NOT NULL CHECK(source_reference ~ '^(DEMO-[0-9A-F]{8}-[0-9]{2}|RFD-[0-9A-F]{8})$'),
 case_reference text NOT NULL CHECK(length(case_reference) BETWEEN 1 AND 40),
 occurred_at timestamptz NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor > 0),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 FOREIGN KEY(statement_id,tenant_id) REFERENCES finance_statements(id,tenant_id),
 UNIQUE(statement_id,line_kind,source_id)
);
CREATE INDEX finance_statement_lines_statement ON finance_statement_lines(statement_id,occurred_at);

-- Lines are added only in the transaction that drafts their statement, so a statement's
-- lines never change afterwards (and therefore never after approval).
CREATE FUNCTION finance_statement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.finance_statements s WHERE s.id=NEW.statement_id
   AND s.status='draft' AND s.created_at=now()) THEN
  RAISE EXCEPTION 'Statement lines are fixed when the statement is drafted';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_statement_lines_insert BEFORE INSERT ON finance_statement_lines
 FOR EACH ROW EXECUTE FUNCTION finance_statement_line_guard();
CREATE TRIGGER finance_statement_lines_immutable BEFORE UPDATE OR DELETE ON finance_statement_lines
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

CREATE FUNCTION finance_statement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor text := current_setting('app.user_id',true);
 role text := public.actor_operations_role();
 sums record;
BEGIN
 IF (NEW.id,NEW.tenant_id,NEW.reference,NEW.kind,NEW.party_tenant_id,NEW.party_name,NEW.insurer_id,
     NEW.period_start,NEW.period_end,NEW.currency,NEW.premiums_minor,NEW.refunds_minor,NEW.rate_bps,
     NEW.rate_source,NEW.net_minor,NEW.line_count,NEW.created_by,NEW.created_at,NEW.synthetic)
    IS DISTINCT FROM
    (OLD.id,OLD.tenant_id,OLD.reference,OLD.kind,OLD.party_tenant_id,OLD.party_name,OLD.insurer_id,
     OLD.period_start,OLD.period_end,OLD.currency,OLD.premiums_minor,OLD.refunds_minor,OLD.rate_bps,
     OLD.rate_source,OLD.net_minor,OLD.line_count,OLD.created_by,OLD.created_at,OLD.synthetic) THEN
  RAISE EXCEPTION 'Statement facts are immutable';
 END IF;
 IF OLD.status='draft' AND NEW.status='approved_by_finance' THEN
  IF role NOT IN ('finance','admin') OR NEW.approved_by::text IS DISTINCT FROM actor
     OR NEW.approved_by=OLD.created_by THEN
   RAISE EXCEPTION 'A different finance or admin member approves a statement';
  END IF;
  SELECT count(*) AS n,
   coalesce(sum(amount_minor) FILTER (WHERE line_kind='premium'),0) AS premiums,
   coalesce(sum(amount_minor) FILTER (WHERE line_kind='refund'),0) AS refunds
  INTO sums FROM public.finance_statement_lines WHERE statement_id=OLD.id;
  IF sums.n<>OLD.line_count OR sums.premiums<>OLD.premiums_minor OR sums.refunds<>OLD.refunds_minor THEN
   RAISE EXCEPTION 'Statement lines do not add up to its totals';
  END IF;
  NEW.approved_at := now();
 ELSIF OLD.status='draft' AND NEW.status='void' THEN
  IF role IS DISTINCT FROM 'finance' THEN
   RAISE EXCEPTION 'Only operations finance voids a draft statement';
  END IF;
  NEW.voided_at := now();
 ELSIF OLD.status='approved_by_finance'
   AND NEW.status IN ('marked_settled_synthetic','marked_paid_synthetic') THEN
  IF role IS DISTINCT FROM 'finance' OR NEW.settled_by::text IS DISTINCT FROM actor THEN
   RAISE EXCEPTION 'Only operations finance marks a statement settled (simulator)';
  END IF;
  NEW.settled_at := now();
 ELSE
  RAISE EXCEPTION 'Statement status % cannot become %', OLD.status, NEW.status;
 END IF;
 IF OLD.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by THEN
  RAISE EXCEPTION 'The approver is fixed';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_statements_guard BEFORE UPDATE ON finance_statements
 FOR EACH ROW EXECUTE FUNCTION finance_statement_guard();
CREATE TRIGGER finance_statements_no_delete BEFORE DELETE ON finance_statements
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- ---------------------------------------------------------------------------------------
-- RLS and runtime grants.
-- ---------------------------------------------------------------------------------------
ALTER TABLE finance_settlement_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_settlement_imports_read ON finance_settlement_imports FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_finance_role() IS NOT NULL);
CREATE POLICY finance_settlement_imports_insert ON finance_settlement_imports FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance'
 AND imported_by::text=current_setting('app.user_id',true));
GRANT SELECT ON finance_settlement_imports TO etravel_runtime;
GRANT INSERT(id,tenant_id,reference,source,file_name,file_sha256,line_count,matched_count,
 unmatched_count,mismatch_count,duplicate_count,imported_by) ON finance_settlement_imports TO etravel_runtime;

ALTER TABLE finance_settlement_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_settlement_lines_read ON finance_settlement_lines FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_finance_role() IS NOT NULL);
CREATE POLICY finance_settlement_lines_insert ON finance_settlement_lines FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance'
 AND EXISTS(SELECT 1 FROM finance_settlement_imports i WHERE i.id=finance_settlement_lines.import_id
  AND i.created_at=now()));
GRANT SELECT ON finance_settlement_lines TO etravel_runtime;
GRANT INSERT(id,import_id,tenant_id,line_no,provider_reference,amount_minor,currency,paid_at,outcome,
 payment_id,case_reference,recorded_amount_minor,recorded_currency) ON finance_settlement_lines
 TO etravel_runtime;

ALTER TABLE finance_exceptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_exceptions_read ON finance_exceptions FOR SELECT USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_finance_role() IS NOT NULL);
CREATE POLICY finance_exceptions_insert ON finance_exceptions FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance'
 AND status='open'
 AND EXISTS(SELECT 1 FROM finance_settlement_lines l WHERE l.id=finance_exceptions.line_id
  AND l.outcome='duplicate' AND l.payment_id=finance_exceptions.payment_id));
CREATE POLICY finance_exceptions_resolve ON finance_exceptions FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance')
 WITH CHECK(resolved_by::text=current_setting('app.user_id',true));
GRANT SELECT ON finance_exceptions TO etravel_runtime;
GRANT INSERT(id,tenant_id,reference,kind,line_id,payment_id,case_reference,amount_minor,currency)
 ON finance_exceptions TO etravel_runtime;
GRANT UPDATE(status,resolution,resolved_by) ON finance_exceptions TO etravel_runtime;

-- Statements: finance/admin of the drafting operations tenant; the insurer party reads its
-- own approved settlement statements; agency preparers/submitters of the party tenant read
-- their own approved commission statements. Drafts and voided drafts stay inside finance.
CREATE FUNCTION actor_reads_statement_as_party(p_kind text, p_party uuid, p_status text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER AS $$
 SELECT p_status IN ('approved_by_finance','marked_settled_synthetic','marked_paid_synthetic')
  AND p_party::text=current_setting('app.tenant_id',true)
  AND CASE p_kind
   WHEN 'insurer_settlement' THEN public.actor_is_insurer_of(p_party)
   WHEN 'agency_commission' THEN EXISTS(SELECT 1 FROM public.memberships m
    JOIN public.organisations o ON o.id=m.tenant_id AND o.kind='operator'
    WHERE m.user_id::text=current_setting('app.user_id',true) AND m.tenant_id=p_party
     AND m.active AND m.role IN ('preparer','submitter'))
   ELSE false END $$;
GRANT EXECUTE ON FUNCTION actor_reads_statement_as_party(text,uuid,text) TO etravel_runtime;

ALTER TABLE finance_statements ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_statements_read ON finance_statements FOR SELECT USING(
 (tenant_id::text=current_setting('app.tenant_id',true) AND actor_finance_role() IS NOT NULL)
 OR actor_reads_statement_as_party(kind,party_tenant_id,status));
CREATE POLICY finance_statements_insert ON finance_statements FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance'
 AND created_by::text=current_setting('app.user_id',true) AND status='draft');
CREATE POLICY finance_statements_move ON finance_statements FOR UPDATE USING(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_finance_role() IS NOT NULL)
 WITH CHECK(tenant_id::text=current_setting('app.tenant_id',true));
GRANT SELECT ON finance_statements TO etravel_runtime;
GRANT INSERT(id,tenant_id,reference,kind,party_tenant_id,party_name,insurer_id,period_start,
 period_end,currency,premiums_minor,refunds_minor,rate_bps,rate_source,net_minor,line_count,
 created_by) ON finance_statements TO etravel_runtime;
GRANT UPDATE(status,approved_by,settled_by,settlement_reference) ON finance_statements
 TO etravel_runtime;

ALTER TABLE finance_statement_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_statement_lines_read ON finance_statement_lines FOR SELECT USING(
 EXISTS(SELECT 1 FROM finance_statements s WHERE s.id=finance_statement_lines.statement_id));
CREATE POLICY finance_statement_lines_insert ON finance_statement_lines FOR INSERT WITH CHECK(
 tenant_id::text=current_setting('app.tenant_id',true) AND actor_operations_role()='finance');
GRANT SELECT ON finance_statement_lines TO etravel_runtime;
GRANT INSERT(id,statement_id,tenant_id,line_kind,source_id,source_reference,case_reference,
 occurred_at,amount_minor,currency) ON finance_statement_lines TO etravel_runtime;

-- ---------------------------------------------------------------------------------------
-- Read functions. Payments and claims belong to other tenants, so finance reads only these
-- columns through SECURITY DEFINER functions, which return rows to finance/admin of an
-- operations tenant only. No traveller names, documents, medical data or payout accounts.
-- ---------------------------------------------------------------------------------------

-- Recorded synthetic payments for the provider references of a settlement file.
CREATE FUNCTION finance_payment_lookup(p_refs text[])
 RETURNS TABLE(reference text, payment_id uuid, payment_status text, amount_minor bigint,
  currency text, case_reference text, success_reference text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH refs AS (SELECT DISTINCT r FROM unnest(p_refs) r WHERE public.actor_finance_role() IS NOT NULL),
 found AS (
  SELECT r.r AS reference, a.payment_id FROM refs r
  JOIN public.payment_attempts a ON a.reference=r.r
  UNION ALL
  SELECT r.r, p.id FROM refs r
  JOIN public.payments p ON r.r LIKE 'DEMO-%-00'
   AND p.id::text LIKE lower(substr(r.r,6,8)) || '%'
   AND public.finance_legacy_reference(p.id)=r.r
   AND NOT EXISTS(SELECT 1 FROM public.payment_attempts x WHERE x.payment_id=p.id))
 SELECT f.reference,p.id,p.status,p.amount_minor,p.currency,c.reference,
  CASE WHEN p.status<>'SIMULATED_SUCCEEDED' THEN NULL
   ELSE coalesce((SELECT s.reference FROM public.payment_attempts s
    WHERE s.payment_id=p.id AND s.status='SUCCEEDED'), public.finance_legacy_reference(p.id)) END
 FROM found f JOIN public.payments p ON p.id=f.payment_id
 JOIN public.quotes q ON q.id=p.quote_id JOIN public.cases c ON c.id=q.case_id $$;

-- Successful synthetic payments whose capture time falls in [p_from, p_to] (Vientiane dates).
CREATE FUNCTION finance_paid_payments(p_from date, p_to date, p_currency text)
 RETURNS TABLE(payment_id uuid, provider_reference text, case_reference text, case_tenant_id uuid,
  case_tenant_kind text, insurer_id text, amount_minor bigint, currency text, paid_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT x.id,x.ref,x.case_reference,x.tenant_id,x.kind,x.insurer_id,x.amount_minor,x.currency,x.paid_at
 FROM (
  SELECT p.id,c.reference AS case_reference,c.tenant_id,o.kind,q.insurer_id,p.amount_minor,p.currency,
   coalesce(a.reference, public.finance_legacy_reference(p.id)) AS ref,
   coalesce(a.completed_at,(SELECT min(e.created_at) FROM public.audit_events e
    WHERE e.case_id=c.id AND e.snapshot_id=p.snapshot_id
     AND e.action='payment.simulated_succeeded')) AS paid_at
  FROM public.payments p JOIN public.quotes q ON q.id=p.quote_id
  JOIN public.cases c ON c.id=q.case_id JOIN public.organisations o ON o.id=c.tenant_id
  LEFT JOIN public.payment_attempts a ON a.payment_id=p.id AND a.status='SUCCEEDED'
  WHERE p.status='SIMULATED_SUCCEEDED' AND p.currency=p_currency
   AND public.actor_finance_role() IS NOT NULL) x
 WHERE x.paid_at >= (p_from::timestamp AT TIME ZONE 'Asia/Vientiane')
  AND x.paid_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Vientiane') $$;

-- The claim payout money track (ADR-041) for the ledger: approved claims only, money columns
-- only. No claim type, place, medical detail, documents, messages or payout account.
CREATE FUNCTION finance_claim_payouts()
 RETURNS TABLE(reference text, case_reference text, insurer_id text, amount_minor bigint,
  currency text, request_status text, decision_status text, money_status text,
  submitted_at timestamptz, decided_at timestamptz, money_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.reference,c.case_reference,c.insurer_id,c.approved_amount_minor,c.currency,
  c.request_status,c.decision_status,c.money_status,c.submitted_at,
  (SELECT max(e.created_at) FROM public.claim_events e WHERE e.claim_id=c.id AND e.track='decision'),
  (SELECT max(e.created_at) FROM public.claim_events e WHERE e.claim_id=c.id AND e.track='money')
 FROM public.claims c
 WHERE c.decision_status IN ('approved','partially_approved') AND public.actor_finance_role() IS NOT NULL
 ORDER BY c.updated_at DESC LIMIT 1000 $$;

-- Tour operator organisations a commission statement can be drafted for.
CREATE FUNCTION finance_agencies()
 RETURNS TABLE(id uuid, name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT o.id,o.name FROM public.organisations o
 WHERE o.kind='operator' AND public.actor_finance_role() IS NOT NULL ORDER BY o.name,o.id LIMIT 500 $$;

REVOKE ALL ON FUNCTION finance_payment_lookup(text[]), finance_paid_payments(date,date,text),
 finance_claim_payouts(), finance_agencies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_payment_lookup(text[]), finance_paid_payments(date,date,text),
 finance_claim_payouts(), finance_agencies() TO etravel_runtime;
