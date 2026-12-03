# ADR 0012: Deleting a profile together with its copies

- Status: Accepted
- Date: 2026-12-03

## Context

Deleting a profile has always kept the copies it made (they are ordinary events in the
destination calendar). People who stop using a profile, or try one out, asked to remove those
copies too, without touching anything else. A profile can have hundreds of copies, on one side
(one-way) or both (two-way), and a run may make at most 50 external calls on the Free plan
(ADR 0003), so the removal cannot happen inside the delete request.

## Decision

- The delete confirmation offers "Also remove the copies this profile made" (off by default).
  Without it, deleting works as before.
- With it, `DELETE /sync-profiles/:id?cleanup=1` sets `sync_profiles.removing_at` (migration
  0017), disables the profile and queues a job. The profile stays visible as "Removing" with the
  number of copies left; every other profile action treats it as gone.
- Each job slice (under the profile lease, so it never overlaps a sync run) takes up to 20
  mappings. For each it reads the copy and deletes it only if it still carries **this profile's
  copy marker**; otherwise (copy already gone, an event adopted by Find duplicates, an original)
  it only drops the mapping. Two-way copies are on side B when born on A, on side A when born on
  B. A series copy is deleted as a whole series. Then the slice queues a continuation; the
  scheduler also picks up removals whose message was lost.
- When no mapping is left, the profile row is deleted (its runs, conflicts and series rows go
  with it).
- Removal needs write access on the accounts the profile writes to; a read-only account refuses
  it up front. Errors (expired sign-in, provider down) are shown on the profile and retried after
  30 minutes. "Delete now, keep what is left" ends the removal at any time.

## Consequences

- Two calls per copy (read, delete): about 20 copies per slice, a few minutes for a large
  calendar. The read is the price of never deleting an event that is not a copy.
- Copies whose mapping was lost (not recorded) are not found and stay.
- Activity history of the profile is deleted with it; the removal's progress is shown only on
  the profile while it runs.
