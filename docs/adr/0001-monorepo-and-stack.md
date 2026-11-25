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
- Tests: Vitest (unit, and Worker integration tests through `@cloudflare/vitest-plugin`, the
  renamed successor of the deprecated `@cloudflare/vitest-pool-workers`),
  Playwright for end-to-end smoke tests.
- Validation: `zod/mini` at API boundaries (classic zod added ~740 KB to the Worker bundle and
  measurable cold-start CPU; `zod/mini` is ~20 KB for the same schemas).
- TypeScript 6.0. TypeScript 7 exists but `typescript-eslint` supports `<6.1`.
- Vitest 5.1.

## Consequences

- The sync domain (`packages/core`) has no I/O and runs in plain Vitest.
- The pinned TypeScript major must be revisited when the peer ranges move.
