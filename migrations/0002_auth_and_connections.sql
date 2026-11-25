-- Milestone 0.2.0: owner login, instance settings, OAuth transactions, provider connections.
-- Times are Unix epoch milliseconds. Secret values are sealed with AES-GCM (ADR 0007).

-- Failed login counters per client (SHA-256 of the IP), fixed window.
CREATE TABLE login_attempts (
  client_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  failures INTEGER NOT NULL
);

-- Instance-wide settings. OAuth client credentials entered in the setup wizard are stored here
-- as a sealed JSON value under keys like 'oauth_client:google'.
CREATE TABLE instance_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Short-lived, single-use OAuth authorization transactions bound to the signed-in user.
CREATE TABLE oauth_transactions (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('microsoft', 'google')),
  access TEXT NOT NULL CHECK (access IN ('read', 'readwrite')),
  code_verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX oauth_transactions_expires_at ON oauth_transactions(expires_at);

CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('microsoft', 'google')),
  -- Stable provider identity: Microsoft '<tid>:<oid>', Google '<sub>'. Never the e-mail alone.
  provider_subject TEXT NOT NULL,
  display_name TEXT,
  email TEXT,
  access TEXT NOT NULL CHECK (access IN ('read', 'readwrite')),
  granted_scopes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reauth_required')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, provider, provider_subject)
);
CREATE INDEX connections_user_id ON connections(user_id);

CREATE TABLE oauth_tokens (
  connection_id TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  access_expires_at INTEGER,
  -- Refresh coordination lease (ADR 0004).
  refresh_lease_owner TEXT,
  refresh_lease_expires_at INTEGER,
  updated_at INTEGER NOT NULL
);
