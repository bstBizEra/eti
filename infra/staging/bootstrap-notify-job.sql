-- eTravel staging: one-time role bootstrap for the notification delivery worker (ADR-096).
-- Run ONCE as the cluster admin (doadmin) against database `etravel`, after
-- bootstrap-roles.sql and BEFORE the first deploy that applies migration 078 (the migrator has
-- no CREATEROLE, so it cannot create etravel_notify_job itself). Safe to run again.
--
--   psql "$STAGING_ADMIN_URL" -v ON_ERROR_STOP=1 -v notify_job_password="$NOTIFY_JOB_PASSWORD" \
--     -f infra/staging/bootstrap-notify-job.sql
--
--   etravel_notify_job NOLOGIN; may only claim and settle deliveries (migration 078 grants).
--   eti_notify_job     LOGIN; the `notify-delivery` worker's DATABASE_URL (infra/staging/main.tf).
--                      Member of etravel_notify_job only: it reads no table directly, and the
--                      API's eti_runtime login cannot claim a delivery.
\set ON_ERROR_STOP on
\if :{?notify_job_password}
\else
  \echo 'Pass -v notify_job_password=... (openssl rand -hex 32).'
  \quit
\endif
SELECT current_database() = 'etravel' AS in_etravel \gset
\if :in_etravel
\else
  \echo 'Connect to the etravel database, not defaultdb.'
  \quit
\endif

BEGIN;
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='etravel_notify_job') AS need_group \gset
\if :need_group
CREATE ROLE etravel_notify_job NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\endif
-- Migration 078 runs `GRANT etravel_notify_job TO CURRENT_USER`, which needs ADMIN OPTION.
GRANT etravel_notify_job TO eti_migrator WITH ADMIN OPTION;
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eti_notify_job') AS need_login \gset
\if :need_login
CREATE ROLE eti_notify_job LOGIN PASSWORD :'notify_job_password'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\else
ALTER ROLE eti_notify_job PASSWORD :'notify_job_password';
\endif
GRANT etravel_notify_job TO eti_notify_job;
GRANT USAGE ON SCHEMA public TO eti_notify_job;
GRANT CONNECT ON DATABASE etravel TO eti_notify_job;
COMMIT;

-- Evidence: false/false for both, and eti_notify_job a member of etravel_notify_job only.
SELECT r.rolname, r.rolsuper, r.rolbypassrls,
       array(SELECT g.rolname FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid
             WHERE m.member=r.oid ORDER BY 1) AS member_of
  FROM pg_roles r WHERE r.rolname IN ('eti_notify_job', 'etravel_notify_job') ORDER BY 1;
