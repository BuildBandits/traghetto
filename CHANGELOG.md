# Changelog

All notable changes are documented here. The project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.9.1] - 2027-01-01

### Changed

- Updated dependencies, among them Hono 5.0.6, Vite 8.4.6, Wrangler 4.177.0 and the Titillium Web
  font 6.0.0. Font files are always served as separate files, as the Content Security Policy
  requires. No change to how Traghetto works.

## [0.9.0] - 2026-12-31

### Added

- **Calendar links (ICS)** as a one-way source, for when your organization does not allow app
  registrations: publish the calendar, add its link in **Accounts**, with instructions for Outlook,
  and use it in a profile or in the e-mail report. The link is stored encrypted and never shown
  again. Traghetto asks before deleting copies when the calendar behind the link is suddenly empty,
  and keeps the copies of past events (migration 0022, ADR 0015).
- A **Help** link in the sidebar, next to Privacy and Terms, opens the documentation in your
  language.
- An address that does not exist shows a "Page not found" page instead of the Overview.
- The Microsoft 365 setup has a ready-made message for your IT department, for when you are not
  allowed to register applications.

### Changed

- **Accounts** starts with one tile per source, with its state (connected, reconnect needed, not
  connected, not set up). A tile opens a window with the setup guide or the sign-in, full screen on a
  phone; what you typed is kept if you close it before saving. An account whose access expired has
  its own **Reconnect** button. A connected tile says **Add another**: every source takes more than
  one account or link.
- **New** on the **Profiles** page is disabled until the accounts a profile needs are connected, and
  the page says what is missing.
- The Microsoft 365 setup no longer suggests a separate Microsoft Entra tenant for a work calendar:
  by default an administrator of your organization still has to approve calendar access.
- The privacy policy and terms follow your language when you are signed in. Signed out, they are in
  English.
- The Traghetto icon in the sidebar opens the product website instead of the GitHub repository.
- In Italian the sidebar says **Profili**; the page keeps its full title, **Profili di
  sincronizzazione**.
- The button that opens a new sync profile on the **Profiles** page now just says **New**; the
  form keeps its full title.

### Fixed

- Profiles run at the interval you chose. A scheduler tick a few milliseconds early used to skip a
  profile until the next one, so "every 5 minutes" was often every 10.
- The preview no longer lists series that are Traghetto copies as series to create. The sync already
  skipped them; they now count as skipped copies.
- The preview result goes away once the profile runs, instead of still listing events to create.

## [0.8.2] - 2026-12-13

### Changed

- The sidebar no longer has the theme and language pop-up next to your name: both are in
  **Settings**. The version moved under the Traghetto name, next to Privacy and Terms (next to the
  name at the top on a phone).
- **E-mail sending** moved from **Settings** to the **Report** page, above the e-mail report, like
  accounts and profiles have their own pages. The report card reloads when sending becomes ready.

### Fixed

- The footer of the report e-mail pointed to **Settings**; it now says to turn the report off on
  the **Report** page and links there.

## [0.8.1] - 2026-12-13

### Added

- Google birthdays have their own choice. Google marks every birthday private and does not let you
  change it, so a profile no longer treats them as private events: **Google birthdays** in the
  profile decides whether they are copied, as "Busy" or with their subject. The e-mail report
  leaves them out unless you tick **Include Google birthdays**, and then shows their name. Traghetto
  never changes or deletes a birthday (migration 0021).

### Changed

- Profiles stop copying Google birthdays unless you turn them on. In one-way profiles, copies of
  birthdays already made are removed at the next run. In two-way profiles they stay until you
  delete them, and a deleted birthday copy is no longer created again.
- The Italian interface, report e-mail and documentation say "sincronizzazione" instead of
  "sync" (for example **Profili di sincronizzazione**), and "servizio" instead of "provider".
- New typeface: Titillium Web (Accademia di Belle Arti di Urbino), bundled with the app, replaces
  Inter and Space Grotesk. Its letters are scaled to an x-height of 0.53 (`font-size-adjust`), a
  little larger, without changing the layout.
- Server error messages are shown in Italian in the Italian interface (#8); unknown or technical
  text, such as a mail server's reply, stays as sent.
- Disconnecting an account first asks for confirmation and names the sync profiles that will be
  deleted with it.

### Fixed

- Dates and numbers follow the interface language instead of the browser's.
- Activity: the success rate is rounded down, so failed runs never read as 100%.
- Profiles: the subtitle of a two-way profile shows ⇄ instead of →.
- What copies contain is described correctly on the sign-in page and in the profile wizard: the
  location only if you turn it on, never descriptions, attendees or meeting links.

## [0.8.0] - 2026-12-11

### Known limitations

- The container target is still experimental; Cloudflare Workers stays the reference deployment.
- The Deploy to Cloudflare button has had little testing; `pnpm run deploy` from a clone is the
  tested path.
- Cloudflare Email Service on the Workers Free plan sends only to verified destination addresses;
  use an SMTP server to reach any address.
- Server error messages are shown in English also in the Italian interface (#8).

### Added

- Periodic e-mail report: daily or weekly, your upcoming appointments from the calendars you
  choose and the sync status; sent with Cloudflare Email Service or any SMTP server (ADR 0014,
  migration 0019).
- Activity: pointing at (or tapping) a day in the runs-per-day chart shows its numbers: runs,
  succeeded, failed and changes written.
- The time zone reminder offers the browser's zone in one click (for example "Use
  Europe/Rome"), or another one in Settings.
- Product site with the user and self-hosting guides in English and Italian:
  https://traghetto.buildbandits.com. `scripts/screenshots` (`pnpm screenshots`) captures its
  product tour from seeded placeholder data.
- E-mail report: **Send now** sends today's report right away without changing the schedule,
  once every 5 minutes (migration 0020).
- The Traghetto icon in the sidebar opens the GitHub repository.
- Signed-out home page for a personal installation (#6): sign-in comes right after the
  headline on phones, a "personal installation" note, links to the product site, the
  self-hosting guide and the repository. Search engines are asked not to index the instance
  (`noindex` meta tag, `X-Robots-Tag` on assets and API, `robots.txt`).
- **Report** page in the sidebar: the e-mail report settings with the last and next send, and a
  preview of the report as it would be sent now (rendered by the server in a sandboxed frame,
  `GET /api/v1/report/preview`). "E-mail sending" stays in Settings for the owner.
- A report that is on can be turned off even while e-mail sending is not ready or the time zone
  is missing.

### Changed

- The self-hosting and container guides moved to the product site; `docs/deployment/` keeps
  short pointers and the verification status. The e-mail settings link opens the guide in the
  interface language.
- E-mail addresses are no longer pre-filled in "Send a test to" and the report's "Send to": the
  fields start empty and suggest the addresses of the connected accounts.
- The "E-mail sending" and "E-mail report" cards show their state as a badge (Ready, Not
  tested, Active, To confirm, Paused, Off) and, once set up, a summary with an **Edit** button
  instead of the full form.
- The report e-mail has a header with the instance's icon and name, day blocks, a coloured sync
  status box and an "Open Traghetto" button; "Settings" in the footer links to the instance's
  Settings page.
- The e-mail report card tells a send channel that is saved but not tested yet apart from a
  missing one, instead of saying that e-mail sending is not set up.
- Report e-mail: timed events are listed on every day they cover (started before the window or
  spanning midnight, with "22:00 →" and "→ 02:00"), and calendars read only in part are named as
  possibly incomplete.
- E-mail sending: Cloudflare's daily limit is retried an hour later instead of right away; an SMTP
  session gives up after 60 seconds in total; the saved SMTP password has a visible "leave it empty"
  hint.

### Fixed

- Report window on days where the clocks skip midnight (for example America/Santiago): the day
  starts after the jump instead of an hour off.

## [0.7.0] - 2026-12-09

### Known limitations

- The container target is experimental: validated on Linux (x86-64) with real accounts, not yet
  in long-term use. Cloudflare Workers stays the reference deployment.
- The Deploy to Cloudflare button is not verified yet: it needs the public repository.

### Added

- Community files: Code of Conduct, governance, maintainers, trademark policy, issue and pull
  request templates. Contributions need a DCO sign-off (`git commit -s`).

- Experimental container target (ADR 0013): the same Worker runs in Docker with `workerd`,
  which provides D1, the queue, the cron and the static assets; migrations are applied at start.
  Guide: `docs/deployment/container.md`.
- Container images on GitHub Container Registry (`ghcr.io/buildbandits/traghetto`) for x86-64 and
  arm64: `latest`, `X.Y.Z` and `X.Y` from releases, `dev` from the main branch.
- Replace the authenticator app without removing it first: the current app keeps working until
  the new one is confirmed, and the recovery codes stay (migration 0018).
- Conflicts are paged like Activity. `GET /api/v1/conflicts` now returns `{ items, total }` and
  takes `?page=&size=`.
- Activity opens with a summary of the retention period: runs, success rate, failures, changes
  written and a runs-per-day chart (failed runs striped, not only red).
- Activity is paged like a data table: 25, 50 or 100 rows per page, page numbers and the
  position in the total (`GET /api/v1/sync-runs?page=&size=`).
- Deleting a profile asks for confirmation and can also remove the copies it made (ADR 0012,
  migration 0017). Only events still marked as that profile's copies are deleted, on both sides
  for two-way profiles; the removal runs in the background and shows how many copies are left.
- Accessibility checks (axe, WCAG 2.2 AA) in the end-to-end tests for every page, light and
  dark, desktop and mobile width.
- Self-hosting guide: creating a sync profile, updating, removing Traghetto, verification
  status.
- Private copies: a profile option per destination calendar marks the copies written there as
  private (Outlook "Private", Google "Private"). People who can see that calendar see only the
  time. Originals are never changed. Turning the option on updates existing copies at the next
  run; turning it off leaves two-way copies private. Recurring series already copied by a
  two-way profile get the flag at their next change.

### Changed

- The project is now called **Traghetto** (formerly CalendarBridge) and lives at
  `github.com/BuildBandits/traghetto`. Copies made under the old name keep their markers and
  stay recognized; stored secrets stay readable.
- New app icon: a calendar with two-way arrows and a ferry, for the new name.
- On desktop the sidebar no longer repeats the name at the top; the logo and name stay at the
  bottom.
- Accounts connect with write access; each connected account has a read and write / read-only
  switch, saved at once. Read-only pauses the profiles that write to the account; write access
  comes back without a new sign-in when it was granted before. Profiles shows a warning when no
  account allows writing, and a profile writing to a read-only account cannot be started.
- Show calendars toggles to Hide calendars.
- Profile editor: option help texts sit behind an "i" (hover, keyboard focus or tap); Edit shows
  an arrow for the section it opens; Tools is one list with a row per tool.
- Text fields and selects have the same height everywhere; the warning banner's button uses the
  warning tone; Privacy and Terms pages have a header with the logo.

### Fixed

- Overview counted the last 24 hours on only the newest 25 runs after Activity paging; it reads
  100 again, as before.
- The setup wizard showed `workers.dev` as the Google authorized domain; it is the account's own
  `<subdomain>.workers.dev`.
- Text contrast of status badges (light theme) and primary buttons (dark theme); sign-in screens
  have a main landmark and the second-step setup has a page title.
- Sign-in attempt limit is atomic; a half-finished password sign-in ends after five wrong codes;
  a manual run is not queued twice (migration 0016).
- Turning two-way off no longer treats the events born on the second calendar as copies: they
  were rewritten with the copy settings and deleted with the copy on the first calendar.
- A copy made by any profile is never copied again, and a profile copying the same calendars
  the other way is refused: two opposite profiles copied each other's copies without end.
- The bulk-delete confirmation also counts copies not checked yet in the current step, so a
  large calendar emptied at once pauses before the first deletion.
- A passkey sign-in or a step-up no longer resets the count of wrong passwords from the same
  address: a member could otherwise guess the owner password without limit.
- Self-hosting guide: the sign-in reset command is one line (Windows), and removal detaches the
  queue consumer before deleting the Worker and the queue.
- Creating invitations, removing people and changing app registrations need a sign-in from the
  last 15 minutes, confirmed in place with a passkey or a code.
- Removing a person also disconnects their accounts (their profiles go with them). A member
  cannot remove their only passkey. Removing the last sign-in factor is guarded against
  parallel requests. An invitation revoked or expired during registration cannot be used.
- Reconnecting an account with read access pauses the profiles that write through it, and a
  profile cannot be enabled without write access. Google no longer merges a new consent with
  an earlier one, and disconnecting does not revoke a Google grant another user still uses.
- Sign-in limits count IPv6 addresses per /64 network.
- Token refresh uses a token renewed meanwhile by another run instead of refreshing again.
- A continuation run is queued only after the profile lease is released.
- At most 10 profiles per person; Find duplicates adopts 25 copies per request (was 30) to stay
  within the request subrequest limit.
- The Accounts page shows only known values from the sign-in callback address.
- Invocation logs are off: they would store request URLs, including OAuth callback codes.
- The activity retention cleanup read every activity row on every scheduler tick (92 % of the
  D1 rows read, growing daily); it now reads only the rows it deletes.

### Documentation

- Free plan measurements from a production installation (`docs/architecture/free-tier.md`).
- Recurrence compatibility between Microsoft 365 and Google: supported and unsupported patterns,
  what was verified on real calendars (`docs/architecture/recurrence-compatibility.md`).
- Self-hosting guide: Google on `workers.dev` (authorized domain, unverified consent screen,
  brand verification), reusing an app registration for a test installation, the access switch,
  and connecting real accounts verified on a fresh install.
- Self-hosting guide: `PUBLIC_URL` is a secret; turning off `workers.dev`; HSTS
  `includeSubDomains` note; the sign-in reset touches only the owner; Microsoft consent must be
  removed by hand. ADR 0007 states that key rotation is not implemented.

## [0.6.0] - 2026-12-01

### Known limitations

- Two-way series: a rule change that affects only occurrences beyond the window (for example an
  end date moved past it) propagates only when an in-window occurrence changes too.
- Cancelled occurrences are never restored: at occurrence level the cancellation wins (logged).
- A moved all-day occurrence of an Outlook series in a zone at UTC+13/+14 may be keyed one day
  off.

### Added

- Two-way profiles copy recurring events as real series (design:
  `docs/architecture/two-way-series.md`). Rule changes flow both ways (origin wins, logged on the
  Conflicts page), occurrence edits and cancellations sync per occurrence, deleted series are
  deleted on the other side, and meetings organized by others are never written. Existing
  two-way profiles stay on individual occurrences until switched and previewed (migration 0015).
- The preview lists the series a two-way profile will create, pair or check.
- Run all button on the Profiles page; live run state on profile cards.
- New app icon set, web app manifest and two-color wordmark.

### Fixed

- All-day occurrences of Outlook series were keyed one day early, so series sync deleted the
  copy's in-window occurrences of all-day series (one-way and two-way series mode).
- Graph series range date computed in the start's zone when no user zone is set.
- Mobile layout of activity tables and long app registration IDs.
- The web app manifest is served as JSON.

## [0.5.0] - 2026-11-26

### Known limitations

- Invited people sign in with passkeys only; there are no per-user passwords (password hashing
  does not fit the Free plan CPU limit). The owner signs in with `ADMIN_PASSWORD` plus a second
  step, or with a passkey.
- The authenticator app cannot be replaced in one step: remove it and set it up again (allowed
  while a passkey exists).

### Added

- New interface following the approved prototype: sidebar navigation, Overview dashboard
  (attention items, stats, profiles, recent activity), redesigned Profiles, Accounts, Activity,
  Conflicts and Settings; self-hosted fonts, design tokens, light and dark themes.
- Languages: English and Italian, switchable from the sidebar menu and Settings.
- New profile wizard in five steps; Preview is the highlighted first step, Start explains why it
  is disabled; tools (Find duplicates, Delete) moved inside Edit; calendars sorted A-Z.
- Conflicts show a changed start and end of the same event as one "Time" item.
- Sign-in security (ADR 0011): passkeys, authenticator app (TOTP, RFC 6238), ten one-time recovery
  codes. The password is always followed by a second step; a fresh installation must set one up
  first. The owner can turn password sign-in off once a passkey exists. Changing sign-in methods
  needs a recent sign-in, confirmed in place with a passkey or a code.
- Sessions: device, browser, IP and approximate location for each session, sign out any of them
  or all others. Ended sessions are deleted with their details.
- Other people by invitation: single-use links valid 72 hours, passkey registration, separate
  data per person; the owner sees people and pending invitations and can revoke or remove them.
  Every user has an editable display name; Owner and Member are roles.
- Settings: activity retention (7, 30 or 90 days), export of profiles and settings as JSON
  (no tokens), deletion of all of a user's synchronization data.
- Signed-out landing page explaining CalendarBridge; Privacy and Terms linked from it and from
  the sidebar.

### Changed

- App registrations (OAuth clients) can be changed by the owner only.
- The privacy policy lists the session details that are stored.

## [0.4.0] - 2026-11-26

### Known limitations

- Two-way profiles copy recurring events as individual occurrences; real series are supported
  in one-way profiles only.
- Sync runs measure 11–13 ms CPU, slightly above the 10 ms Free plan limit (see
  `docs/architecture/free-tier.md`).

### Added

- Two-way synchronization (ADR 0009): three-way field merge with a canonical baseline, origin
  wins same-field conflicts (listed on the new Conflicts page), deletions propagate both ways,
  edits beat deletes, meetings organized by others are never changed or deleted, copies are
  never re-copied. One-way profiles convert in place after a preview. Verified on real
  Microsoft 365 and Google calendars (edits, creations, deletions both ways, conflicts).
- One-way: copies deleted in the destination are recreated, also when the source is unchanged.
- Recurring events copied as real series in one-way profiles (ADR 0010): rule conversion between
  Graph and RRULE, occurrences reconciled by original start, unconvertible rules fall back to
  occurrences. Verified on real calendars: weekly and "second Tuesday" series created as series,
  a series moved to another weekday, a single occurrence cancelled, a series deleted.
- Sync interval from 5 minutes to 1 day (default 30 minutes).
- Failed runs show a sanitized error message in Activity; a warning appears when an enabled
  profile has not run for three intervals.

### Fixed

- Activity API renamed to `/api/v1/sync-runs`: tracker blockers blocked `/v1/activity`.
- A successful run clears the previous run's error.

## [0.3.1] - 2026-11-25

### Changed

- Worker bundle reduced from 947 KB to 122 KB: `zod/mini` instead of classic zod, minified
  build. Measured CPU per sync run dropped from 10–26 ms to 5–12 ms (Free plan limit: 10 ms).
- Derived encryption keys are cached per isolate.

### Fixed

- The write-access checkbox now reflects the existing connection.
- Empty 202/204 API responses no longer show an error ("Run now").

### Verified

- Google to Microsoft 365 on a real account.

## [0.3.0] - 2026-11-25

### Added

- One-way synchronization in both directions: Microsoft 365 to Google and Google to Microsoft 365
  (ADR 0008). Window scan with content hashes, ownership through event mappings, recurring
  events as occurrences, bounded runs with continuations, bulk-delete guard, mandatory preview.
- Sync profiles: create, edit, preview, start, pause, run now, delete (copies stay); Activity page.
- Privacy defaults for work-to-personal copies: subject and times only; private events as "Busy",
  configurable to copy the subject or skip.
- Per-user time zone; Microsoft copies use Windows zone names mapped from CLDR.
- Find and adopt duplicates already in a Google destination (migration from gSyncit).
- New CalendarBridge icon.

### Verified

- Microsoft 365 to Google on a real account, including adoption of existing gSyncit copies.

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
- Optional Microsoft tenant ID for single-tenant app registrations (avoids `AADSTS50194`).
- Public `/privacy` and `/terms` pages, required by Google before publishing the OAuth app.
- OAuth callback errors report the OAuth and AADSTS codes.

### Fixed

- First deploy failed because migrations ran before D1 was provisioned.

### Verified

- Deployed to a real Cloudflare account with a custom domain; connected a Microsoft 365 work
  account (single-tenant registration) and a Google account (published, unverified app) and
  listed calendars on both.

## [0.1.0] - 2026-11-25

### Added

- Milestone 0.1.0 foundation: pnpm monorepo, Hono Worker with `/api/health`, scheduler and queue
  handler stubs, React dashboard shell, initial D1 schema with job leases, Vitest and Playwright
  tests, GitHub Actions CI, architecture docs and ADRs 0001–0004.
