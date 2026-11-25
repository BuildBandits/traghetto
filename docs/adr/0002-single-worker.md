# ADR 0002: One Worker serves API, scheduler, queue consumer and SPA

- Status: Accepted
- Date: 2026-11-25

## Context

Self-hosting is the primary target: an operator should be able to use the
"Deploy to Cloudflare" button or fork and run one command. That button deploys one Workers app
from the repository root, reads `build` and `deploy` scripts from `package.json`, and provisions
bindings declared in the Wrangler config. Requests to static assets do not count against the
Workers Free request quota.

## Decision

- One Worker, configured by `wrangler.jsonc` at the repository root.
- The Worker exposes `fetch` (API + static assets), `scheduled` and `queue` handlers.
- `apps/web` is built to static assets bound as `ASSETS`, with SPA fallback.
- Root `package.json` `deploy` script (`scripts/deploy.mjs`) applies D1 migrations, then runs
  `wrangler deploy`. On the first deploy the database does not exist yet, so it deploys first
  (which provisions D1 and the queue) and migrates afterwards.
- Required secrets are listed in `.dev.vars.example` so the deploy flow prompts for them.

## Consequences

- One deploy unit, one URL, one set of secrets. No CORS between API and UI.
- The whole repo installs at the root with pnpm, which the button flow supports as a single app.
- If API and UI ever need separate scaling or release cadence, split later.
