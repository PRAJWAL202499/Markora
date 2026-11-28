-- P03. No display generation/pairing or attendance archival/deletion.
ALTER TABLE attendance_private.hw_devices
  ADD COLUMN time_quality text CHECK (time_quality IN ('SYNCED','RTC','UNKNOWN')),
  ADD COLUMN last_sync_at timestamptz,
  ADD COLUMN uptime_seconds bigint CHECK (uptime_seconds BETWEEN 0 AND 9007199254740991);
CREATE TABLE attendance_private.qr_keys (
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9_-]{1,64}$'),
  secret_encrypted text NOT NULL CHECK (secret_encrypted LIKE 'v1.%'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (outlet_id, key_id)
);
CREATE TABLE attendance_private.attendance_challenges (
  id uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  app_device_id uuid REFERENCES attendance_private.employee_devices(id),
  hw_device_id uuid REFERENCES attendance_private.hw_devices(id),
  hw_event_id uuid,
  binding_id uuid REFERENCES attendance_private.fingerprint_bindings(id),
  intent text NOT NULL CHECK (intent IN ('IN','OUT')),
  expected_state_version bigint NOT NULL CHECK (expected_state_version BETWEEN 0 AND 9007199254740991),
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK ((app_device_id IS NOT NULL AND hw_device_id IS NULL AND hw_event_id IS NULL AND binding_id IS NULL)
    OR (app_device_id IS NULL AND hw_device_id IS NOT NULL AND hw_event_id IS NOT NULL AND binding_id IS NOT NULL))
);
CREATE INDEX challenges_expiry ON attendance_private.attendance_challenges(expires_at);
CREATE TABLE attendance_private.request_receipts (
  user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  device_id uuid NOT NULL REFERENCES attendance_private.employee_devices(id),
  operation text NOT NULL CHECK (operation = 'APP_PUNCH'),
  idem_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  request_bytes bytea NOT NULL CHECK (octet_length(request_bytes) <= 65536),
  status_code integer NOT NULL CHECK (status_code BETWEEN 200 AND 499),
  response_json jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + INTERVAL '90 days'),
  PRIMARY KEY (user_id,device_id,operation,idem_key)
);
CREATE INDEX receipts_expiry ON attendance_private.request_receipts(expires_at);
CREATE TABLE attendance_private.attendance_events (
  id uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  membership_id uuid NOT NULL,
  intent text NOT NULL CHECK (intent IN ('IN','OUT')),
  source text NOT NULL CHECK (source IN ('APP','HW','ADMIN')),
  effective_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  captured_at timestamptz,
  app_device_id uuid REFERENCES attendance_private.employee_devices(id),
  hw_device_id uuid REFERENCES attendance_private.hw_devices(id),
  hw_event_id uuid,
  binding_id uuid REFERENCES attendance_private.fingerprint_bindings(id),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  state_version bigint NOT NULL CHECK (state_version BETWEEN 1 AND 9007199254740991),
  FOREIGN KEY (membership_id,employee_id) REFERENCES attendance_private.outlet_memberships(id,user_id),
  UNIQUE (employee_id,state_version),
  UNIQUE (employee_id,effective_at),
  UNIQUE (id,employee_id,outlet_id),
  CHECK ((source='APP' AND app_device_id IS NOT NULL AND hw_device_id IS NULL AND hw_event_id IS NULL AND binding_id IS NULL)
    OR (source='HW' AND app_device_id IS NULL AND hw_device_id IS NOT NULL AND hw_event_id IS NOT NULL AND binding_id IS NOT NULL)
    OR source='ADMIN')
);
CREATE INDEX events_employee_time ON attendance_private.attendance_events(employee_id,effective_at,id);
CREATE INDEX events_outlet_time ON attendance_private.attendance_events(outlet_id,effective_at,id);
CREATE TABLE attendance_private.attendance_sessions (
  id uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  in_event_id uuid NOT NULL UNIQUE,
  out_event_id uuid UNIQUE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  projection_version bigint NOT NULL CHECK (projection_version BETWEEN 1 AND 9007199254740991),
  review_status text NOT NULL CHECK (review_status IN ('REVIEWED','INCOMPLETE','FLAGGED')),
  FOREIGN KEY (in_event_id,employee_id,outlet_id) REFERENCES attendance_private.attendance_events(id,employee_id,outlet_id),
  FOREIGN KEY (out_event_id,employee_id,outlet_id) REFERENCES attendance_private.attendance_events(id,employee_id,outlet_id),
  UNIQUE (id,employee_id),
  CHECK ((out_event_id IS NULL AND ends_at IS NULL AND review_status <> 'REVIEWED') OR
    (out_event_id IS NOT NULL AND ends_at > starts_at))
);
CREATE UNIQUE INDEX sessions_one_open ON attendance_private.attendance_sessions(employee_id) WHERE ends_at IS NULL;
CREATE INDEX sessions_outlet_time ON attendance_private.attendance_sessions(outlet_id,starts_at);
CREATE INDEX sessions_employee_time ON attendance_private.attendance_sessions(employee_id,starts_at,id);
ALTER TABLE attendance_private.attendance_state ADD CONSTRAINT state_open_session
  FOREIGN KEY (open_session_id,employee_id) REFERENCES attendance_private.attendance_sessions(id,employee_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE attendance_private.hw_nonces (
  device_id uuid NOT NULL REFERENCES attendance_private.hw_devices(id),
  nonce text NOT NULL CHECK (nonce ~ '^[0-9a-f]{32}$'),
  expires_at timestamptz NOT NULL DEFAULT (now() + INTERVAL '5 minutes'),
  PRIMARY KEY (device_id,nonce)
);
CREATE INDEX hw_nonces_expiry ON attendance_private.hw_nonces(expires_at);
CREATE TABLE attendance_private.hw_events (
  id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES attendance_private.hw_devices(id),
  event_id uuid NOT NULL,
  sequence bigint NOT NULL CHECK (sequence BETWEEN 0 AND 9007199254740991),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  binding_id uuid REFERENCES attendance_private.fingerprint_bindings(id),
  suggested_employee_id uuid REFERENCES attendance_private.attendance_state(employee_id),
  observation jsonb NOT NULL,
  canonical_payload text NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL,
  ingestion_disposition text NOT NULL CHECK (ingestion_disposition IN ('ACCEPTED','REQUIRES_REVIEW','REJECTED')),
  ingestion_ack jsonb NOT NULL,
  attendance_event_id uuid REFERENCES attendance_private.attendance_events(id),
  UNIQUE (device_id,event_id),
  UNIQUE (device_id,sequence),
  CHECK (observation = canonical_payload::jsonb),
  CHECK ((ingestion_disposition='ACCEPTED') = (attendance_event_id IS NOT NULL))
);
ALTER TABLE attendance_private.attendance_events ADD CONSTRAINT event_hw_observation
  FOREIGN KEY (hw_device_id,hw_event_id) REFERENCES attendance_private.hw_events(device_id,event_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE attendance_private.review_items (
  id uuid PRIMARY KEY,
  hw_event_id uuid NOT NULL UNIQUE REFERENCES attendance_private.hw_events(id),
  employee_id uuid REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  cause text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reviews_outlet_status ON attendance_private.review_items(outlet_id,status,created_at,id);
CREATE INDEX reviews_employee_status ON attendance_private.review_items(employee_id,status);
-- Current review status derives from append-only decisions, never a rewritten ingestion ack.
CREATE TABLE attendance_private.hw_event_decisions (
  id uuid PRIMARY KEY,
  hw_event_id uuid NOT NULL REFERENCES attendance_private.hw_events(id),
  disposition text NOT NULL CHECK (disposition IN ('ACCEPTED','REJECTED','VOIDED')),
  attendance_event_id uuid REFERENCES attendance_private.attendance_events(id),
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  previous_decision_id uuid UNIQUE REFERENCES attendance_private.hw_event_decisions(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hw_decisions_latest ON attendance_private.hw_event_decisions(hw_event_id,created_at,id);
CREATE TABLE attendance_private.attendance_outbox (
  id uuid PRIMARY KEY,
  topic text NOT NULL CHECK (topic IN ('ATTENDANCE_ACCEPTED','HARDWARE_REVIEW_REQUIRED')),
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (topic,aggregate_id)
);
CREATE INDEX outbox_pending ON attendance_private.attendance_outbox(created_at,id) WHERE processed_at IS NULL;
GRANT SELECT ON attendance_private.qr_keys TO markora_runtime;
GRANT SELECT, INSERT ON attendance_private.attendance_events, attendance_private.hw_events,
  attendance_private.hw_event_decisions, attendance_private.request_receipts TO markora_runtime;
GRANT SELECT, INSERT, UPDATE ON attendance_private.attendance_challenges,
  attendance_private.attendance_sessions, attendance_private.review_items TO markora_runtime;
GRANT SELECT, INSERT ON attendance_private.attendance_outbox TO markora_runtime;
GRANT UPDATE (processed_at) ON attendance_private.attendance_outbox TO markora_runtime;
GRANT SELECT, INSERT, DELETE ON attendance_private.hw_nonces TO markora_runtime;
