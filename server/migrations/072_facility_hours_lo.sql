-- Hospital opening hours in Lao (ADR-086; owner decision D, Vily, 12 December 2026,
-- "Approve A, B, C and D"). The hospital directory held opening hours as one free-text
-- English line, so a traveller reading in Lao saw English. Directory editors now give the
-- Lao line beside it; an empty Lao line falls back to the English one. Reference data only:
-- no tenant data, no RLS change (the existing facilities policies cover the new column).
ALTER TABLE facilities ADD COLUMN opening_hours_lo text NOT NULL DEFAULT ''
  CHECK (length(opening_hours_lo) <= 200);

GRANT INSERT(opening_hours_lo), UPDATE(opening_hours_lo) ON facilities TO etravel_runtime;
