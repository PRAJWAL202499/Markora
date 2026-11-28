-- Run once with a privileged operator, against a dedicated Markora database.
-- No passwords, employee records or attendance tables are created here.
BEGIN;
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'markora_migrator') THEN
    CREATE ROLE markora_migrator LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'markora_runtime') THEN
    CREATE ROLE markora_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'markora_retention') THEN
    CREATE ROLE markora_retention LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname IN ('markora_migrator', 'markora_runtime', 'markora_retention')
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
  ) THEN
    RAISE EXCEPTION 'Existing application roles have unexpected elevated attributes; review them before bootstrap';
  END IF;
  IF pg_catalog.pg_has_role('markora_runtime', 'markora_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime must not be a member of migration owner';
  END IF;
  IF pg_catalog.pg_has_role('markora_retention', 'markora_migrator', 'MEMBER') OR
     pg_catalog.pg_has_role('markora_runtime', 'markora_retention', 'MEMBER') THEN
    RAISE EXCEPTION 'Retention and runtime must be isolated from owner privileges';
  END IF;
END
$roles$;

-- The operator needs owner membership to assign schema ownership. The
-- application runtime never receives that membership.
GRANT markora_migrator TO CURRENT_USER;
CREATE SCHEMA IF NOT EXISTS attendance_private AUTHORIZATION markora_migrator;
DO $schema$
BEGIN
  IF (SELECT pg_catalog.pg_get_userbyid(nspowner) FROM pg_catalog.pg_namespace WHERE nspname = 'attendance_private') <> 'markora_migrator' THEN
    RAISE EXCEPTION 'Existing private schema has an unexpected owner';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO markora_migrator, markora_runtime, markora_retention', current_database());
END
$schema$;

REVOKE ALL ON SCHEMA attendance_private FROM PUBLIC, markora_runtime;
GRANT USAGE ON SCHEMA attendance_private TO markora_runtime;
REVOKE ALL ON SCHEMA attendance_private FROM markora_retention;
GRANT USAGE ON SCHEMA attendance_private TO markora_retention;
-- Prevent PUBLIC from giving runtime a DDL bypass through public on a fresh
-- dedicated project. This does not remove any table or change its data.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
DO $data_api$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA attendance_private FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA attendance_private FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA attendance_private FROM %I', api_role);
      EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA attendance_private FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE ALL ON TABLES FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE ALL ON SEQUENCES FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE markora_migrator IN SCHEMA attendance_private REVOKE EXECUTE ON FUNCTIONS FROM %I', api_role);
    END IF;
  END LOOP;
END
$data_api$;
ALTER ROLE markora_runtime SET search_path = pg_catalog;
ALTER ROLE markora_migrator SET search_path = pg_catalog;
ALTER ROLE markora_runtime SET timezone = 'UTC';
ALTER ROLE markora_migrator SET timezone = 'UTC';
ALTER ROLE markora_retention SET search_path = pg_catalog;
ALTER ROLE markora_retention SET timezone = 'UTC';
ALTER ROLE markora_retention SET statement_timeout = '5s';
ALTER ROLE markora_retention SET lock_timeout = '2s';
ALTER ROLE markora_retention SET idle_in_transaction_session_timeout = '5s';
ALTER ROLE markora_runtime SET statement_timeout = '5s';
ALTER ROLE markora_runtime SET lock_timeout = '2s';
ALTER ROLE markora_runtime SET idle_in_transaction_session_timeout = '5s';
COMMIT;
