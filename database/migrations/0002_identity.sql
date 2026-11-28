-- P02 identity and provisioning. No attendance transitions, QR or archival.
CREATE TABLE attendance_private.outlets (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{2,30}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  timezone text NOT NULL CHECK (length(timezone) BETWEEN 1 AND 100),
  active boolean NOT NULL DEFAULT true,
  policy_version integer NOT NULL DEFAULT 0 CHECK (policy_version >= 0),
  first_accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION attendance_private.validate_outlet_timezone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid IANA timezone' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.first_accepted_at IS NOT NULL AND NEW.timezone <> OLD.timezone THEN
    RAISE EXCEPTION 'Historical outlet timezone is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER outlet_timezone BEFORE INSERT OR UPDATE ON attendance_private.outlets
FOR EACH ROW EXECUTE FUNCTION attendance_private.validate_outlet_timezone();

CREATE TABLE attendance_private.users (
  id uuid PRIMARY KEY,
  login text NOT NULL UNIQUE CHECK (login = lower(btrim(login)) AND length(login) BETWEEN 3 AND 120),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  role text NOT NULL CHECK (role IN ('EMPLOYEE', 'OUTLET_ADMIN', 'SUPER_ADMIN')),
  active boolean NOT NULL DEFAULT true,
  password_hash text CHECK (password_hash IS NULL OR password_hash LIKE '$argon2id$%'),
  auth_version integer NOT NULL DEFAULT 0 CHECK (auth_version >= 0),
  failed_logins integer NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, role)
);
CREATE TABLE attendance_private.outlet_memberships (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  enabled boolean NOT NULL DEFAULT true,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz CHECK (valid_until IS NULL OR valid_until >= valid_from),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE UNIQUE INDEX membership_one_open ON attendance_private.outlet_memberships(user_id) WHERE valid_until IS NULL;
CREATE INDEX memberships_outlet ON attendance_private.outlet_memberships(outlet_id, user_id) WHERE enabled AND valid_until IS NULL;

CREATE TABLE attendance_private.attendance_state (
  employee_id uuid PRIMARY KEY,
  employee_role text NOT NULL DEFAULT 'EMPLOYEE' CHECK (employee_role = 'EMPLOYEE'),
  state text NOT NULL DEFAULT 'OUT' CHECK (state IN ('OUT', 'IN')),
  version bigint NOT NULL DEFAULT 0 CHECK (version BETWEEN 0 AND 9007199254740991),
  projection_version bigint NOT NULL DEFAULT 0 CHECK (projection_version BETWEEN 0 AND 9007199254740991),
  open_session_id uuid,
  current_outlet_id uuid REFERENCES attendance_private.outlets(id),
  last_accepted_at timestamptz,
  FOREIGN KEY (employee_id, employee_role) REFERENCES attendance_private.users(id, role),
  CHECK ((state = 'OUT' AND open_session_id IS NULL) OR (state = 'IN' AND open_session_id IS NOT NULL))
);

CREATE TABLE attendance_private.employee_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  user_role text NOT NULL DEFAULT 'EMPLOYEE' CHECK (user_role = 'EMPLOYEE'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  public_key_pem text NOT NULL CHECK (length(public_key_pem) <= 2000 AND public_key_pem LIKE '-----BEGIN PUBLIC KEY-----%'),
  key_fingerprint text NOT NULL CHECK (key_fingerprint ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REJECTED', 'REVOKED')),
  replacement_of uuid,
  replacement_requested_at timestamptz,
  replacement_request_id uuid UNIQUE,
  approved_by uuid REFERENCES attendance_private.users(id),
  approved_at timestamptz,
  revoked_at timestamptz,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, user_role) REFERENCES attendance_private.users(id, role),
  UNIQUE (id, user_id),
  FOREIGN KEY (replacement_of, user_id) REFERENCES attendance_private.employee_devices(id, user_id),
  CHECK (status <> 'ACTIVE' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND revoked_at IS NULL)),
  CHECK (status NOT IN ('REVOKED', 'REJECTED') OR revoked_at IS NOT NULL),
  CHECK ((replacement_of IS NULL) = (replacement_requested_at IS NULL)),
  CHECK ((replacement_of IS NULL) = (replacement_request_id IS NULL))
);
CREATE UNIQUE INDEX device_one_active ON attendance_private.employee_devices(user_id) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX device_active_key_unique ON attendance_private.employee_devices(key_fingerprint) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX device_one_pending ON attendance_private.employee_devices(user_id) WHERE status = 'PENDING';
CREATE INDEX devices_owner ON attendance_private.employee_devices(user_id, id);

CREATE TABLE attendance_private.auth_sessions (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  membership_id uuid,
  channel text NOT NULL CHECK (channel IN ('BROWSER', 'NATIVE')),
  device_id uuid,
  scope text NOT NULL CHECK (scope IN ('BOOTSTRAP', 'FULL')),
  auth_version integer NOT NULL CHECK (auth_version >= 0),
  csrf_hash text CHECK (csrf_hash IS NULL OR csrf_hash ~ '^[0-9a-f]{64}$'),
  mfa_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz,
  revoke_reason text,
  FOREIGN KEY (membership_id, user_id) REFERENCES attendance_private.outlet_memberships(id, user_id),
  FOREIGN KEY (device_id, user_id) REFERENCES attendance_private.employee_devices(id, user_id),
  CHECK ((channel = 'BROWSER' AND device_id IS NULL AND csrf_hash IS NOT NULL)
      OR (channel = 'NATIVE' AND csrf_hash IS NULL)),
  CHECK (channel <> 'NATIVE' OR scope <> 'FULL' OR device_id IS NOT NULL)
);
CREATE INDEX sessions_user ON attendance_private.auth_sessions(user_id, id);
CREATE INDEX sessions_device ON attendance_private.auth_sessions(device_id) WHERE revoked_at IS NULL;
CREATE TABLE attendance_private.refresh_tokens (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  session_id uuid NOT NULL REFERENCES attendance_private.auth_sessions(id),
  parent_token_id uuid,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
  used_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (id, session_id),
  FOREIGN KEY (parent_token_id, session_id) REFERENCES attendance_private.refresh_tokens(id, session_id)
);
CREATE UNIQUE INDEX refresh_one_child ON attendance_private.refresh_tokens(parent_token_id) WHERE parent_token_id IS NOT NULL;
CREATE INDEX refresh_session ON attendance_private.refresh_tokens(session_id);
CREATE TABLE attendance_private.password_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('ACTIVATION', 'RESET')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
  consumed_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX password_tokens_user ON attendance_private.password_tokens(user_id);
CREATE UNIQUE INDEX password_one_unused ON attendance_private.password_tokens(user_id) WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE attendance_private.admin_mfa (
  user_id uuid PRIMARY KEY REFERENCES attendance_private.users(id),
  secret_encrypted text NOT NULL CHECK (secret_encrypted LIKE 'v1.%'),
  recovery_generation uuid NOT NULL,
  setup_expires_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  last_used_step bigint NOT NULL DEFAULT -1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE attendance_private.mfa_recovery_codes (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  generation uuid NOT NULL,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recovery_user ON attendance_private.mfa_recovery_codes(user_id, generation);
-- Distributed counters retain only keyed hashes, never IPs/logins/tokens.
CREATE TABLE attendance_private.auth_rate_limits (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  bucket bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
CREATE INDEX rates_bucket ON attendance_private.auth_rate_limits(bucket);
CREATE TABLE attendance_private.system_provisioning (
  id smallint PRIMARY KEY CHECK (id = 1),
  initial_user_id uuid NOT NULL REFERENCES attendance_private.users(id),
  provisioned_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE attendance_private.audit_log (
  id uuid PRIMARY KEY,
  actor_type text NOT NULL CHECK (actor_type IN ('USER', 'OPERATOR', 'SYSTEM')),
  actor_id uuid,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
  target_id uuid,
  outlet_id uuid REFERENCES attendance_private.outlets(id),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  reason text,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_time ON attendance_private.audit_log(created_at DESC, id DESC);
CREATE INDEX audit_outlet_time ON attendance_private.audit_log(outlet_id, created_at DESC, id DESC);
CREATE FUNCTION attendance_private.deny_audit_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION 'Audit records are append only' USING ERRCODE = '42501';
END
$fn$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON attendance_private.audit_log
FOR EACH ROW EXECUTE FUNCTION attendance_private.deny_audit_mutation();

GRANT SELECT, INSERT, UPDATE ON
  attendance_private.outlets, attendance_private.users, attendance_private.outlet_memberships,
  attendance_private.attendance_state,
  attendance_private.auth_sessions, attendance_private.refresh_tokens,
  attendance_private.password_tokens, attendance_private.admin_mfa,
  attendance_private.mfa_recovery_codes, attendance_private.auth_rate_limits TO markora_runtime;
GRANT DELETE ON attendance_private.admin_mfa, attendance_private.auth_rate_limits TO markora_runtime;
GRANT SELECT, INSERT ON attendance_private.audit_log TO markora_runtime;
GRANT SELECT ON attendance_private.system_provisioning TO markora_runtime;
GRANT SELECT, INSERT ON attendance_private.employee_devices TO markora_runtime;
-- A registered device's owner and cryptographic identity never change.
GRANT UPDATE (status, replacement_of, replacement_requested_at, replacement_request_id,
  approved_by, approved_at, revoked_at, reason) ON attendance_private.employee_devices TO markora_runtime;
