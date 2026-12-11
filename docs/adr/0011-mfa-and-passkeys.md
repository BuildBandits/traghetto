# ADR 0011: Multi-factor and passwordless sign-in

- Status: Accepted
- Date: 2026-11-26

## Context

Sign-in is a single `ADMIN_PASSWORD` (ADR 0006). The dashboard holds the keys to the users'
calendars (encrypted OAuth tokens), so one leaked or guessed password is too little protection.
MFA and passwordless sign-in are needed.

## Decision

**Factors**

- **Passkeys (WebAuthn)**: the recommended method, passwordless and phishing-resistant. Relying
  party id = host of `PUBLIC_URL` (or the request host). `userVerification: "required"`, so a
  passkey sign-in counts as two factors. Attestation `none`. Verified with `@simplewebauthn/server`,
  loaded through a dynamic import only on passkey routes, so it is never executed during sync
  runs. esbuild still inlines it (~340 KB) into the main bundle. Shipping it as a separate Worker
  module was tried on 2026-11-30 and reverted: main bundle 535 -> 182 KB, but measured CPU time
  of sync runs did not drop (13–30 ms against 6–22 ms before).
- **Authenticator app (TOTP)**: RFC 6238, SHA-1, 6 digits, 30-second step, one step of drift either
  way. The secret is stored sealed (ADR 0007, purpose `mfa`). The last accepted step is stored so a
  code cannot be reused.
- **Recovery codes**: ten one-time codes, shown once, stored as SHA-256 hashes.

**Sign-in flows**

1. Passkey → session.
2. Password → a TOTP code, a passkey or a recovery code is required before the session is created.
   The password is never enough on its own: when no second factor exists yet (a fresh
   installation, or after a recovery reset), the password sign-in yields an enroll-only session
   that expires after 15 minutes and can only set up a passkey or the authenticator app. The last
   second factor cannot be removed.
3. Once at least one passkey exists, the owner may turn password sign-in off. Passkeys then remain;
   the last passkey cannot be removed while password sign-in is off. Recovery codes only replace
   the second step after the password, never the password itself.

**Hardening**

- Challenges and half-finished password logins are single-use, expire after 5 minutes and are
  bound to the client that started them (a pending-login cookie holding only a random id).
- Wrong codes count against the same per-client lockout as wrong passwords.
- Enrolling or removing a factor requires a session younger than 15 minutes; otherwise the owner
  signs in again.
- "Sign out everywhere" revokes every other session.

**Recovery**

Whoever controls the Cloudflare account can always reset sign-in, which is the natural trust root
of a self-hosted installation. The self-hosting guide (https://traghetto.buildbandits.com/docs/self-hosting/security-and-limits/) documents the D1 commands that
remove enrolled factors and re-enable password sign-in.

## Additional users (invitations)

The owner can invite additional users (for example a family member) to the same installation:

- The owner creates a single-use invitation link that expires after 72 hours.
- The invitee opens it and registers a passkey; that is their only sign-in method, with recovery
  codes as for everyone. Invitees never use `ADMIN_PASSWORD`, and there are no per-user passwords
  (password hashing does not fit the Free plan's CPU limit). The token travels in the link's
  fragment, so it never reaches server logs or Referer headers.
- Each user has an editable display name; "owner" and "member" are roles, not names. App
  registrations (OAuth clients) are shared and only the owner can change them.
- Every user has their own connections, profiles, settings and sessions; all data is already
  scoped by `user_id`, and API routes keep enforcing ownership.
- The owner sees the list of users and can revoke a user, which ends their sessions and pauses
  their profiles. Copies already made stay in the calendars.

## Consequences

- New tables: passkeys, TOTP secret, recovery codes, auth challenges.
- Replacing the app (migration 0018): the new secret waits in `pending_secret` until a code from
  it is entered, so the current app never stops working half-way.
- The password stays the bootstrap credential for the first sign-in and for installations that
  never enroll a second factor.
- Hosted multi-user sign-in can reuse the passkey and TOTP building blocks later.
