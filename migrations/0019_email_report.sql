-- Periodic e-mail report (ADR 0014): one row per user, off unless confirmed.
CREATE TABLE email_reports (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'suspended')),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly')),
  -- ISO weekday 1 (Monday) to 7 (Sunday); weekly reports only.
  weekday INTEGER CHECK (weekday BETWEEN 1 AND 7),
  hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  language TEXT NOT NULL CHECK (language IN ('en', 'it')),
  address TEXT NOT NULL,
  confirm_code_hash TEXT,
  confirm_expires_at INTEGER,
  confirm_attempts INTEGER NOT NULL DEFAULT 0,
  -- JSON array of { connectionId, calendarId, name }, at most 10.
  calendars TEXT NOT NULL,
  -- Local date (YYYY-MM-DD, user's zone) of the last period sent.
  last_sent_period TEXT,
  -- Instant of the last report sent: "new conflicts since".
  last_report_at INTEGER,
  suspended_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX email_reports_status ON email_reports(status);
