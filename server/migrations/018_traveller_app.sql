-- Phase 1: traveller PWA shell (ADR-024). The phone-first traveller app ships dark behind
-- `traveller.app` and is switched on per tenant or role with a feature_flag_rules row
-- (ADR-021), so the pilot group can use it while every other traveller keeps the
-- current travel desk. Nothing user-visible changes until a rule turns it on.
INSERT INTO feature_flags(key,description) VALUES
 ('traveller.app','Phone-first traveller app: home, trips, SOS, claims and me tabs (ADR-024, Phase 1).');
