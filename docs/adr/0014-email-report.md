# ADR 0014: Periodic e-mail report

- Status: Accepted
- Date: 2026-12-10

## Context

The roadmap asks for a periodic e-mail with the upcoming appointments across the connected
calendars, so people who sync a work and a personal calendar see everything in one place.
Traghetto sends no mail today. It runs on the Workers Free plan (ADR 0003): 50 subrequests per
invocation, so a report cannot be built inside the scheduler tick.

## Decision

- **Content.** Daily (today and tomorrow) or weekly (next 7 days) at an hour the user chooses
  in their own time zone, from up to 10 calendars the user picks. Private and confidential
  events show as Busy. Google birthdays, which Google always marks private, are left out unless
  the user includes them (migration 0021), and then show with their title. Copies made by
  Traghetto are left out. The report also shows the sync
  status: profiles with errors, needing a reconnect or paused, unreadable calendars and new
  conflicts since the last report.
- **Per user.** Each user has their own schedule and address (migration 0019). The address is
  confirmed with a 6-digit code (valid 30 minutes, 5 attempts, a new code at most once a
  minute). A refused address pauses only that user's report.
- **Cron and queue.** The existing 5-minute cron runs one indexed query for due reports and
  queues one message per report. The queue consumer reads the calendars and sends the message.
  A report makes at most 40 provider calls; calendars not read within the budget are listed as
  not included.
- **Sending channel, one per instance, set by the owner.**
  - Cloudflare Email Service through an optional `send_email` binding named `EMAIL`.
  - SMTP as the universal channel, with our own small client over `cloudflare:sockets` (port
    465 implicit TLS, or 587 STARTTLS; port 25 is refused because Workers cannot use it).
  - Authentication or configuration errors mark the channel not ready until the owner sends a
    new test. Temporary errors are retried by the queue.
- **No sending from the user's mailbox.** Using the connected Microsoft or Google account would
  need the extra send scopes (`Mail.Send`, `gmail.send`), which are sensitive and would widen
  what the OAuth apps must be verified for, and a report would appear to come from the user.
  The user's calendar grants stay calendar-only.

## Consequences

- The `EMAIL` binding is not in `wrangler.jsonc`: deploying it needs Email Routing / Email
  Service enabled and a verified address, and would break the Deploy to Cloudflare flow for
  everyone else. Whoever wants it adds it to their own configuration.
- On the Free plan, Cloudflare Email Service sends only to verified destination addresses.
- The container has no Cloudflare binding: SMTP only.
- Cost: one extra read per chosen calendar per report, plus one send.
- Our own SMTP client is more code to maintain than a library, but it keeps the bundle small
  and has no dependency that assumes Node sockets.
