-- Optional customer-facing identity setup. Apply after bootstrap.sql to the
-- isolated app database before enabling self-service email.
CREATE TABLE IF NOT EXISTS hub_identity.email_actions (
  email text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('signup', 'recovery')),
  token_hash text NOT NULL UNIQUE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  password_fingerprint text,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (email, purpose),
  CHECK ((user_id IS NULL) = (password_fingerprint IS NULL)),
  CHECK (purpose <> 'recovery' OR user_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS local_email_actions_user ON hub_identity.email_actions(user_id);
CREATE INDEX IF NOT EXISTS local_email_actions_expiry ON hub_identity.email_actions(expires_at);
REVOKE ALL ON hub_identity.email_actions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON hub_identity.email_actions TO local_identity;
