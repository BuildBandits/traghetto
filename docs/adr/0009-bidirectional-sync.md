# ADR 0009: Bidirectional synchronization

- Status: Proposed
- Date: 2026-11-25

## Context

Spec section 14.6 requires two-way sync in 1.0, as one coordinated process with a shared baseline,
not two one-way jobs. The one-way engine (ADR 0008) already has: window scans, mappings,
content hashes, idempotent creation, bounded runs and the bulk-delete guard.

New risks in two-way mode:

- **Loops**: a copy written to B must not come back to A as a "new" event or a "change".
- **Lossy fields**: privacy rules replace subjects with "Busy"; such a value must never flow back
  and overwrite the real subject.
- **Meetings owned by someone else**: changing or deleting them can notify the organizer or
  attendees (spec section 17).
- **Concurrent edits** on both sides between two runs.

## Decision

**One mapping per pair, with a baseline.** A mapping links event ids on side A and side B and
stores the normalized fields last agreed on (the baseline, JSON, only synchronized fields), the
side the event was born on (`origin`), and each side's last seen revision (ETag / changeKey).
The baseline replaces the one-way content hash.

**One run scans both windows**, then for each mapping compares each side with the baseline:

| A vs baseline | B vs baseline | Action                                        |
| ------------- | ------------- | --------------------------------------------- |
| same          | same          | nothing                                       |
| changed       | same          | write A's fields to B, new baseline           |
| same          | changed       | write B's fields to A, new baseline           |
| changed       | changed       | three-way merge per field; overlap = conflict |

After a write, the baseline is taken from the provider's response, so provider-side
normalization (trimmed text, rounded times) does not look like a user change on the next run.
Timestamps are never used to decide what changed.

**Loop prevention.** Copies carry the CalendarBridge marker (Google private extended property,
Microsoft named property). An unmapped event with this profile's marker is never treated as a
new source event; it is reported as an orphan copy.

**Lossy and protected fields.** A field flows back only if it was copied verbatim:

- Subjects replaced by a placeholder ("Busy") are one-way: edits to the copy's subject are not
  propagated back.
- Events where the account is an attendee, not the organizer, and that have attendees, are
  read-only as targets: changes coming from the other side are not applied and are reported.
  Their copies on the other side are still updated from them.

**Conflicts.** Policies from the spec: `manual` (default), `last_modified_wins`, `prefer_a`,
`prefer_b`, `merge_compatible_changes`. Non-overlapping field changes are always merged.
A `sync_conflicts` row stores both versions and the baseline (synchronized fields only); the pair
is frozen until resolved in the Conflicts page.

**Deletions.** See open question 1. Deletion on either side is subject to the bulk-delete guard.
"Delete on one side, edit on the other" is always a conflict.

**New events** on either side (unmapped, not a copy) are created on the other side as in the
one-way engine, with deterministic ids on Google and transactionId plus marker on Microsoft.

**Budget.** A two-way run scans two windows (about twice the calls of a one-way run) and stays
within the 40-call slice with continuations.

## Open questions for the owner

1. **Deleting a copy**: when the user deletes, on side B, a copy of an event that was born on A,
   should CalendarBridge delete the original on A, or only stop syncing that pair?
   Proposal: only stop syncing (unlink). Deletions propagate from the origin side only.
2. **Default conflict policy**: `manual` (spec default), or "origin side wins"?
3. **Existing one-way profiles**: can they be switched to two-way in place (keeping mappings), or
   should two-way always start from a new profile with a preview?
   Proposal: switch in place, with a mandatory new preview.

## Consequences

- Twice the provider calls of one-way for the same window.
- More state per mapping (baseline JSON and two revisions): a few hundred bytes per event.
