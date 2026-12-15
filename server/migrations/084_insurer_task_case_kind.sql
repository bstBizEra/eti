-- 084: individual trips reach the insurer desk too (owner decision, 15 Dec 2026: "Individual
-- trips also go to the chosen insurer's desk for review after the demo ePolicy is issued").
-- Until now only a paid group queued an insurer task, so an individual trip issued under
-- delegated authority (D1, migration 059) showed "insurer review pending" for ever.
--
-- The insurer cannot read the agency's case (RLS), so the task carries whether it is a group
-- or an individual trip: the desk then starts the response clock at arrival instead of
-- waiting for a TeleTour approval that an individual trip never has. Every existing task was
-- queued for a group, so the default is also the backfill.
--
-- Synthetic runtime (ADR-011): the task and any decision stay demonstrations. Rollback: drop
-- the column; tasks already queued for individual trips stay readable as tasks.
ALTER TABLE insurer_tasks
 ADD COLUMN case_kind text NOT NULL DEFAULT 'group' CHECK(case_kind IN ('group','individual'));
