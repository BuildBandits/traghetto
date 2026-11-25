# ADR 0008: One-way synchronization model (milestone 0.3.0)

- Status: Accepted
- Date: 2026-11-25

## Context

The first sync use case copies a Microsoft 365 work calendar into a Google calendar. Constraints:

- Microsoft Graph documents `calendarView/delta` for the user's **primary** calendar only, and the
  delta token encodes a fixed date range. Token lifetime and expiry errors are not documented
  (checked 2026-11-25, <https://learn.microsoft.com/en-us/graph/api/event-delta>).
- Google sync tokens cannot be combined with `timeMin`/`timeMax`.
- Free plan: 10 ms CPU and 50 external subrequests per invocation (ADR 0003).
- Spec: never touch events CalendarBridge did not create, never infer deletion from an
  incomplete response, do not silently flatten recurring events.

## Decision

**Window scan instead of provider delta.** Each run lists the source calendar for the profile
window (default 15 days back, 90 ahead; each up to 365) as expanded instances, normalizes each
event to the fields that will be written, and compares a SHA-256 of that result with the hash
stored in the mapping. Only differences cause writes. Delta queries stay a later optimization.

**Ownership.** Every copy has a row in `event_mappings` (profile, source event id, destination
event id). Updates and deletes go only through mappings. Destination events without a mapping
are never modified or deleted. Copies also carry a private extended property naming the profile.

**Recurring events: occurrences mode.** In 0.3.0 each occurrence (including exceptions) becomes
its own destination event. This is a documented, explicit mode, shown in the profile wizard. Real
series mapping arrives with 0.4.0.

**Deletion.** A mapped source event missing from a _complete_ scan is looked up individually:

- not found → source deleted → delete the copy (if the profile propagates deletions);
- found outside the window → leave the copy alone, stop updating it;
- lookup fails → do nothing this run.

If a run would delete more than `max(5, 20 %)` of the profile's active copies, the profile pauses
with `health_status = 'degraded'` and waits for the user to confirm.

**Copies the user deleted.** If the destination copy is gone or cancelled, the mapping becomes
`dest_deleted` and the event is not recreated.

**Idempotent creation.** Google copies use a deterministic event id derived from profile and
source event ids. A retry after a lost mapping write gets `409`, then adopts the existing event.

**Bounded runs.** A run scans, then applies operations until the subrequest budget (40) is spent,
recording each mapping as it goes. If work remains it enqueues a continuation; the next run
rescans and continues. Runs are idempotent, so continuations need no extra state.

**Preview first.** A profile cannot be enabled until its preview (the same plan, no writes) has
been shown once.

**Privacy defaults (work → personal).** Subject and times only. No description, location,
attendees, organizer or meeting links. Private or confidential events become "Busy". Declined
and cancelled events are skipped. Free/busy status is kept.

## Consequences

- Every run reads the whole window: about 2–5 provider calls and a few hundred D1 row reads per
  profile. At a 5-minute interval that is well inside Free plan quotas for personal use.
- Event identity in occurrences mode depends on provider occurrence ids. If a series is
  rewritten at the source, old copies are deleted and new ones created.
- Original time zones are not preserved: copies use UTC instants and render in the viewer's zone.
  All-day events stay date-only.
