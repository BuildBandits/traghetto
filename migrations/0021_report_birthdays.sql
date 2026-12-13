-- E-mail report: show Google birthdays (eventType "birthday"). Off by default.
ALTER TABLE email_reports ADD COLUMN include_birthdays INTEGER NOT NULL DEFAULT 0;
