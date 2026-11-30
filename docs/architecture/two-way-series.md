# Two-way recurring series (design)

Status: approved 2026-11-30, implemented (0.6.0). Extends ADR 0009 (bidirectional sync) and ADR 0010
(recurring series), which so far applied series mode to one-way profiles only.

## Goal

A two-way profile in `recurrence: "series"` mode keeps recurring series as series on both sides:

- A series created on either side becomes a series on the other side.
- Changes to the series (master fields **and** the recurrence rule) flow both ways.
- Changes to single occurrences (moved, renamed, cancelled) flow both ways.
- Existing rules still apply: origin wins same-field conflicts, an edit beats a delete, meetings
  organized by someone else are never written, the bulk-delete guard, the privacy placeholder
  never flows back.

Existing two-way profiles stay in occurrences mode until the user switches (ADR 0010).

## Data model

### Series pairs: `event_mappings`, `kind = 'series'`

- `source_event_id` = series master on side A, `dest_event_id` = series master on side B,
  `origin` as for events.
- `baseline` (JSON):

  ```ts
  interface SeriesBaseline {
    // Master fields in the origin's view, exactly the two-way SyncedFields (subject, start, end,
    // free, location when copied); start/end are the master's (first occurrence) time keys.
    master: SyncedFields;
    rule: RuleWithWeekStart; // the agreed rule (packages/core/src/recurrence.ts)
    seen: { a: string; b: string }; // each side's rule as last read, canonical JSON
    timeZone: string | null; // the series' own zone
  }
  ```

- `content_hash` = `"<fingerprint A>|<fingerprint B>"`: fingerprints of each side's instances in
  the window (same idea as `series.ts`). When both match, the series is skipped without reading
  the masters.
- A series whose rule cannot be converted stays `kind = 'series_unsupported'`; its instances are
  synchronized by the existing per-occurrence two-way path.

### Occurrences: new table `series_occurrences`

```sql
CREATE TABLE series_occurrences (
  profile_id TEXT NOT NULL REFERENCES sync_profiles(id) ON DELETE CASCADE,
  a_master_id TEXT NOT NULL,       -- the series pair, by its side-A master id
  original_start TEXT NOT NULL,    -- time key of the occurrence's original start
  a_event_id TEXT,                 -- instance id on A (null once cancelled there)
  b_event_id TEXT,
  baseline TEXT NOT NULL,          -- SyncedFields JSON, as for two-way events
  cancelled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, a_master_id, original_start)
);
```

Why a new table instead of more `event_mappings` rows: SQLite cannot change the `kind` CHECK
constraint without rebuilding the table, and occurrences are keyed by original start (ADR 0010),
not by an event id, so `event_mappings`' key does not fit.

Rows exist only for occurrences inside the profile window; rows that leave the window are deleted
during the run. The migration only creates the table.

## Run flow

Order inside a run: deletion decisions, series, single events, creations. Budget rules as today
(`CALL_BUDGET` slice, continuation message when work is left).

1. **Scan** both windows (unchanged). Instances are grouped per side by `seriesId`. Single events
   and instances of `series_unsupported` series go through the existing two-way planner.

2. **Mapped series pair.** Compute each side's fingerprint.
   - Both equal to `content_hash`: skip, no calls.
   - Otherwise read both masters (2 calls) and merge at series level against the baseline:
     master fields and the rule are compared field by field, the rule as one value. Same field
     (or rule) changed on both sides: origin wins, logged in `sync_conflicts`. Write the master
     to the side(s) that need it.
   - Then, and only after master writes, re-list instances of every side that was written (the
     provider regenerates occurrences after a rule change). For each original start, merge the
     occurrence three-way against its `series_occurrences` baseline with the existing
     `mergePair`:
     - present on both sides: field merge, patch the side(s) that differ;
     - missing on one side only, present in the baseline: a cancellation; propagate it (delete the
       other side's instance). If the other side edited that occurrence since the baseline, the
       cancellation still wins and the lost edit is logged in `sync_conflicts` (owner decision
       2026-11-30: a cancelled occurrence cannot be restored reliably, see Edge cases). A copy-side
       cancellation of a protected series is not propagated; the copy stays cancelled and a note
       is logged;
     - missing on both sides, or new on both sides after a rule change: update the table only, no
       provider writes.
   - Store the new series baseline and `content_hash` only after the whole pair is reconciled.
     A pair interrupted by the budget is redone by the continuation run.

3. **New series** on one side (unmapped, not a copy): read the master, create the copy series on
   the other side, list the copy's instances, store occurrence baselines, then patch the
   exceptions the original already has.

4. **Mapped series missing from one side's scan:** read that master.
   - Really deleted: delete the other side's series (counts toward the bulk-delete guard).
   - Protected meeting survives: recreate the deleted copy.
   - Surviving series changed since the baseline: recreate (edit beats delete).

## Edge cases

- **Provider behavior on rule changes.** Checked 2026-11-30: neither the Graph nor the Google
  Calendar docs say what happens to existing exceptions and cancelled occurrences when a series'
  rule or start changes. The run does not depend on it: it always re-lists instances after writing
  a master and reconciles what the provider actually produced. Behavior must still be checked
  against real calendars before release.
- **Rule write rejected.** Graph documents `ErrorOccurrenceCrossingBoundary` (400) for occurrences
  that would cross adjacent ones. When a provider rejects a master write, the pair becomes
  `series_unsupported` with the provider's message as reason (visible warning, occurrences mode
  for that series) instead of failing every run.
- **Cancelled occurrences are not restored.** The Graph docs describe no way to restore a cancelled
  occurrence, so "edit beats delete" and "recreate protected meetings" apply to whole series and
  single events only. At occurrence level the cancellation wins (logged), and a copy-side
  cancellation of a protected series is not propagated (logged).
- **Rule comparison.** Providers may normalize the same rule differently (for example the week
  start). The baseline keeps, per side, the rule as last read (`seen.a`, `seen.b`); a side's rule
  changed only if it differs from its own last-seen value. After writing a rule, that side's
  master is read again to refresh its last-seen value.
- **Existing profiles.** Two-way profiles ignored the `recurrence` option until now. Migration 0015
  sets it to `occurrences` on every bidirectional profile, so shipping this never converts a
  profile without the user switching and previewing.
- **Rule becomes unsupported after an edit.**
  - On the origin side: the pair becomes `series_unsupported` with a warning; its instances are
    synchronized per occurrence (as in one-way).
  - On the copy side: the origin's rule is re-applied and the copy-side change is logged in
    `sync_conflicts`, since it cannot be represented on the other side.
- **Privacy placeholder, subject prefix/suffix:** `canonicalSubject` applies to master and
  occurrence subjects; a placeholder never flows back.
- **Meetings organized by someone else:** never written, neither master nor occurrences; their
  copies are still updated from them.
- **Time zones, DST, all-day series:** the copy repeats in the series' own zone (same as
  `series.ts`, `inZone`).
- **Series longer than the window:** the master is copied whole; occurrences are synchronized only
  inside the window.
- **Switching a two-way profile from occurrences to series:** mandatory preview. Per-occurrence
  copies of convertible series are removed from the copy side and the series is created from the
  origin master. This can trigger the bulk-delete confirmation, as in one-way.
- **Copy detection:** copy series carry the CalendarBridge marker on the master; pairing of
  instances relies on the mapping, not on markers of individual instances.

## Code layout

- `packages/core`: pure functions, no I/O.
  - `mergeSeries(baseline, aSeries, bSeries, origin, options)`: series-level three-way merge,
    returns merged baseline, which sides to write, conflicts.
  - `planOccurrences(pairBaselines, aInstances, bInstances, origin, options)`: per-original-start
    decisions (patch, cancel, recreate, table-only), reusing `mergePair`.
- `apps/worker/src/sync/twowaySeries.ts`: I/O for series pairs (master reads, writes, instance
  listing, `series_occurrences` persistence), called from `runTwoWay` and `previewTwoWay`.
- `migrations/0015_series_occurrences.sql`.

## Tests

- **core:** series merge with the rule changed on one side and on both sides (conflict, origin
  wins); master field changes; occurrence merge; cancellations each way; occurrence keys that
  move because of a rule change are not treated as deletions; protected meeting; placeholder
  subject.
- **worker integration (existing fake providers):** new series A→B and B→A; exception edited on
  the copy flows back; occurrence cancelled; whole series deleted, including the bulk-delete
  guard; protected meeting recreated; switch with preview; run interrupted by the budget and
  finished by the continuation.
