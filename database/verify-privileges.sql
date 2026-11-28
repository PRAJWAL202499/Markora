-- Execute as runtime. Every returned field must be true.
SELECT
  current_user = 'markora_runtime' AS correct_runtime_role,
  NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
    AND NOT r.rolreplication AND NOT r.rolbypassrls AND NOT r.rolinherit AS runtime_is_unprivileged,
  NOT m.rolsuper AND NOT m.rolcreatedb AND NOT m.rolcreaterole
    AND NOT m.rolreplication AND NOT m.rolbypassrls AS owner_is_unprivileged,
  NOT pg_catalog.pg_has_role(current_user, 'markora_migrator', 'MEMBER') AS roles_are_separate,
  pg_catalog.pg_get_userbyid(n.nspowner) = 'markora_migrator' AS private_schema_owned_by_migrator,
  pg_catalog.has_schema_privilege(current_user, 'attendance_private', 'USAGE')
    AND NOT pg_catalog.has_schema_privilege(current_user, 'attendance_private', 'CREATE') AS schema_usage_only,
  NOT pg_catalog.has_database_privilege(current_user, current_database(), 'CREATE')
    AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS no_ddl_bypass,
  pg_catalog.has_table_privilege(current_user, 'attendance_private.schema_migrations', 'SELECT')
    AND NOT pg_catalog.has_table_privilege(current_user, 'attendance_private.schema_migrations', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS migration_ledger_read_only,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles api
    WHERE api.rolname IN ('anon', 'authenticated', 'service_role')
      AND (pg_catalog.has_schema_privilege(api.rolname, 'attendance_private', 'USAGE')
        OR pg_catalog.has_table_privilege(api.rolname, 'attendance_private.schema_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
  ) AS data_api_roles_denied
FROM pg_catalog.pg_roles r
JOIN pg_catalog.pg_roles m ON m.rolname = 'markora_migrator'
JOIN pg_catalog.pg_namespace n ON n.nspname = 'attendance_private'
WHERE r.rolname = current_user;
