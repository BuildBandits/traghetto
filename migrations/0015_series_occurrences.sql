-- Two-way recurring series (docs/architecture/two-way-series.md): per-occurrence baselines,
-- keyed by the series pair (its side-A master id) and the occurrence's original start.
CREATE TABLE series_occurrences (
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  a_master_id TEXT NOT NULL,
  original_start TEXT NOT NULL,
  a_event_id TEXT,
  b_event_id TEXT,
  baseline TEXT NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, a_master_id, original_start)
);

-- Two-way profiles ignored the recurrence option until now and copied occurrences. Make that
-- explicit, so shipping two-way series never converts a profile without a preview.
UPDATE sync_profiles SET options = json_set(options, '$.recurrence', 'occurrences')
  WHERE direction = 'bidirectional';
