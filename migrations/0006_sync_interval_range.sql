-- Sync interval from 5 minutes to 1 day. The old interval_minutes column has a CHECK limited
-- to 5-60 that SQLite cannot alter; rebuilding sync_profiles would cascade-delete event
-- mappings, so a new column replaces it and interval_minutes is no longer read.
ALTER TABLE sync_profiles ADD COLUMN sync_interval_minutes INTEGER NOT NULL DEFAULT 30
  CHECK (sync_interval_minutes BETWEEN 5 AND 1440);
UPDATE sync_profiles SET sync_interval_minutes = interval_minutes;
