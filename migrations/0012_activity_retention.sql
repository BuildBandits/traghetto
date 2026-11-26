-- Milestone 0.5.0: per-user retention of activity (sync runs) and conflicts, in days.
ALTER TABLE user_settings ADD COLUMN activity_retention_days INTEGER NOT NULL DEFAULT 30
  CHECK (activity_retention_days IN (7, 30, 90));
