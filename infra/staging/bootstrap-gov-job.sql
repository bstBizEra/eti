-- eTravel staging: one-time role bootstrap for the nightly government count job (ADR-070).
-- Run ONCE as the cluster admin (doadmin) against database `etravel`, after
-- bootstrap-roles.sql and BEFORE the first deploy that applies migration 060 (the migrator has
-- no CREATEROLE, so it cannot create etravel_gov_job itself). Safe to run again.
--
--   psql "$STAGING_ADMIN_URL" -v ON_ERROR_STOP=1 -v gov_job_password="$GOV_JOB_PASSWORD" \
--     -f infra/staging/bootstrap-gov-job.sql
--
--   etravel_gov_job  NOLOGIN; may only execute gov_rollup_month (migration 060 grants).
--   eti_gov_job      LOGIN; the `gov-rollup` worker's DATABASE_URL (infra/staging/main.tf).
--                    Member of etravel_gov_job only: it cannot read a source table, and the
--                    API's eti_runtime login cannot run the job.
\set ON_ERROR_STOP on
\if :{?gov_job_password}
\else
  \echo 'Pass -v gov_job_password=... (openssl rand -hex 32).'
  \quit
\endif
SELECT current_database() = 'etravel' AS in_etravel \gset
\if :in_etravel
\else
  \echo 'Connect to the etravel database, not defaultdb.'
  \quit
\endif

BEGIN;
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='etravel_gov_job') AS need_group \gset
\if :need_group
CREATE ROLE etravel_gov_job NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\endif
-- Migration 060 runs `GRANT etravel_gov_job TO CURRENT_USER`, which needs ADMIN OPTION.
GRANT etravel_gov_job TO eti_migrator WITH ADMIN OPTION;
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eti_gov_job') AS need_login \gset
\if :need_login
CREATE ROLE eti_gov_job LOGIN PASSWORD :'gov_job_password'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\else
ALTER ROLE eti_gov_job PASSWORD :'gov_job_password';
\endif
GRANT etravel_gov_job TO eti_gov_job;
GRANT USAGE ON SCHEMA public TO eti_gov_job;
GRANT CONNECT ON DATABASE etravel TO eti_gov_job;
COMMIT;

-- Evidence: false/false for both, and eti_gov_job a member of etravel_gov_job only.
SELECT r.rolname, r.rolsuper, r.rolbypassrls,
       array(SELECT g.rolname FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid
             WHERE m.member=r.oid ORDER BY 1) AS member_of
  FROM pg_roles r WHERE r.rolname IN ('eti_gov_job', 'etravel_gov_job') ORDER BY 1;
