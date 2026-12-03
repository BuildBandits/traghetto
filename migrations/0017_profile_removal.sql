-- Deleting a profile can also remove its copies (ADR 0012). Set while the copies are being
-- removed in the background; the profile row is deleted when none is left.
ALTER TABLE sync_profiles ADD COLUMN removing_at INTEGER;
