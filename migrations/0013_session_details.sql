-- Milestone 0.5.0: where each session is used from, shown in Settings → Sessions.
-- Refreshed at most every 10 minutes per session. Cleared with the session (expiry or sign-out).
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
ALTER TABLE sessions ADD COLUMN ip TEXT;
ALTER TABLE sessions ADD COLUMN country TEXT;
ALTER TABLE sessions ADD COLUMN city TEXT;
ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER;
