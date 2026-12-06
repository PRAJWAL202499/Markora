CREATE TABLE markora.request_receipts (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  operation text NOT NULL,
  request_id text NOT NULL,
  payload_hash text NOT NULL,
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (organization_id, actor_id, operation, request_id),
  FOREIGN KEY (organization_id, actor_id) REFERENCES markora.users (organization_id, id)
);
