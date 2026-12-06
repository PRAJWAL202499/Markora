CREATE TABLE markora.attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  check_in timestamptz,
  check_out timestamptz,
  status text NOT NULL CHECK (status IN (
    'NOT_STARTED', 'CHECKED_IN', 'PRESENT', 'HALF_DAY', 'ABSENT', 'INCOMPLETE',
    'EARLY_OUT_PENDING', 'HOLIDAY', 'HOLIDAY_WORK_PENDING', 'HOLIDAY_WORKED'
  )),
  late boolean NOT NULL DEFAULT false,
  credit numeric CHECK (credit IN (0, 0.5, 1)),
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  cutoff_at timestamptz NOT NULL,
  applied_schedule_snapshot jsonb NOT NULL,
  UNIQUE (employee_id, work_date),
  UNIQUE (organization_id, outlet_id, employee_id, id),
  FOREIGN KEY (organization_id, employee_id, outlet_id)
    REFERENCES markora.employees (organization_id, id, outlet_id),
  CHECK (check_out >= check_in),
  CHECK (scheduled_end > scheduled_start AND cutoff_at BETWEEN scheduled_start AND scheduled_end)
);

CREATE INDEX attendance_outlet_date_idx ON markora.attendance (organization_id, outlet_id, work_date);
CREATE INDEX attendance_unresolved_idx ON markora.attendance (employee_id, work_date)
  WHERE status IN ('CHECKED_IN', 'INCOMPLETE');

CREATE TABLE markora.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  attendance_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('EARLY_OUT', 'MISSING_OUT', 'HOLIDAY_WORK')),
  state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'RESOLVED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid,
  FOREIGN KEY (organization_id, outlet_id, employee_id, attendance_id)
    REFERENCES markora.attendance (organization_id, outlet_id, employee_id, id),
  FOREIGN KEY (organization_id, resolved_by) REFERENCES markora.users (organization_id, id),
  CHECK ((state = 'RESOLVED') = (resolved_at IS NOT NULL)),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL))
);

CREATE UNIQUE INDEX reviews_one_open_idx ON markora.reviews (attendance_id, type) WHERE state = 'OPEN';
CREATE INDEX reviews_open_scope_idx ON markora.reviews (organization_id, outlet_id, created_at) WHERE state = 'OPEN';
