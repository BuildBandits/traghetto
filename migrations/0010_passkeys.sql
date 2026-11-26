-- Milestone 0.5.0: passkeys (WebAuthn), ADR 0011.

CREATE TABLE auth_passkeys (
  -- Credential id, base64url.
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- COSE public key, base64url. Public by nature; not sealed.
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  -- JSON array of transports reported at registration.
  transports TEXT,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX auth_passkeys_user_id ON auth_passkeys(user_id);
