-- P05 + P06: immutable decisions and rebuildable projections. No retention or archive job.
ALTER TABLE attendance_private.attendance_events DROP CONSTRAINT attendance_events_employee_id_state_version_key;
-- Distinct effective times apply to accepted projection entries, not voided originals.
ALTER TABLE attendance_private.attendance_events DROP CONSTRAINT attendance_events_employee_id_effective_at_key;
CREATE TABLE attendance_private.event_decisions (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES attendance_private.attendance_events(id),
  disposition text NOT NULL CHECK (disposition = 'VOIDED'),
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id)
);
CREATE UNIQUE INDEX hw_decision_first ON attendance_private.hw_event_decisions(hw_event_id) WHERE previous_decision_id IS NULL;
ALTER TABLE attendance_private.review_items ALTER COLUMN hw_event_id DROP NOT NULL;
ALTER TABLE attendance_private.review_items ADD COLUMN session_id uuid;
ALTER TABLE attendance_private.review_items ADD CONSTRAINT review_target CHECK ((hw_event_id IS NOT NULL) <> (session_id IS NOT NULL));
CREATE UNIQUE INDEX stale_review_once ON attendance_private.review_items(session_id) WHERE session_id IS NOT NULL;
CREATE TABLE attendance_private.review_notes (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES attendance_private.review_items(id),
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE attendance_private.correction_receipts (
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  idem_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id,employee_id,idem_key)
);
-- Preserve complete projection audit, including sessions removed during rebuild.
CREATE TABLE attendance_private.correction_history (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  projection_version bigint NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  operations jsonb NOT NULL,
  before_projection jsonb NOT NULL,
  after_projection jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id,projection_version)
);
CREATE TABLE attendance_private.job_runs (
  run_id uuid PRIMARY KEY,
  name text NOT NULL CHECK (name = 'SCAN_STALE_SESSIONS'),
  status text NOT NULL CHECK (status IN ('RUNNING','COMPLETED','FAILED')),
  processed_count integer NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  error_code text
);
GRANT SELECT, INSERT ON attendance_private.event_decisions, attendance_private.review_notes,
  attendance_private.correction_receipts, attendance_private.correction_history TO markora_runtime;
GRANT DELETE ON attendance_private.attendance_sessions TO markora_runtime;
GRANT SELECT, INSERT, UPDATE ON attendance_private.job_runs TO markora_runtime;
