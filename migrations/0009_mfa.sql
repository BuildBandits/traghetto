-- Milestone 0.5.0: authenticator app (TOTP), recovery codes, short-lived sign-in challenges (ADR 0011).

CREATE TABLE auth_totp (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Base32 secret sealed with AES-GCM, purpose 'mfa' (ADR 0007).
  secret TEXT NOT NULL,
  -- NULL until the first code has been entered; an unconfirmed secret is never used to sign in.
  confirmed_at INTEGER,
  -- Last accepted time step, so the same code cannot be used twice.
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE auth_recovery_codes (
  -- SHA-256 of the normalized code; the code itself is shown once.
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX auth_recovery_codes_user_id ON auth_recovery_codes(user_id);

-- Single-use, 5-minute challenges bound to the client by a cookie holding a random id.
CREATE TABLE auth_challenges (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('mfa_login', 'passkey_login', 'passkey_register')),
  challenge TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX auth_challenges_expires_at ON auth_challenges(expires_at);
