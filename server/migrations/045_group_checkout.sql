-- Group tour insurance checkout (ADR-056). A tour operator buys proposed cover for a whole
-- group on one page, with a mock payment that always succeeds and one demonstration
-- certificate per traveller. Ships dark behind `group.checkout` (ADR-021, release ring 4);
-- no table changes: the page runs the existing purchase commands and their audit events.
INSERT INTO feature_flags(key,description) VALUES
 ('group.checkout','Group tour insurance checkout: roster, price, mock payment success and traveller certificates (ADR-056).');
