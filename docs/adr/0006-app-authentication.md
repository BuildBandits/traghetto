# ADR 0006: Application authentication and sessions

- Status: Accepted
- Date: 2026-11-25

## Context

The dashboard of a self-hosted installation is reachable on the public internet. It must be
protected before any OAuth client is configured, so provider sign-in cannot be the first login.
Application identity must stay separate from provider connections (spec section 10.1).

## Decision

- Self-hosted installations have one **owner**, who signs in with `ADMIN_PASSWORD`, a Cloudflare
  secret set at deploy time. The password is compared in constant time against its SHA-256.
- The first successful login creates the owner user. There is no "first visitor claims the
  instance" flow.
- Failed logins are rate limited per client IP in D1 (5 attempts per 15 minutes).
- Sessions: 32 random bytes in a `__Host-cb_session` cookie (`HttpOnly`, `Secure`,
  `SameSite=Lax`, `Path=/`). D1 stores only the SHA-256 of the token. 30-day absolute lifetime.
  Logout revokes the row.
- CSRF: state-changing API requests must carry an `Origin` header equal to the app origin, in
  addition to `SameSite=Lax`.
- Multi-user sign-in for the hosted model is a later ADR. Tables already key everything by
  `user_id`.

## Consequences

- One shared secret is the root of access. It must be long and random; the docs say so.
- Locally, `wrangler dev` serves plain HTTP, where `Secure` cookies are still accepted on
  `localhost` by current browsers.
