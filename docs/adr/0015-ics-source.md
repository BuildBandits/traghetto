# ADR 0015: Published calendar links (ICS) as a source

- Status: Accepted
- Date: 2026-12-29

## Context

Some organizations do not let people register an application in Microsoft Entra ID, and by default
an administrator has to approve calendar access (ADR 0005). People there could not use Traghetto at
all. Many calendar apps, Outlook included, can publish a calendar as an ICS link.

A feed is a weaker source than an API: no lookup of a single event, no revision to compare, a
limited period that moves forward, and no marker on the copies Traghetto made. The design is in
[the ICS source specification](../superpowers/specs/2026-12-29-ics-source-design.md).

## Decision

- **A read-only connection.** A link is a connection of kind `ics` with one calendar. It can only be
  the source of a one-way profile, or a calendar in the e-mail report.
- **The link is a secret.** Anyone who has it can read the calendar. It is encrypted (ADR 0007) and
  never appears in API responses, logs, error messages or the data export. It can be replaced, not
  read back.
- **Additive migration (0022).** SQLite cannot widen the CHECK on `connections.provider` without
  rebuilding the table, and dropping that table cascades to every profile, also with deferred
  foreign keys. A link is stored with a placeholder provider, and the generated column `kind` says
  what the row is. Code reads `kind`; only the OAuth callback and the check for a shared Google account use
  `provider`.
- **Our own reader** (`packages/provider-ics`). It skips events outside the window before parsing
  them and jumps to the window when it expands a series. On the same feeds `ical.js` returned the
  same events and took longer (median on a laptop, 300 events: about 20 ms against 8 ms; 5,000
  events: 287 ms against 44 ms).
- **Fetching.** Only public `https` addresses, at most 3 redirects, each checked like the first,
  15 seconds, 5 MB. In the container, workerd refuses private addresses: checked with workerd
  1.20261216.1 and the configuration format of `container/start.mjs`, which refused `127.0.0.1` and
  a name that resolves to it. The Docker image itself was not tested.
- **An invalid or truncated feed changes nothing.** The run fails and is tried again later.
- **An empty feed asks first**, whatever the number of copies.
- **A missing event is deleted only if it had not started yet.** Feeds drop old events by
  themselves. A missing series is deleted whole, and only if occurrences were still to come. Past
  occurrences of a series that still exists are never cancelled.
- **An event can change shape.** A single event and a series have the same UID. When one becomes the
  other, or a series is cancelled or filtered out, the old copy is removed before a new one is made.
- **The bulk-delete guard counts series too**, one each, for this kind of source.
- **Loops.** An event whose UID belongs to a known copy is skipped: `<event id>@google.com` for
  Google, the `iCalUId` stored in `copy_ical_uids` for Microsoft 365.

## Consequences

- Nothing arrives faster than the publisher updates the feed.
- If the publisher shortens the published period, future copies beyond it are deleted, after a
  question when there are many. They return when the period grows again.
- If a publisher moved the start of a series forward, the copy would lose its earlier occurrences.
  The Outlook feed we checked only cut the end.
- An event that cannot be read (unknown time zone, unsupported repeat pattern) is skipped, counted
  in the preview, and never treated as deleted.
- Copies made in Microsoft 365 before this version have no stored UID, so they are not recognized in
  a feed. The interface warns against adding the link of a calendar Traghetto copies events to.
- Every slice of a run fetches and reads the whole feed again. With a small feed a run
  takes 17 ms of CPU (P50) on Cloudflare; see `docs/architecture/free-tier.md`.
- Time zones come from the feed's own definitions (`VTIMEZONE`), because loading the runtime's costs
  more CPU than reading the feed. Only a complete yearly pair of changes, or a constant offset under
  a Windows name, is trusted: the destination repeats series by the zone's real rules, and
  occurrences that differ would be cancelled. Every other definition, and zones without one yearly
  rule or whose rules changed lately, use the runtime.
- A local time skipped by a clock change moves forward, and of a time that comes twice the first one
  counts (RFC 5545, 3.3.5).
- Bypassing an organization's policy is not a goal: where publishing is turned off, there is no link.
