-- Published calendar links (ICS) as read-only sources (ADR 0015).
-- The connections table is not rebuilt to widen the CHECK on provider: dropping it would cascade
-- and delete every profile, also inside a transaction. A row with a link stores a placeholder
-- provider, and kind says what it really is: read kind, never provider.

-- Sealed link (ADR 0007). NULL for Microsoft and Google accounts.
ALTER TABLE connections ADD COLUMN ics_url TEXT;
ALTER TABLE connections ADD COLUMN kind TEXT
  GENERATED ALWAYS AS (CASE WHEN ics_url IS NULL THEN provider ELSE 'ics' END) VIRTUAL;

-- iCalendar UID of a copy made in Microsoft 365, to recognize it in a calendar link.
ALTER TABLE event_mappings ADD COLUMN dest_ical_uid TEXT;
