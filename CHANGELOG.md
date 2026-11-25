# Changelog

All notable changes are documented here. The project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-11-25

### Added

- Owner sign-in with `ADMIN_PASSWORD`, hashed server-side sessions in `__Host-` cookies,
  login rate limiting and Origin-based CSRF protection (ADR 0006).
- Setup wizard for registering your own Microsoft Entra app and Google OAuth client, with the
  installation's redirect URIs; client secrets stored encrypted and never returned (ADR 0005).
- Microsoft and Google account connection: authorization code flow with PKCE, nonce and
  single-use state bound to the session; ID token checks; granted-scope verification.
- Refresh and access tokens encrypted with AES-256-GCM, per-purpose HKDF keys and per-record
  associated data (ADR 0007); token refresh under a D1 lease; revoked grants mark the
  connection for reauthentication.
- Calendar discovery for both providers; disconnect (with Google token revocation).
- Canonical event model, provider and OAuth adapter contracts, in-memory mock provider.
- Self-hosting guide.

## [0.1.0] - 2026-11-25

### Added

- Milestone 0.1.0 foundation: pnpm monorepo, Hono Worker with `/api/health`, scheduler and queue
  handler stubs, React dashboard shell, initial D1 schema with job leases, Vitest and Playwright
  tests, GitHub Actions CI, architecture docs and ADRs 0001–0004.
