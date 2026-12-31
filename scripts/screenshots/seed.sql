-- Fake data for the product site's screenshots. Placeholders only (contoso.com, fabrikam.com).
-- Run after the first sign-in, which creates the owner. Times are relative to "now".
-- Safe to run twice: it first removes its own rows (runs and conflicts go with the profiles).
-- ids: the owner is the user stored as instance_settings 'owner_user_id'.

DELETE FROM users WHERE id = 'user-bob';
DELETE FROM connections WHERE id IN ('conn-ms', 'conn-g', 'conn-ics');
DELETE FROM sync_profiles WHERE id IN ('prof-work', 'prof-family', 'prof-busy');

UPDATE users SET display_name = 'Alice'
  WHERE id = (SELECT value FROM instance_settings WHERE key = 'owner_user_id');
INSERT INTO users (id, display_name, created_at, updated_at)
  VALUES ('user-bob', 'Bob', strftime('%s','now') * 1000 - 86400000 * 12, strftime('%s','now') * 1000);
INSERT OR REPLACE INTO user_settings (user_id, time_zone, updated_at)
  VALUES ((SELECT value FROM instance_settings WHERE key = 'owner_user_id'), 'Europe/Rome', strftime('%s','now') * 1000);

INSERT INTO connections (id, user_id, provider, provider_subject, display_name, email, access, granted_scopes, status, created_at, updated_at)
SELECT 'conn-ms', value, 'microsoft', '00000000-0000-0000-0000-000000000000:00000000-0000-0000-0000-000000000001', 'Alice', 'alice@contoso.com', 'readwrite', '', 'active',
       strftime('%s','now') * 1000 - 86400000 * 40, strftime('%s','now') * 1000
  FROM instance_settings WHERE key = 'owner_user_id';
INSERT INTO connections (id, user_id, provider, provider_subject, display_name, email, access, granted_scopes, status, created_at, updated_at)
SELECT 'conn-g', value, 'google', '100000000000000000001', 'Alice', 'alice@fabrikam.com', 'readwrite', '', 'active',
       strftime('%s','now') * 1000 - 86400000 * 40, strftime('%s','now') * 1000
  FROM instance_settings WHERE key = 'owner_user_id';

-- A calendar link (ADR 0015): stored with a placeholder provider, "kind" reads the ics_url column.
INSERT INTO connections (id, user_id, provider, provider_subject, display_name, email, access, granted_scopes, status, created_at, updated_at, ics_url)
SELECT 'conn-ics', value, 'google', 'ics:screenshots', 'Project calendar', NULL, 'read', '', 'active',
       strftime('%s','now') * 1000 - 86400000 * 3, strftime('%s','now') * 1000, 'screenshot'
  FROM instance_settings WHERE key = 'owner_user_id';

-- Side A is the source of a one-way profile.
INSERT INTO sync_profiles (id, user_id, name, direction, a_connection_id, a_calendar_id, a_calendar_name, b_connection_id, b_calendar_id, b_calendar_name,
    window_past_days, window_future_days, sync_interval_minutes, options, enabled, previewed_at, next_run_at, last_run_at, last_success_at, health_status, created_at, updated_at)
SELECT 'prof-work', value, 'Work to personal', 'a_to_b', 'conn-ms', 'ms-cal-work', 'Calendar', 'conn-g', 'g-cal-personal', 'Personal',
    15, 90, 30, '{"copyDescription":false,"copyLocation":false,"recurrence":"series"}', 1,
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000 + 900000, strftime('%s','now') * 1000 - 900000, strftime('%s','now') * 1000 - 900000, 'healthy',
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000
  FROM instance_settings WHERE key = 'owner_user_id';
INSERT INTO sync_profiles (id, user_id, name, direction, a_connection_id, a_calendar_id, a_calendar_name, b_connection_id, b_calendar_id, b_calendar_name,
    window_past_days, window_future_days, sync_interval_minutes, options, enabled, previewed_at, next_run_at, last_run_at, last_success_at, health_status, created_at, updated_at)
SELECT 'prof-family', value, 'Family', 'bidirectional', 'conn-ms', 'ms-cal-family', 'Family', 'conn-g', 'g-cal-family', 'Family',
    15, 90, 15, '{"copyDescription":true,"copyLocation":true,"recurrence":"occurrences"}', 1,
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000 + 600000, strftime('%s','now') * 1000 - 300000, strftime('%s','now') * 1000 - 300000, 'healthy',
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000
  FROM instance_settings WHERE key = 'owner_user_id';
-- Google is side A (the source), Microsoft side B.
INSERT INTO sync_profiles (id, user_id, name, direction, a_connection_id, a_calendar_id, a_calendar_name, b_connection_id, b_calendar_id, b_calendar_name,
    window_past_days, window_future_days, sync_interval_minutes, options, enabled, previewed_at, next_run_at, last_run_at, last_success_at, health_status, created_at, updated_at)
SELECT 'prof-busy', value, 'Busy blocks', 'a_to_b', 'conn-g', 'g-cal-personal', 'Personal', 'conn-ms', 'ms-cal-work', 'Calendar',
    15, 90, 30, '{"copyDescription":false,"copyLocation":false,"skipFree":true,"privateCopiesB":true,"recurrence":"series"}', 1,
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000 + 1200000, strftime('%s','now') * 1000 - 600000, strftime('%s','now') * 1000 - 600000, 'healthy',
    strftime('%s','now') * 1000 - 86400000 * 30, strftime('%s','now') * 1000
  FROM instance_settings WHERE key = 'owner_user_id';

-- 30 days of runs, one every 30 minutes per profile. Mostly clean; a few with changes; two failures.
WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1439)
INSERT INTO sync_runs (id, profile_id, user_id, trigger, started_at, finished_at, outcome, created, updated, deleted, skipped, provider_calls, error_category, error_message)
SELECT p.id || '-' || n.i, p.id, p.user_id, 'schedule',
       strftime('%s','now') * 1000 - n.i * 1800000 - 60000,
       strftime('%s','now') * 1000 - n.i * 1800000 - 60000 + 2000 + (n.i * 37 % 1500),
       CASE WHEN (p.id = 'prof-work' AND n.i = 9) OR (p.id = 'prof-busy' AND n.i = 75) THEN 'failed' ELSE 'succeeded' END,
       CASE WHEN (n.i + p.rowid) % 7 = 0 THEN 1 + n.i % 3 ELSE 0 END,
       CASE WHEN (n.i * 5 + p.rowid) % 11 = 0 THEN 1 + n.i % 2 ELSE 0 END,
       CASE WHEN (n.i * 3 + p.rowid) % 37 = 0 THEN 1 ELSE 0 END,
       12 + n.i % 9,
       2 + n.i % 4,
       CASE WHEN p.id = 'prof-work' AND n.i = 9 THEN 'rate_limited' WHEN p.id = 'prof-busy' AND n.i = 75 THEN 'provider_unavailable' END,
       CASE WHEN p.id = 'prof-work' AND n.i = 9 THEN 'The provider asked to slow down; the run will be retried.'
            WHEN p.id = 'prof-busy' AND n.i = 75 THEN 'The provider was temporarily unavailable.' END
  FROM n JOIN sync_profiles p ON p.user_id = (SELECT value FROM instance_settings WHERE key = 'owner_user_id');

INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field, origin_value, other_value, resolution, created_at)
SELECT 'conf-1', 'prof-family', value, 'evt-a-1', 'evt-b-1', 'a', 'subject', '"Dentist appointment"', '"Dentist"', 'origin_wins', strftime('%s','now') * 1000 - 3600000
  FROM instance_settings WHERE key = 'owner_user_id';
INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field, origin_value, other_value, resolution, created_at)
SELECT 'conf-2', 'prof-family', value, 'evt-a-2', 'evt-b-2', 'b', 'location', '"Via Roma 1, Milano"', '"Home"', 'origin_wins', strftime('%s','now') * 1000 - 86400000
  FROM instance_settings WHERE key = 'owner_user_id';
INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field, origin_value, other_value, resolution, created_at)
SELECT 'conf-3', 'prof-family', value, 'evt-a-3', 'evt-b-3', 'a', 'start',
       '"t:' || (strftime('%s','now') * 1000 + 86400000 * 3 + 36000000) || '"', '"t:' || (strftime('%s','now') * 1000 + 86400000 * 3 + 32400000) || '"', 'pending', strftime('%s','now') * 1000 - 7200000
  FROM instance_settings WHERE key = 'owner_user_id';
