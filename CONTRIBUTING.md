# Contributing

Thanks for your interest. CalendarBridge is in early development; expect large changes.

## Setup

```sh
pnpm install
pnpm db:migrate:local
pnpm dev
```

## Before opening a pull request

- `pnpm check` passes (format, lint, typecheck, tests, build).
- New logic has tests. The sync engine must stay testable without real provider credentials.
- Significant architectural changes come with an ADR in `docs/adr/`.
- Code, comments, docs and UI strings are in English.
- No secrets, real resource IDs or real personal data. Use `contoso.com`, `alice@contoso.com`,
  `00000000-0000-0000-0000-000000000000` in examples and tests.
- Never run automated destructive tests against real calendars.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, ...).
