# ADR 0013: Optional self-hosting in a container (home lab)

- Status: Proposed
- Date: 2026-12-04

## Context

Cloudflare Workers stays the default target (ADR 0002). Some people want to run CalendarBridge
on their own machine, NAS or home server, without a Cloudflare account. Docker must stay
optional: nobody on Cloudflare should need it.

What the app needs from the platform today:

- an HTTP runtime with `fetch`, Web Crypto and Hono (no Node-only code);
- D1 (`env.DB`: `prepare/bind/first/all/run/batch`) and its migrations in `migrations/`;
- a queue (`env.SYNC_QUEUE.send` plus the `queue()` handler, batch size 1, 3 retries);
- a cron trigger every 5 minutes (`scheduled()`);
- static assets for the SPA with fallback to `index.html`, the Worker first for `/api/*`;
- secrets and vars as `env` values;
- the client IP from `CF-Connecting-IP` and, optionally, the `cf` country and city for the
  sessions list.

## Options

1. **workerd in a container.** `workerd` is the open-source Workers runtime. Its README presents
   it for self-hosting Workers, with a "Running in production" section (Docker, Kubernetes,
   systemd). D1, Queues (single instance), Cron Triggers and static assets exist as experimental
   services behind `--experimental`. The same Worker bundle runs, wrapped only to apply
   migrations. Risks: experimental
   services can change or have gaps; `workerd` is "not a hardened sandbox", acceptable here
   because it runs only our own code.
2. **Miniflare in a container.** Implements D1, Queues and crons on top of `workerd`, but the
   docs describe it as "a simulator for developing and testing", so it is not a production base.
3. **Node.js port.** Run the Hono app on Node with small adapters: SQLite (D1 subset), an
   in-process queue with retries, a timer for the cron, a static file server. Fully under our
   control and stable, but a second runtime to test, and every new platform feature needs an
   adapter.

## Decision (proposed)

Option 1, `workerd` in a container. Option 3 stays the fallback if the experimental services
fail the remaining spike steps.

- `workerd serve --experimental` reads a `wrangler.json` itself: `vars`, `d1_databases`,
  `queues`, `triggers` and `assets` are built in (D1, queues and cron are SQLite-backed Durable
  Objects on local disk). It refuses fields it does not know, such as `minify`,
  `observability` and `env`, so it gets its own config, not `wrangler.jsonc`.
- `container/start.mjs` writes that config at start from the container's environment (workerd
  reads neither environment variables nor `.dev.vars`), then runs `workerd`.
- One image: `workerd`, the Worker bundled by `wrangler deploy --dry-run`, `apps/web/dist` and
  `migrations/`. State lives on a volume.
- Migrations: workerd does not apply them. The container entry (`apps/worker/src/container.ts`)
  wraps the normal Worker and applies the pending ones before the first event, one D1 `batch`
  (one transaction) per file, recorded in the same `d1_migrations` table Wrangler uses. D1
  `exec` cannot be used: it runs a file line by line.
- HTTPS is required (passkeys, `__Host-` cookies, OAuth redirect URIs): a reverse proxy in
  front, with an example in the docs.
- Client IP: the reverse proxy sets `CF-Connecting-IP` to the client address, overwriting any
  value the client sent, and the container port is reachable only by the proxy. The app code does
  not change. The location in the sessions list stays empty (no `cf` object).
- Backups: stop the container and copy the volume.

## Spike (before Accepted)

Local results (2026-12-09, workerd 1.20261123.1 on Windows, the real Worker bundle):

1. D1: all 18 migrations applied on an empty database; sign-in wrote and read sessions; data
   and applied migrations survived a restart. Passed, except the queries a real sync runs.
2. Queue: not tried yet; needs a sync profile with connected accounts (step 5).
3. Cron: `scheduled()` ran on the 5-minute boundary without a manual trigger. Passed.
4. Assets: a SPA path answered `index.html`, `/api/*` reached the Worker. Passed.
5. A full sync against Microsoft 365 and Google behind a reverse proxy with HTTPS: to do on a
   Linux Docker host, which also covers the image build and steps 1 and 2.

If step 5 fails without a workaround, this ADR switches to option 3.

## Consequences

- Cloudflare stays the default; the README presents the container as optional.
- CI builds the image only when container files change; the Workers tests stay the single test
  suite, plus one container smoke test.
- Free-plan limits (docs/architecture/free-tier.md) do not apply in the container; the run
  budget stays as it is to protect the provider APIs.
