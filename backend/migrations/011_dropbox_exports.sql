CREATE TABLE markora.dropbox_connections (
  organization_id uuid PRIMARY KEY REFERENCES markora.organizations (id),
  account_id text,
  encrypted_refresh_token bytea,
  connected_at timestamptz,
  next_weekly_at timestamptz,
  next_monthly_at timestamptz,
  CHECK (encrypted_refresh_token IS NULL OR (account_id IS NOT NULL AND connected_at IS NOT NULL))
);

CREATE TABLE markora.dropbox_oauth_states (
  state_hash text PRIMARY KEY,
  organization_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL,
  session_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (organization_id, user_id) REFERENCES markora.users (organization_id, id)
);

CREATE TABLE markora.export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES markora.organizations (id),
  type text NOT NULL CHECK (type IN ('WEEKLY', 'MONTHLY')),
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  due_at timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  path text NOT NULL,
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'FAILED', 'SUCCEEDED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  last_success timestamptz,
  UNIQUE (organization_id, type, period_end),
  UNIQUE (organization_id, path)
);

CREATE INDEX export_jobs_due_idx ON markora.export_jobs (due_at, id) WHERE status = 'QUEUED';
CREATE INDEX export_jobs_history_idx ON markora.export_jobs (organization_id, period_end DESC, id);
