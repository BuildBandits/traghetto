-- Replacing the authenticator app: the new secret waits here (sealed like `secret`) until a code
-- from the new app confirms it; until then the current app keeps working.
ALTER TABLE auth_totp ADD COLUMN pending_secret TEXT;
