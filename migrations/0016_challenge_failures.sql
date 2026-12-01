-- Wrong codes per half-finished password sign-in: after five the sign-in must start again.
ALTER TABLE auth_challenges ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
