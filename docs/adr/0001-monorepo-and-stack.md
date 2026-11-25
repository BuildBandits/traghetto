# ADR 0001: pnpm monorepo and technology stack

- Status: Accepted
- Date: 2026-11-25

## Context

CalendarBridge needs a Worker backend, a browser dashboard, and a sync engine that can be tested
without provider credentials. Hosted and self-hosted installs must share one codebase.

## Decision

- TypeScript monorepo with pnpm workspaces: `apps/worker`, `apps/web`, `packages/*`.
- Backend: Hono on Cloudflare Workers. Frontend: React, Vite, Tailwind CSS. shadcn/ui components
  are added per component when the UI needs them (0.5.0), not as a bulk install.
- Storage: D1 with SQL migrations managed by `wrangler d1 migrations`.
- Tests: Vitest (unit, and Worker integration tests through `@cloudflare/vitest-pool-workers`),
  Playwright for end-to-end smoke tests.
- Validation: zod at API boundaries.
- TypeScript 6.0. TypeScript 7 exists but `typescript-eslint` supports `<6.1`.
- Vitest 4.1. Vitest 5 exists but `@cloudflare/vitest-pool-workers` requires `^4.1`.

## Consequences

- The sync domain (`packages/core`) has no I/O and runs in plain Vitest.
- Pinned majors for TypeScript and Vitest must be revisited when the peer ranges move.
