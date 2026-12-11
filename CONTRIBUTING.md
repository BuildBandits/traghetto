# Contributing to Traghetto

Thanks for your interest in contributing. This document covers how to get set up, how to propose
a change, and the rules every contribution must follow.

By participating you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

```sh
pnpm install
pnpm db:migrate:local
pnpm dev            # API on port 8787 + Vite dev server for the UI
```

Real Microsoft and Google accounts are not needed for most work: the sync engine is tested with a
mock provider. To try real accounts, register your own OAuth apps as described in
[App registrations](https://traghetto.buildbandits.com/docs/self-hosting/app-registrations/), and use test calendars only.

## Branch and pull request workflow

1. Fork the repository and create a topic branch off `main` (for example `fix/recurring-timezone`).
2. Make focused commits. One logical change per pull request keeps review tractable.
3. For a larger feature, or any change to what sync copies, updates or deletes, open an issue
   first (see [GOVERNANCE.md](GOVERNANCE.md)).
4. Open a pull request against `main` and fill in the template, including the **DCO sign-off**.
5. The maintainer reviews. Address feedback by pushing new commits to the same branch (no
   force-push during review). Squash is the default merge strategy.

## Developer Certificate of Origin (DCO)

This project uses the [Developer Certificate of Origin](https://developercertificate.org/). Every
commit must carry a `Signed-off-by` trailer stating that you have the right to contribute the code
under the project license (AGPL-3.0).

Sign your commits with `-s`:

```sh
git commit -s -m "fix: keep the time zone of recurring copies"
```

This appends a trailer to the commit message:

```text
Signed-off-by: Your Name <you@example.com>
```

The name and e-mail must be yours and reachable. Pull requests with commits that are not signed
off will be asked to amend before merge. Forgot the flag? Re-sign the branch with:

```sh
git rebase --signoff main
```

## Before opening a pull request

- `pnpm check` passes (format, lint, typecheck, tests, build).
- New logic has tests. The sync engine must stay testable without real provider credentials.
- Significant architectural changes come with an ADR in `docs/adr/`.
- Code, comments, docs and UI strings are in English. UI strings also get an Italian translation
  in `apps/web/src/i18n/`.
- The app runs on the Cloudflare Workers Free plan: read
  [docs/architecture/free-tier.md](docs/architecture/free-tier.md) before adding bindings, crons
  or per-request work.

## Code conventions

- **No secrets, real resource IDs or real personal data** anywhere: code, tests, docs, commits.
  Use `contoso.com`, `alice@contoso.com`, `00000000-0000-0000-0000-000000000000`.
- **Never log** access tokens, refresh tokens, authorization codes, client secrets or encryption
  keys, and keep calendar content and e-mail addresses out of logs.
- **D1 queries** use bound parameters (`prepare(...).bind(...)`). Never build SQL by concatenating
  values.
- **Provider behavior** follows the official Microsoft Graph and Google Calendar documentation.
  Do not guess API behavior.
- **No fake sync.** A path that is not implemented says so explicitly.
- **Never run automated destructive tests against real calendars.**

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/) in English, imperative mood (`feat:`,
`fix:`, `docs:`, ...). One short subject line; a body only when the why is not obvious.

## Changelog

Every pull request with a user-visible change updates `CHANGELOG.md` under `[Unreleased]`, in the
right section (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`). Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Internal refactors with no behavior
change do not need an entry.

## Reporting bugs and requesting features

- **Bugs**: open an issue with the _Bug report_ template.
- **Feature ideas**: open an issue with the _Feature request_ template.
- **Security vulnerabilities**: do **not** open a public issue. See [SECURITY.md](SECURITY.md).
