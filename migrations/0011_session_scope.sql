-- Milestone 0.5.0: password sign-in always needs a second factor (ADR 0011). A password sign-in
-- without any enrolled factor gets an 'enroll' session that can only set one up.
ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'full'
  CHECK (scope IN ('full', 'enroll'));
