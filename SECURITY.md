# Security Policy

Traghetto holds OAuth access to people's Microsoft 365 and Google calendars. We take security
reports seriously.

## Supported versions

| Version                   | Supported          |
| ------------------------- | ------------------ |
| Latest release and `main` | Yes                |
| Older releases            | No, please upgrade |

Before 1.0 only the latest release is supported. There are no LTS branches.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Use GitHub's private vulnerability reporting: on the repository page open **Security → Report a
vulnerability**. If that option is not available, write to
[traghetto@buildbandits.com](mailto:traghetto@buildbandits.com) and ask for a private channel; do
not include vulnerability details in that first message.

Include in your report:

- A description of the issue and the impact you observed.
- Steps to reproduce, or a minimal proof of concept.
- The affected version or commit SHA, and the deployment (Cloudflare Workers or container).
- Your assessment of severity, if you have one.

## What to expect

Traghetto has a single maintainer, so these are targets, not guarantees:

| Stage                         | Target                                          |
| ----------------------------- | ----------------------------------------------- |
| Acknowledgement of report     | within **7 days**                               |
| Initial severity assessment   | within **14 days**                              |
| Fix for critical issues       | within **30 days** of confirmation              |
| Coordinated public disclosure | after a fix is released, or by mutual agreement |

If the report is not a security issue, we explain why and, where relevant, move it to the regular
issue tracker.

## Disclosure

We follow coordinated disclosure. Once a fix is released, we publish a GitHub security advisory
describing the issue, the affected versions and the fix. Reporters are credited unless they prefer
to remain anonymous.

## Scope

In scope, and especially welcome:

- Handling of OAuth tokens and client secrets, and encryption at rest.
- OAuth flows: state, PKCE, redirect validation.
- Sign-in: password, passkeys, TOTP, recovery codes, sessions, invitations.
- Access to another user's data or connections.
- Unintended calendar writes or deletions.
- The published container image and its default configuration.

Out of scope:

- Issues that require physical access to the server, or control of the Cloudflare account or
  container host.
- Self-XSS that requires the victim to paste attacker-controlled content into developer tools.
- Vulnerabilities in third-party dependencies that are already publicly tracked and pending an
  upstream fix: we still want to know, but they are handled as regular dependency updates.
- Findings limited to development dependencies with no production exposure.

## Safe harbor

Good-faith security research aligned with this policy will not be pursued legally. Please:

- Test only against your own installation and your own test calendars.
- Avoid accessing, modifying or deleting data that is not your own.
- Give us reasonable time to fix the issue before public disclosure.
