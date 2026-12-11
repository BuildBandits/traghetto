-- "Send now" on the e-mail report: instant of the last manual request (rate limit).
ALTER TABLE email_reports ADD COLUMN manual_requested_at INTEGER;
