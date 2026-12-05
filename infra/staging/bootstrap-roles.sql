-- eTravel staging (ADR-049): one-time database role bootstrap. Run ONCE as the cluster admin
-- (doadmin) against the `etravel` database, after `terraform apply` created the cluster:
--
--   psql "$STAGING_ADMIN_URL" -v ON_ERROR_STOP=1 \
--     -v migrator_password="$MIGRATOR_PASSWORD" -v runtime_password="$RUNTIME_PASSWORD" \
--     -f infra/staging/bootstrap-roles.sql
--
-- STAGING_ADMIN_URL is the doadmin connection string for database `etravel` with
-- sslmode=verify-full&sslrootcert=<path to the cluster CA>. Generate each password with
-- `openssl rand -hex 32` and keep both only in the password manager and GitHub/Terraform
-- secrets; never in this repository.
--
-- The same split as production (server/database.ts verifyRole):
--   etravel_runtime  NOLOGIN group role; migrations grant table rights to it.
--   eti_migrator     LOGIN; runs migrations and owns the tables. Operations tools (release
--                    switch, restore drill) use it. CREATEDB only for the restore drill's
--                    disposable copy. No CREATEROLE, no BYPASSRLS, not a superuser.
--   eti_runtime      LOGIN; the API's DATABASE_URL. Member of etravel_runtime only; owns
--                    nothing, no BYPASSRLS, so the production verifyRole check passes.
\set ON_ERROR_STOP on
\if :{?migrator_password}
\else
  \echo 'Pass -v migrator_password=... (openssl rand -hex 32).'
  \quit
\endif
\if :{?runtime_password}
\else
  \echo 'Pass -v runtime_password=... (openssl rand -hex 32).'
  \quit
\endif
SELECT current_database() = 'etravel' AS in_etravel \gset
\if :in_etravel
\else
  \echo 'Connect to the etravel database, not defaultdb.'
  \quit
\endif

BEGIN;
-- Pre-create the group role so the migrator needs no CREATEROLE (migration 001 skips its
-- CREATE ROLE when the role exists). The creating admin keeps ADMIN OPTION on it.
CREATE ROLE etravel_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE eti_migrator LOGIN PASSWORD :'migrator_password'
  NOSUPERUSER NOBYPASSRLS NOCREATEROLE CREATEDB;
-- Migration 001 runs `GRANT etravel_runtime TO CURRENT_USER`, which needs ADMIN OPTION.
GRANT etravel_runtime TO eti_migrator WITH ADMIN OPTION;
CREATE ROLE eti_runtime LOGIN PASSWORD :'runtime_password'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT etravel_runtime TO eti_runtime;
-- Only the migrator creates objects; nobody else may create in public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO eti_migrator;
GRANT USAGE ON SCHEMA public TO eti_runtime;
GRANT CONNECT, TEMPORARY ON DATABASE etravel TO eti_migrator, eti_runtime;
COMMIT;

-- Evidence for the ring 0 environment-contract gate: both rows must show false/false.
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole
  FROM pg_roles WHERE rolname IN ('eti_migrator', 'eti_runtime', 'etravel_runtime')
 ORDER BY rolname;
