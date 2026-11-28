-- Migration owner connection only; the runner wraps this in a transaction.
-- This is the entire P01 schema: no auth, attendance, archive or retention.
CREATE TABLE attendance_private.schema_migrations (
  version text PRIMARY KEY CHECK (version ~ '^[0-9]{4}_[a-z0-9_]+$'),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON attendance_private.schema_migrations FROM PUBLIC, markora_runtime;
GRANT SELECT ON attendance_private.schema_migrations TO markora_runtime;
