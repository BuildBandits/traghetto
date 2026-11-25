-- Milestone 0.3.0: one-way sync profiles, event mappings and run history (ADR 0008).
-- No installation has profiles yet, so the 0.1.0 placeholder tables are recreated.

DROP TABLE sync_jobs;
DROP TABLE sync_profiles;

CREATE TABLE sync_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'a_to_b' CHECK (direction IN ('a_to_b', 'b_to_a', 'bidirectional')),
  -- Side A is the source for a_to_b.
  a_connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  a_calendar_id TEXT NOT NULL,
  a_calendar_name TEXT NOT NULL,
  b_connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  b_calendar_id TEXT NOT NULL,
  b_calendar_name TEXT NOT NULL,
  window_past_days INTEGER NOT NULL DEFAULT 15 CHECK (window_past_days BETWEEN 0 AND 365),
  window_future_days INTEGER NOT NULL DEFAULT 90 CHECK (window_future_days BETWEEN 1 AND 365),
  interval_minutes INTEGER NOT NULL DEFAULT 5 CHECK (interval_minutes IN (5, 10, 15, 30, 60)),
  -- JSON: field mapping, privacy and filter options (validated by the application).
  options TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  previewed_at INTEGER,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_success_at INTEGER,
  health_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health_status IN ('unknown', 'healthy', 'degraded', 'reauth_required', 'paused')),
  -- Machine-readable reason when degraded or paused, e.g. 'bulk_delete_confirmation'.
  health_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, a_calendar_id, b_calendar_id)
);
CREATE INDEX sync_profiles_user_id ON sync_profiles(user_id);
CREATE INDEX sync_profiles_due ON sync_profiles(enabled, next_run_at);

CREATE TABLE sync_jobs (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL
    CHECK (status IN ('queued', 'running', 'deferred', 'succeeded', 'failed')),
  lease_owner TEXT,
  lease_expires_at INTEGER,
  attempt INTEGER NOT NULL DEFAULT 0,
  error_category TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE UNIQUE INDEX sync_jobs_one_active_per_profile
  ON sync_jobs(profile_id) WHERE status IN ('queued', 'running', 'deferred');
CREATE INDEX sync_jobs_user_id ON sync_jobs(user_id);

CREATE TABLE event_mappings (
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  source_event_id TEXT NOT NULL,
  dest_event_id TEXT NOT NULL,
  -- SHA-256 of the normalized fields last written to the destination.
  content_hash TEXT NOT NULL,
  -- Start of the source event (ISO date or date-time), for window decisions.
  source_start TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dest_deleted', 'out_of_window')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, source_event_id)
);

-- One row per run: aggregated counters only, no event content (spec section 6).
CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual', 'continuation')),
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT CHECK (outcome IN ('succeeded', 'partial', 'failed', 'paused')),
  created INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  provider_calls INTEGER NOT NULL DEFAULT 0,
  error_category TEXT
);
CREATE INDEX sync_runs_profile_started ON sync_runs(profile_id, started_at);
CREATE INDEX sync_runs_user_started ON sync_runs(user_id, started_at);
