# Traghetto

Open-source, cloud-native calendar synchronization between Microsoft 365 and Google Calendar,
running on Cloudflare Workers. No desktop app, no Outlook add-in, no always-on PC.

> **Status: pre-1.0 (0.9.0).**
> One-way and two-way synchronization between Microsoft 365 and Google Calendar, with real
> recurring series, preview before anything is written, privacy options, passkeys and
> invitations for family members, an experimental container target and an optional periodic
> e-mail report of your upcoming appointments, with its own page and a preview. A published
> calendar link (ICS) can be the source of a one-way profile when app registrations are not allowed.

## Goals

- Real event copies (not ICS overlays) between Microsoft 365 and Google Calendar.
- One-way in either direction, and two-way, with conflict handling and loop prevention.
- Conservative privacy defaults for corporate-to-personal sync.
- Runs inside the Cloudflare Workers **Free** plan for personal use
  (see [docs/architecture/free-tier.md](docs/architecture/free-tier.md)).

## Deployment models

| Model                          | Who configures OAuth apps              | Status                              |
| ------------------------------ | -------------------------------------- | ----------------------------------- |
| **Self-hosted** (primary)      | You, guided by the in-app setup wizard | Works; pre-1.0                      |
| **Hosted** (multi-user, later) | The operator, once for all users       | Not available; same codebase, later |

### Self-hosting

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/BuildBandits/traghetto)

The Deploy to Cloudflare button is new and has had little testing; `pnpm run deploy` from a clone
always works.

1. Deploy to your Cloudflare account (Deploy to Cloudflare button above,
   or `pnpm run deploy` from a clone). You provide two secrets: `ENCRYPTION_KEY` and
   `ADMIN_PASSWORD`.
2. Sign in and open **Accounts**. The setup wizard guides you through registering your own
   Microsoft and Google OAuth apps, about 10 minutes each, once.
3. Connect your accounts with one button per provider. If your organization does not allow app
   registrations, add a published calendar link (ICS) instead: read-only, one-way.
4. Create a sync profile, check its preview, start it.

Full guide, in English and Italian: [traghetto.buildbandits.com/docs](https://traghetto.buildbandits.com/docs/).
No Cloudflare account? Running it in a container on your own server is experimental:
[container guide](https://traghetto.buildbandits.com/docs/self-hosting/container/).

## Roadmap

Planned work, roughly in order. Ideas come from daily use; other calendar providers may follow
depending on community interest.

Milestone 0.9.0 (hardening, validation, docs):

- [x] Migration validation on a fresh database
- [x] Accessibility review (axe checks in the end-to-end tests)
- [x] Self-hosting guide validated on a fresh install
- [x] Full security review
- [x] Free plan measurements
- [x] Recurrence compatibility between providers
- [x] OAuth app publishing readiness (Google `workers.dev` redirect URIs)
- [x] Connecting real accounts on a fresh install
- [x] Deploy to Cloudflare button (the repository is public)

Features and improvements:

- [x] Mark copies private, per destination calendar
- [x] Open a profile from the overview straight into edit mode
- [ ] Same-provider profiles: Microsoft 365 to Microsoft 365, Google to Google
- [x] Option to clean up the calendars when deleting a profile, behind a confirmation
- [x] Periodic e-mail report of upcoming appointments across connected calendars
- [x] Pagination for Activity
- [x] Pagination for Conflicts
- [x] Activity summary at a glance: runs, outcomes and changes over time, above the table
- [x] Replace the authenticator app without removing it first
- [x] Hide the sidebar title on desktop
- [x] Optional fully self-hosted deployment (container, home lab) besides Cloudflare (experimental)
- [x] Signed-out home page for personal instances, not indexed by search engines (#6)
- [x] Product site with user and self-hosting docs (traghetto.buildbandits.com)
- [x] Report page with the next send and a preview of the e-mail
- [x] Published calendar links (ICS) as a one-way source
- [ ] Uploaded `.ics` files as a one-way source
- [ ] Translated server error messages in the Italian interface (#8)

## Local development

Requirements: Node.js 22+ (CI uses 24) and pnpm (version pinned in `package.json`).

```sh
pnpm install
cp .dev.vars.example .dev.vars   # then fill in ENCRYPTION_KEY and ADMIN_PASSWORD
pnpm db:migrate:local            # create the local D1 database
pnpm dev                         # open http://localhost:5173 (API on 8787, proxied)
```

In development the redirect URIs shown by the wizard use `http://localhost:5173`. Register those
in a separate development OAuth app, not in your production one.

Trigger the scheduler locally while `pnpm dev` runs:

```sh
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

Validation:

```sh
pnpm check       # format, lint, typecheck, unit + Worker tests, build
pnpm test:e2e    # Playwright tests against wrangler dev (needs `pnpm build`)
```

## Repository layout

```text
apps/worker        Hono API, scheduler and queue handlers (Cloudflare Worker)
apps/web           React + Vite + Tailwind dashboard, served by the Worker as static assets
packages/core      Canonical event model, provider and OAuth contracts, mock provider
packages/provider-microsoft, packages/provider-google
                   OAuth and Calendar API adapters
packages/provider-ics
                   Reader for published calendar links (ICS)
packages/security  Encryption at rest, PKCE, tokens
packages/shared    Types shared by API and UI
packages/database  D1 helpers
migrations/        D1 SQL migrations
docs/              Architecture notes and ADRs
```

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Free plan analysis](docs/architecture/free-tier.md)
- [User guide](https://traghetto.buildbandits.com/docs/users/) and [self-hosting guide](https://traghetto.buildbandits.com/docs/self-hosting/) on the product site
- [E-mail report setup](https://traghetto.buildbandits.com/docs/self-hosting/email-sending/)
- [Container guide (experimental)](https://traghetto.buildbandits.com/docs/self-hosting/container/)
- [Verification status of the install paths](docs/deployment/self-hosting.md#verification-status)
- [Architecture decision records](docs/adr/)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md) ·
  [Governance](GOVERNANCE.md) · [Maintainers](MAINTAINERS.md) · [Trademark](TRADEMARK.md) ·
  [Changelog](CHANGELOG.md)

## License

[GNU Affero General Public License v3.0](LICENSE).
