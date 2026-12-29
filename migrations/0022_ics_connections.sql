-- Published calendar links (ICS) as read-only sources (ADR 0015).
-- The connections table is not rebuilt to widen the CHECK on provider: dropping it would cascade
-- and delete every profile, also inside a transaction. A row with a link stores a placeholder
-- provider, and kind says what it really is: read kind, never provider.

-- Sealed link (ADR 0007). NULL for Microsoft and Google accounts.
ALTER TABLE connections ADD COLUMN ics_url TEXT;
ALTER TABLE connections ADD COLUMN kind TEXT
  GENERATED ALWAYS AS (CASE WHEN ics_url IS NULL THEN provider ELSE 'ics' END) VIRTUAL;

-- iCalendar UIDs of the copies made in Microsoft 365, to recognize them in a calendar link.
CREATE TABLE copy_ical_uids (
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  ical_uid TEXT NOT NULL,
  PRIMARY KEY (profile_id, ical_uid)
);
