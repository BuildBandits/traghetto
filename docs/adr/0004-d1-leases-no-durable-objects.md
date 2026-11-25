# ADR 0004: D1 leases for concurrency, no Durable Objects yet

- Status: Accepted
- Date: 2026-11-25

## Context

The same profile must not sync twice at once, and OAuth token refresh on a shared connection
must be coordinated. Durable Objects give strong coordination but add another quota and
deployment surface.

## Decision

- A profile run holds a lease row in D1 (`sync_jobs.lease_owner`, `lease_expires_at`).
- Lease acquisition is a single conditional `UPDATE ... WHERE lease_expires_at < now` and
  succeeds only if it changed one row.
- Expired leases can be taken over, which also covers crashed invocations.
- Token refresh coordination will use the same pattern on the connection row (0.2.0).

## Consequences

- No Durable Objects in 0.1.0. If lease contention or refresh races show up in testing,
  a later ADR may introduce a Durable Object per connection.
