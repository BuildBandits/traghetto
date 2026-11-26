-- Milestone 0.5.0: additional users by invitation (ADR 0011).
CREATE TABLE invitations (
  -- SHA-256 of the token in the invitation link; the token itself is shown once.
  token_hash TEXT PRIMARY KEY,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Suggested display name, editable by the invitee.
  name TEXT,
  -- The user being created; set when the invitee starts registering a passkey.
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  revoked_at INTEGER
);
