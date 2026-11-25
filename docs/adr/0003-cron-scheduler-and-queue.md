# ADR 0003: Central cron scheduler feeding a queue

- Status: Accepted
- Date: 2026-11-25

## Context

Free plan: 5 Cron Triggers per account, 10 ms CPU and 50 external subrequests per invocation,
10,000 queue operations per day, 24 h queue retention. A sync run for one profile can need more
provider calls than one invocation allows.

## Decision

- One cron (`*/5 * * * *`) runs the scheduler. It selects due profiles through an indexed
  `next_run_at` query and sends one queue message per profile run.
- The queue consumer runs a bounded slice of work, checkpoints state in D1, and enqueues a
  continuation when the run is not finished.
- D1 is the source of truth for what is due. Queue messages are hints. A lost or expired message
  is recovered by a later scheduler tick.
- Consumers are idempotent. Delivery may happen more than once.

## Alternatives considered

- **Per-profile cron**: impossible beyond 5 profiles on Free.
- **Sync inside the cron handler**: one 10 ms / 50-subrequest budget for all profiles.
- **Workflows**: viable later; adds another product's quotas to track. Revisit if slicing logic
  becomes complex.

## Consequences

- Queue operations grow with profiles × frequency. See `docs/architecture/free-tier.md`.
