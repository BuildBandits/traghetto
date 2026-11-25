-- Sanitized error message of a failed run, shown in Activity (spec section 20).
ALTER TABLE sync_runs ADD COLUMN error_message TEXT;
