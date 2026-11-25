# CalendarBridge

Open-source, cloud-native calendar synchronization between Microsoft 365 and Google Calendar,
running on Cloudflare Workers. No desktop app, no Outlook add-in, no always-on PC.

> **Status: early development (milestone 0.1.0, foundation).**
> CalendarBridge does **not** synchronize calendars yet. There is no Microsoft or Google sign-in,
> and no events are read or written. What exists today is the project skeleton: a Worker with a
> health endpoint, a dashboard shell, the initial database schema, tests and CI.

## Goals

- Real event copies (not ICS overlays) between Microsoft 365 and Google Calendar.
- One-way in either direction, and two-way, with conflict handling and loop prevention.
- Conservative privacy defaults for corporate-to-personal sync.
- Runs inside the Cloudflare Workers **Free** plan for personal use
  (see [docs/architecture/free-tier.md](docs/architecture/free-tier.md)).

## Deployment models

| Model                          | Who configures OAuth apps                     | Status                              |
| ------------------------------ | --------------------------------------------- | ----------------------------------- |
| **Self-hosted** (primary)      | You, in your own Microsoft and Google tenants | Foundation only; no sync yet        |
| **Hosted** (multi-user, later) | The operator, once for all users              | Not available; same codebase, later |

### Self-hosting

Planned flow, once sync exists:

1. Fork this repository, or use the Deploy to Cloudflare button (added when the repository is
   public and the first usable release ships).
2. Register your own Microsoft Entra app and Google OAuth client (guides arrive with 0.2.0).
3. Deploy. The D1 database and the queue are created in your Cloudflare account on first deploy;
   `pnpm run deploy` applies D1 migrations before deploying the Worker.

Nothing in 0.1.0 needs secrets.

## Local development

Requirements: Node.js 22+ (CI uses 24) and pnpm (version pinned in `package.json`).

```sh
pnpm install
pnpm db:migrate:local   # create the local D1 database
pnpm dev                # API on http://localhost:8787, UI on http://localhost:5173
```

Trigger the scheduler locally while `pnpm dev` runs:

```sh
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

Validation:

```sh
pnpm check       # format, lint, typecheck, unit + Worker tests, build
pnpm test:e2e    # Playwright smoke tests (needs `pnpm build` and `pnpm db:migrate:local`)
```

## Repository layout

```text
apps/worker        Hono API, scheduler and queue handlers (Cloudflare Worker)
apps/web           React + Vite + Tailwind dashboard, served by the Worker as static assets
packages/shared    Shared types
packages/database  D1 helpers
migrations/        D1 SQL migrations
docs/              Architecture notes and ADRs
```

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Free plan analysis](docs/architecture/free-tier.md)
- [Architecture decision records](docs/adr/)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

See [LICENSE](LICENSE).
