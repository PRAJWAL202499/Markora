CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA markora;

CREATE TABLE markora.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code = lower(code) AND code <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  employee_code_counter integer NOT NULL DEFAULT 0 CHECK (employee_code_counter >= 0)
);

CREATE TABLE markora.organization_settings (
  organization_id uuid PRIMARY KEY REFERENCES markora.organizations (id),
  qr_interval_seconds smallint NOT NULL DEFAULT 30 CHECK (qr_interval_seconds BETWEEN 5 AND 30),
  late_allowance_minutes integer NOT NULL CHECK (late_allowance_minutes >= 0),
  weekly_export_day smallint CHECK (weekly_export_day BETWEEN 1 AND 7),
  weekly_export_time time,
  settings_version integer NOT NULL DEFAULT 1 CHECK (settings_version > 0)
);

CREATE TABLE markora.outlets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES markora.organizations (id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  UNIQUE (organization_id, id)
);

CREATE TABLE markora.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES markora.organizations (id),
  outlet_id uuid,
  username text NOT NULL CHECK (username = lower(username) AND username <> ''),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('SUPER_ADMIN', 'OUTLET_ADMIN', 'EMPLOYEE')),
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  email text,
  email_verified_at timestamptz,
  UNIQUE (organization_id, username),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, outlet_id),
  FOREIGN KEY (organization_id, outlet_id) REFERENCES markora.outlets (organization_id, id),
  CHECK ((role = 'SUPER_ADMIN') = (outlet_id IS NULL)),
  CHECK (email_verified_at IS NULL OR email IS NOT NULL)
);

CREATE TABLE markora.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  organization_id uuid NOT NULL REFERENCES markora.organizations (id),
  outlet_id uuid NOT NULL,
  employee_code text NOT NULL,
  full_name text NOT NULL CHECK (btrim(full_name) <> ''),
  UNIQUE (organization_id, employee_code),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, outlet_id),
  FOREIGN KEY (organization_id, user_id, outlet_id)
    REFERENCES markora.users (organization_id, id, outlet_id)
);

CREATE TABLE markora.employee_active_periods (
  organization_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  active_from date NOT NULL,
  active_to date,
  PRIMARY KEY (employee_id, active_from),
  FOREIGN KEY (organization_id, employee_id) REFERENCES markora.employees (organization_id, id),
  CHECK (active_to IS NULL OR active_from < active_to),
  EXCLUDE USING gist (employee_id WITH =, daterange(active_from, active_to, '[)') WITH &&)
);

CREATE TABLE markora.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES markora.organizations (id),
  outlet_id uuid NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, outlet_id),
  FOREIGN KEY (organization_id, outlet_id) REFERENCES markora.outlets (organization_id, id)
);

CREATE TABLE markora.shift_versions (
  organization_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  start_time time NOT NULL,
  end_time time NOT NULL,
  PRIMARY KEY (shift_id, effective_from),
  FOREIGN KEY (organization_id, shift_id) REFERENCES markora.shifts (organization_id, id),
  CHECK (effective_to IS NULL OR effective_from < effective_to),
  EXCLUDE USING gist (shift_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);

CREATE TABLE markora.shift_assignments (
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  start_time_override time,
  end_time_override time,
  PRIMARY KEY (employee_id, effective_from),
  FOREIGN KEY (organization_id, employee_id, outlet_id)
    REFERENCES markora.employees (organization_id, id, outlet_id),
  FOREIGN KEY (organization_id, shift_id, outlet_id)
    REFERENCES markora.shifts (organization_id, id, outlet_id),
  CHECK (effective_to IS NULL OR effective_from < effective_to),
  EXCLUDE USING gist (employee_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);

CREATE TABLE markora.sessions (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (organization_id, user_id) REFERENCES markora.users (organization_id, id)
);
CREATE INDEX sessions_active_user_idx ON markora.sessions (organization_id, user_id) WHERE revoked_at IS NULL;

CREATE TABLE markora.auth_tokens (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'RESET')),
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (organization_id, user_id) REFERENCES markora.users (organization_id, id)
);
CREATE INDEX auth_tokens_unused_user_idx ON markora.auth_tokens (organization_id, user_id, purpose)
  WHERE used_at IS NULL;
