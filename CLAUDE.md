# Traghetto — agent instructions

This file is the single source of instructions for AI coding agents. `AGENTS.md` points here.

## What this is

Open-source calendar sync between Microsoft 365 and Google Calendar, running on Cloudflare Workers.
Primary deployment target: **self-hosted** (fork or "Deploy to Cloudflare" into your own account).
A hosted multi-user instance must stay possible from the same codebase, but is not the current focus.

## Ground rules

- Everything in English: code, comments, docs, commit messages, UI strings.
- Never commit secrets, OAuth credentials, real resource IDs, or real personal data. Examples use
  `contoso.com`, `alice@contoso.com`, `00000000-0000-0000-0000-000000000000`.
- Never log access tokens, refresh tokens, authorization codes, client secrets or encryption keys.
- Do not invent provider API behavior. Check official Microsoft Graph / Google Calendar / Cloudflare docs.
- Do not add code that pretends to sync. Unimplemented paths must say so explicitly.
- Stay inside the Cloudflare Workers Free plan. See `docs/architecture/free-tier.md` before adding
  bindings, crons, or per-request work.
- Significant architectural choices get an ADR in `docs/adr/`.
- `docs/private/` is local-only and gitignored. Never reference it from public files.
- Contribution rules (DCO sign-off, changelog, PR checklist) are in `CONTRIBUTING.md`.

## Layout

```text
apps/worker      Hono API + scheduled + queue handlers; also serves apps/web build as static assets
apps/web         React + Vite + Tailwind dashboard (SPA)
packages/core      Canonical model, provider/OAuth contracts, mock provider (no I/O)
packages/provider-microsoft, packages/provider-google  OAuth + Calendar API adapters
packages/provider-ics  Reader for published calendar links (ICS), no I/O
packages/security  Web Crypto: encryption at rest, PKCE, tokens
packages/shared  Types shared by worker and web
packages/database  D1 access helpers (job leases)
migrations/      D1 SQL migrations (wrangler d1 migrations)
docs/            Public architecture docs and ADRs
```

Sync planning lives in `packages/core`; run orchestration (scans, budget, writes) in
`apps/worker/src/sync`.

## Commands

```sh
pnpm install
pnpm dev            # wrangler dev (API, port 8787) + Vite dev server (UI, proxies /api)
pnpm db:migrate:local
pnpm lint
pnpm typecheck
pnpm test           # unit + worker integration tests (Vitest)
pnpm test:e2e       # Playwright smoke tests
pnpm build
pnpm check          # lint + typecheck + test + build
```

Run `pnpm check` before declaring work done, and report real output.
