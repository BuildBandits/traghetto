# ADR 0009: Bidirectional synchronization

- Status: Accepted (owner decisions recorded 2026-11-25)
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

**Conflicts.** Non-overlapping field changes are always merged. Default policy (owner decision,
deviating from the spec's `manual` default): when the same field changed on both sides, the
**origin side wins**; delete-versus-edit is resolved in favour of the **edit** (no data loss).
Every automatic resolution is recorded in `sync_conflicts` with both versions and the baseline
(synchronized fields only) and shown as "resolved automatically". Per-profile alternatives:
`manual` (the pair is frozen until resolved), `last_modified_wins`, `prefer_a`, `prefer_b`.

**Deletions.** In two-way mode a deletion on either side deletes the other side's event, subject
to the bulk-delete guard. Exception: a meeting organized by someone else is never deleted because
its copy was deleted; the copy is recreated instead.

**New events** on either side (unmapped, not a copy) are created on the other side as in the
one-way engine, with deterministic ids on Google and transactionId plus marker on Microsoft.

**Budget.** A two-way run scans two windows (about twice the calls of a one-way run) and stays
within the 40-call slice with continuations.

## Owner decisions (2026-11-25)

1. One-way: the source is never touched; a copy deleted in the destination is recreated on the
   next run (amends ADR 0008). Two-way: deletions propagate both ways, with the exception above.
2. Conflict default as described under **Conflicts**.
3. Existing one-way profiles can switch to two-way in place, after a mandatory preview.

## Consequences

- Twice the provider calls of one-way for the same window.
- More state per mapping (baseline JSON and two revisions): a few hundred bytes per event.
