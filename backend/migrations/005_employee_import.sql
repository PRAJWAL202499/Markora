CREATE TABLE markora.bulk_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  type text NOT NULL,
  validated_payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY (organization_id, actor_id) REFERENCES markora.users (organization_id, id)
);

CREATE INDEX bulk_previews_actor_expiry_idx
  ON markora.bulk_previews (organization_id, actor_id, type, expires_at);
