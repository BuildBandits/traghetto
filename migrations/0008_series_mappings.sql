-- Milestone 0.4.0: recurring series as series (ADR 0010).
-- kind: 'event' = one copied event or occurrence; 'series' = a copied series master;
-- 'series_unsupported' = a source series whose rule cannot be converted, copied as occurrences.
-- For series rows content_hash fingerprints the series' instances in the window.
ALTER TABLE event_mappings ADD COLUMN kind TEXT NOT NULL DEFAULT 'event'
  CHECK (kind IN ('event', 'series', 'series_unsupported'));
