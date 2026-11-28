-- Administrative records only. Transport authentication and ingestion are P03.
-- Display pairing, credentials and QR production are P04.
CREATE TABLE attendance_private.displays (
  id uuid PRIMARY KEY,
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  created_by uuid NOT NULL REFERENCES attendance_private.users(id),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'UNPAIRED' CHECK (status IN ('UNPAIRED', 'ACTIVE', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES attendance_private.users(id),
  revoke_reason text,
  CHECK (status <> 'REVOKED' OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
CREATE INDEX displays_outlet ON attendance_private.displays(outlet_id, id);
CREATE TABLE attendance_private.hw_devices (
  id uuid PRIMARY KEY,
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  created_by uuid NOT NULL REFERENCES attendance_private.users(id),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9_-]{1,64}$'),
  sensor_epoch bigint NOT NULL DEFAULT 0 CHECK (sensor_epoch BETWEEN 0 AND 9007199254740991),
  config_version bigint NOT NULL DEFAULT 0 CHECK (config_version BETWEEN 0 AND 9007199254740991),
  last_seen timestamptz,
  firmware_version text,
  queue_depth bigint NOT NULL DEFAULT 0 CHECK (queue_depth BETWEEN 0 AND 9007199254740991),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES attendance_private.users(id),
  revoke_reason text,
  CHECK (status <> 'REVOKED' OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
CREATE INDEX hardware_outlet ON attendance_private.hw_devices(outlet_id, id);
CREATE TABLE attendance_private.hw_keys (
  device_id uuid NOT NULL REFERENCES attendance_private.hw_devices(id),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9_-]{1,64}$'),
  secret_encrypted text NOT NULL CHECK (secret_encrypted LIKE 'v1.%'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (device_id, key_id)
);
ALTER TABLE attendance_private.hw_devices ADD CONSTRAINT hardware_current_key
FOREIGN KEY (id, key_id) REFERENCES attendance_private.hw_keys(device_id, key_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE attendance_private.fingerprint_bindings (
  id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES attendance_private.hw_devices(id),
  slot bigint NOT NULL CHECK (slot BETWEEN 0 AND 9007199254740991),
  sensor_epoch bigint NOT NULL CHECK (sensor_epoch BETWEEN 0 AND 9007199254740991),
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  employee_id uuid NOT NULL,
  employee_role text NOT NULL DEFAULT 'EMPLOYEE' CHECK (employee_role = 'EMPLOYEE'),
  active boolean NOT NULL DEFAULT true,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  created_by uuid NOT NULL REFERENCES attendance_private.users(id),
  revoke_reason text,
  FOREIGN KEY (employee_id, employee_role) REFERENCES attendance_private.users(id, role),
  UNIQUE (device_id, revision),
  CHECK ((active AND valid_until IS NULL) OR (NOT active AND valid_until IS NOT NULL AND valid_until >= valid_from))
);
CREATE UNIQUE INDEX binding_one_live_slot ON attendance_private.fingerprint_bindings(device_id, slot) WHERE active;
CREATE INDEX binding_employee ON attendance_private.fingerprint_bindings(employee_id) WHERE active;
GRANT SELECT, INSERT, UPDATE ON
  attendance_private.displays, attendance_private.hw_devices,
  attendance_private.hw_keys TO markora_runtime;
GRANT SELECT, INSERT ON attendance_private.fingerprint_bindings TO markora_runtime;
-- Keep historical terminal/slot/epoch/revision/employee facts immutable.
GRANT UPDATE (active, valid_until, revoke_reason) ON attendance_private.fingerprint_bindings TO markora_runtime;
