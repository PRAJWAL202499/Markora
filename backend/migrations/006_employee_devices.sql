CREATE TABLE markora.employee_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  public_key bytea NOT NULL,
  key_fingerprint text NOT NULL,
  label text NOT NULL CHECK (btrim(label) <> ''),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approved_at timestamptz,
  approved_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  UNIQUE (employee_id, key_fingerprint),
  FOREIGN KEY (organization_id, employee_id) REFERENCES markora.employees (organization_id, id),
  FOREIGN KEY (organization_id, approved_by) REFERENCES markora.users (organization_id, id),
  FOREIGN KEY (organization_id, revoked_by) REFERENCES markora.users (organization_id, id),
  CHECK ((approved_at IS NULL) = (approved_by IS NULL)),
  CHECK (status <> 'APPROVED' OR approved_at IS NOT NULL),
  CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);

CREATE UNIQUE INDEX employee_devices_one_approved_idx ON markora.employee_devices (employee_id)
  WHERE status = 'APPROVED';
