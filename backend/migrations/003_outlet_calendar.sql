CREATE TABLE markora.outlet_schedules (
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  opening_time time NOT NULL,
  closing_time time NOT NULL,
  working_days smallint[] NOT NULL,
  PRIMARY KEY (outlet_id, effective_from),
  FOREIGN KEY (organization_id, outlet_id) REFERENCES markora.outlets (organization_id, id),
  CHECK (effective_to IS NULL OR effective_from < effective_to),
  CHECK (working_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  EXCLUDE USING gist (outlet_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);

CREATE TABLE markora.outlet_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  work_date date NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  UNIQUE (outlet_id, work_date),
  FOREIGN KEY (organization_id, outlet_id) REFERENCES markora.outlets (organization_id, id)
);
