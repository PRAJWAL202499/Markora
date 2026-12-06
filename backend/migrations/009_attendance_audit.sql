CREATE TABLE markora.attendance_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  attendance_id uuid NOT NULL,
  work_date date NOT NULL,
  actor_user_id uuid NOT NULL,
  before_json jsonb NOT NULL,
  after_json jsonb NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organization_id, outlet_id, employee_id, attendance_id)
    REFERENCES markora.attendance (organization_id, outlet_id, employee_id, id),
  FOREIGN KEY (organization_id, actor_user_id) REFERENCES markora.users (organization_id, id)
);

CREATE INDEX attendance_audit_scope_idx ON markora.attendance_audit_logs (organization_id, outlet_id, work_date);

CREATE FUNCTION markora.prevent_attendance_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Attendance audit entries are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER attendance_audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
ON markora.attendance_audit_logs FOR EACH STATEMENT
EXECUTE FUNCTION markora.prevent_attendance_audit_mutation();
