# ADR 0005: Self-hosted OAuth setup through an in-app wizard

- Status: Accepted
- Date: 2026-11-25

## Context

Connecting a Microsoft or Google account requires an OAuth client registered with that provider.
Both providers only accept exactly registered redirect URIs, and every self-hosted installation
has its own URL. Alternatives were evaluated:

- **One project-owned client for every installation.** Google's device flow does not allow
  Calendar scopes, so Google would need a central redirect relay holding the client secret. That
  relay would see every installation's tokens and every installation would depend on it.
- **Hosted instance first.** Simplest for end users, but needs Google verification, a privacy
  policy and an operator before anyone can use the project.

## Decision

- Each installation uses its own Microsoft Entra app and Google OAuth client.
- The dashboard has a **setup wizard** that shows the exact redirect URIs for this installation,
  links to the right provider consoles, lists every click, and validates the entered values.
- Client IDs and secrets entered in the wizard are stored in D1, encrypted (ADR 0007). They are
  never returned to the browser after saving.
- Environment secrets (`MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`) override wizard values. The hosted model uses those.
- After setup, connecting an account is one button per provider.

## Consequences

- Self-hosters spend roughly ten minutes per provider, once. No dependency on the project owner.
- Google: the OAuth app must be switched to **In production**. In Testing mode, refresh tokens
  expire after 7 days and unattended sync stops. An unverified app in production shows a warning
  screen and is limited to 100 users, which is fine for personal use.
- Microsoft: corporate tenants may block user consent to unverified multi-tenant apps. The
  wizard and docs explain how to request admin consent. Traghetto does not work around
  tenant policy.
- Registering in a separate tenant does not avoid that approval: the Microsoft-managed default
  consent policy excludes `Calendars.Read` and `Calendars.ReadWrite` from user consent (checked
  2026-12-29,
  <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies>).
