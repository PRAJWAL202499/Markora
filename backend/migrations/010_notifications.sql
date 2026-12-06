CREATE TABLE markora.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  recipient_user_id uuid NOT NULL,
  type text NOT NULL,
  related_id uuid NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL,
  UNIQUE (organization_id, recipient_user_id, type, related_id),
  FOREIGN KEY (organization_id, recipient_user_id) REFERENCES markora.users (organization_id, id)
);

CREATE INDEX notifications_recipient_date_idx
  ON markora.notifications (organization_id, recipient_user_id, created_at DESC, id DESC);
