-- P04 extends the P02 display records and P03 server-only ATT2 key store.
ALTER TABLE attendance_private.qr_keys ADD COLUMN is_current boolean NOT NULL DEFAULT false;
WITH current_keys AS (
  SELECT DISTINCT ON (outlet_id) outlet_id,key_id FROM attendance_private.qr_keys
  WHERE revoked_at IS NULL AND expires_at IS NULL AND issued_at<=now()
  ORDER BY outlet_id,issued_at DESC,key_id DESC
)
UPDATE attendance_private.qr_keys q SET is_current=true FROM current_keys c
WHERE q.outlet_id=c.outlet_id AND q.key_id=c.key_id;
CREATE UNIQUE INDEX qr_one_current_key ON attendance_private.qr_keys(outlet_id) WHERE is_current;
ALTER TABLE attendance_private.qr_keys ADD CONSTRAINT qr_current_key_live
  CHECK (NOT is_current OR (expires_at IS NULL AND revoked_at IS NULL));

ALTER TABLE attendance_private.displays
  ADD CONSTRAINT display_outlet_identity UNIQUE (id,outlet_id),
  ADD COLUMN config_version bigint NOT NULL DEFAULT 0 CHECK (config_version BETWEEN 0 AND 9007199254740991),
  ADD COLUMN app_version text CHECK (length(app_version)<=80),
  ADD COLUMN last_qr_interval bigint CHECK (last_qr_interval BETWEEN 0 AND 9007199254740991),
  ADD COLUMN last_heartbeat timestamptz,
  ADD COLUMN last_rate_limit_at timestamptz;

CREATE TABLE attendance_private.pairing_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  display_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES attendance_private.users(id),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  FOREIGN KEY (display_id,outlet_id) REFERENCES attendance_private.displays(id,outlet_id),
  CHECK (expires_at = issued_at + INTERVAL '10 minutes')
);
CREATE UNIQUE INDEX pairing_one_outstanding ON attendance_private.pairing_tokens(display_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE attendance_private.display_credentials (
  credential_hash text PRIMARY KEY CHECK (credential_hash ~ '^[0-9a-f]{64}$'),
  display_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  scopes text[] NOT NULL DEFAULT ARRAY['QR','HEARTBEAT']
    CHECK (cardinality(scopes) BETWEEN 1 AND 2 AND scopes <@ ARRAY['QR','HEARTBEAT']),
  issued_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (display_id,outlet_id) REFERENCES attendance_private.displays(id,outlet_id)
);
CREATE UNIQUE INDEX display_one_credential ON attendance_private.display_credentials(display_id) WHERE revoked_at IS NULL;
GRANT SELECT,INSERT,UPDATE ON attendance_private.qr_keys,
  attendance_private.pairing_tokens,attendance_private.display_credentials TO markora_runtime;
