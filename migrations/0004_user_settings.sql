-- Per-user preferences. time_zone is an IANA name, e.g. Europe/Rome; NULL until the user sets it.
CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  time_zone TEXT,
  updated_at INTEGER NOT NULL
);
