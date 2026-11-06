CREATE TABLE local_credentials (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  salt bytea NOT NULL CHECK (octet_length(salt) = 16),
  verifier bytea NOT NULL CHECK (octet_length(verifier) = 64),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE local_credentials ENABLE ROW LEVEL SECURITY;
CREATE POLICY local_credentials_owner ON local_credentials
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));
GRANT SELECT, INSERT ON local_credentials TO etravel_runtime;
