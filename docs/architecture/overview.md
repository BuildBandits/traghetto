# Architecture overview

Status: **Milestone 0.2.0**. Sign-in, OAuth account connection and calendar discovery exist.
No synchronization yet.

## Deployment shape

One Cloudflare Worker per installation. It has three entry points:

| Entry point | Purpose                                                                               | Status                                  |
| ----------- | ------------------------------------------------------------------------------------- | --------------------------------------- |
| `fetch`     | REST API under `/api/*`; everything else is served from the built SPA (static assets) | Auth, setup, connections, calendars     |
| `scheduled` | Central scheduler, runs every 5 minutes, finds due sync profiles                      | Stub: logs that sync is not implemented |
| `queue`     | Runs one sync job per message, bounded by Free plan budgets                           | Stub: acknowledges and logs             |

Bindings:

| Binding      | Type                      | Use                             |
| ------------ | ------------------------- | ------------------------------- |
| `DB`         | D1                        | All persistent state            |
| `SYNC_QUEUE` | Queue producer + consumer | One message per due profile run |
| `ASSETS`     | Static assets             | Built `apps/web`                |

The same Worker serves self-hosted and hosted installations. Differences come from configuration
(`vars`, secrets) only. See [ADR 0002](../adr/0002-single-worker.md).

## Sync execution model (planned, 0.3.0+)

```text
cron (*/5) ──> scheduled(): SELECT due profiles (indexed) ──> SYNC_QUEUE.send({profileId, jobId})
                                                                    │
queue(): acquire D1 lease on profile ──> run bounded slice ──> checkpoint cursor ──> release lease
              │                                    │
              └─ lease held? ack and skip          └─ budget exhausted? enqueue continuation
```

- Every queue invocation gets its own Free plan budget (10 ms CPU, 50 external subrequests).
- A sync run is a sequence of resumable slices, not one long call.
- Concurrency control is a lease row in D1 (`sync_jobs`), not a Durable Object.
  See [ADR 0004](../adr/0004-d1-leases-no-durable-objects.md).
- Queue messages on the Free plan are kept 24 hours. A lost message is recovered by the next
  scheduler tick because profile due-ness lives in D1, not in the queue.

## Packages

| Package               | Depends on     | Notes                                                          |
| --------------------- | -------------- | -------------------------------------------------------------- |
| `@traghetto/shared`   | —              | Types, error categories                                        |
| `@traghetto/database` | —              | D1 helpers (job leases today; ownership-checked queries later) |
| `@traghetto/security` | —              | Web Crypto: AES-GCM secret box, HKDF, PKCE, tokens             |
| `@traghetto/core`     | —              | Canonical model, provider and OAuth contracts, mock provider   |
| `provider-microsoft`  | core, security | Entra ID OAuth, Microsoft Graph calendars                      |
| `provider-google`     | core, security | Google OAuth, Calendar API v3                                  |
| `provider-ics`        | core           | Reader for published calendar links (ADR 0015), no I/O         |
| `apps/worker`         | all packages   | Hono app and handlers                                          |
| `apps/web`            | shared         | React SPA                                                      |

Present: `shared`, `database`, `security`, `core` (model and contracts), `provider-microsoft`,
`provider-google`, `apps/worker`, `apps/web`. The sync engine joins `core` in 0.3.0.

## Related

- [Free plan analysis](free-tier.md)
- [ADRs](../adr/)
