-- Test finding 4 (15 Dec 2026 full system test): the insurer and package a traveller picks
-- before the quote was kept only in the browser tab, so it was lost on another browser or
-- after sign-in. It now lives on the case. A preference only: the quote still re-checks the
-- insurer and package, and nothing here prices, binds or covers (ADR-011). Existing grants
-- (SELECT, UPDATE ON cases TO etravel_runtime) and the case row policies apply unchanged.
ALTER TABLE cases ADD COLUMN cover_choice jsonb
  CHECK (
    cover_choice IS NULL OR (
      jsonb_typeof(cover_choice) = 'object'
      AND cover_choice - 'insurerId' - 'productId' = '{}'::jsonb
      AND coalesce(length(cover_choice->>'insurerId'), 0) <= 64
      AND coalesce(length(cover_choice->>'productId'), 0) <= 64
    )
  );
