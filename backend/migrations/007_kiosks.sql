CREATE TABLE markora.kiosks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  pairing_code_hash text UNIQUE,
  pairing_expiry timestamptz NOT NULL,
  pairing_used_at timestamptz,
  session_token_hash text UNIQUE,
  session_expires_at timestamptz,
  revoked_at timestamptz,
  FOREIGN KEY (organization_id, outlet_id) REFERENCES markora.outlets (organization_id, id),
  CHECK ((session_token_hash IS NULL) = (session_expires_at IS NULL)),
  CHECK (pairing_used_at IS NULL OR pairing_code_hash IS NULL)
);

CREATE INDEX kiosks_outlet_idx ON markora.kiosks (organization_id, outlet_id);
