ALTER TABLE quotes
  ADD COLUMN net_minor bigint,
  ADD COLUMN vat_minor bigint,
  ADD COLUMN registration_minor bigint,
  ADD COLUMN insured_count integer,
  ADD CONSTRAINT quote_breakdown_complete CHECK (
    (net_minor IS NULL AND vat_minor IS NULL AND registration_minor IS NULL AND insured_count IS NULL)
    OR (net_minor IS NOT NULL AND vat_minor IS NOT NULL AND registration_minor IS NOT NULL
      AND insured_count IS NOT NULL AND net_minor >= 0 AND vat_minor >= 0
      AND registration_minor >= 0 AND insured_count > 0
      AND net_minor + vat_minor + registration_minor = amount_minor)
  );
