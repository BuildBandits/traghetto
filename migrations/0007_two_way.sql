-- Milestone 0.4.0: two-way synchronization (ADR 0009).
-- For two-way profiles, source_event_id holds the side A event id and dest_event_id the side B id.
-- origin: side the event was born on ('a' or 'b'); NULL means 'a' (one-way rows).
-- baseline: JSON of the synchronized fields last agreed on, in the origin's view; NULL until the
-- first two-way run, which initializes it from the origin event.
ALTER TABLE event_mappings ADD COLUMN origin TEXT CHECK (origin IN ('a', 'b'));
ALTER TABLE event_mappings ADD COLUMN baseline TEXT;

-- Same-field conflicts resolved automatically (origin wins) or left for manual resolution.
-- Holds only synchronized field values, kept 30 days like run history.
CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  a_event_id TEXT NOT NULL,
  b_event_id TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('a', 'b')),
  field TEXT NOT NULL,
  origin_value TEXT,
  other_value TEXT,
  resolution TEXT NOT NULL CHECK (resolution IN ('origin_wins', 'pending')),
  created_at INTEGER NOT NULL
);
CREATE INDEX sync_conflicts_user_created ON sync_conflicts(user_id, created_at);
