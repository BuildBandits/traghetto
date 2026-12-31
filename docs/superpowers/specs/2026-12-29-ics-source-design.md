# ICS calendar as a source

Status: approved 2026-12-29.

## Why

Some organizations do not let people register an application in Microsoft Entra ID, and Microsoft's
default consent policy requires an administrator to approve calendar access (ADR 0005). These
people cannot use Traghetto at all today. Many calendar apps can publish a calendar as an ICS link
or export it to an `.ics` file. Traghetto should accept both as a source, so a work calendar can
still be copied to a personal one.

## Goals

- Copy events from an ICS link to Google Calendar or Microsoft 365, automatically, with the same
  filters, privacy options, preview, activity and guards as other one-way profiles.
- Then: the same from an uploaded `.ics` file, refreshed by uploading a new one.
- Stay usable on the Workers Free plan.

## Non-goals

- Writing to an ICS calendar, or two-way sync with one.
- Bypassing an organization's policy. If publishing is turned off, the link does not work and
  Traghetto says so.
- Publishing an ICS feed from Traghetto.
- Reading descriptions, attendees or meeting links from the feed.

## Anti-goals

- Deleting good copies because a feed was empty or truncated.
- Presenting an uploaded file as if it were kept up to date.

## Approaches

| Approach    | Trade-off                                             |
| ----------- | ----------------------------------------------------- |
| Link only   | Automatic, but useless where publishing is blocked    |
| File only   | Works without publishing, but every refresh is manual |
| Link + file | Covers both; more work, though the reader is shared   |

**Chosen: link + file, link first.** Two releases: phase 1 the link, phase 2 the file.

For the reader, a throwaway prototype compared a library (`ical.js`) with a small reader of our
own (local Node on a laptop, synthetic feeds, 10 % weekly series, window of 15 + 90 days; first
run in a fresh process / median of repeated runs):

| Feed                                      | Size   | `ical.js`    | Own reader |
| ----------------------------------------- | ------ | ------------ | ---------- |
| 300 events over 6 months, no descriptions | 116 KB | 79 / 19 ms   | 8 / 4 ms   |
| 300 events, 2 KB descriptions             | 805 KB | 81 / 21 ms   | 8 / 5 ms   |
| 1,000 events, 2 KB descriptions           | 2.7 MB | 174 / 52 ms  | 20 / 11 ms |
| 5,000 events over 5 years                 | 1.9 MB | 551 / 287 ms | 25 / 14 ms |

**Chosen: our own reader.** It skips events outside the window before parsing them and jumps
straight to the window when expanding a series. The prototype handled weekly rules only and did
not run on Cloudflare, so these numbers show the ratio, not the production cost.

## Design

### Connection

- A new connection type, `ics`, next to `microsoft` and `google`. It holds one calendar, is always
  read-only and never appears as a destination. The API rejects it as a destination and for two-way.
- **Accounts** gets a third card, "ICS calendar", open to every user: a name and a link. It needs
  no app registration. Saving reads the link once and shows the number of events found, or why
  it failed.
- The link is a secret: anyone who has it can read the calendar. It is encrypted at rest (ADR
  0007), never returned to the browser, and absent from logs, errors and the data export.
- The link can be replaced without recreating the profiles that use it.
- Because it reads through the common source adapter, it also works in the e-mail report.
- The `connections` table is not rebuilt: dropping it, even inside a transaction with deferred
  foreign keys, cascades and deletes every profile. ICS connections are marked by an added column,
  and a generated `kind` column (`microsoft`, `google` or `ics`) is what the code reads. The
  migration is tested on a populated database.

### Fetching a link

- `https` only; `webcal://` is rewritten to `https://`. No credentials in the URL, no custom port.
- Up to 3 redirects, each checked like the original. No IP literals or local names. In the
  container version the resolved address must be public too, since it can reach the local network.
- 15 second timeout and 5 MB limit, enforced while reading. One fetch per run slice:
  a continuation reads the feed again.
- Read at the interval of the profile. The UI says the publisher decides how often the feed itself
  changes, so updates can arrive later than the interval.

### Reading events

- New package `packages/provider-ics`, without I/O in the parser, so the browser can use it too.
- Fields: UID, SUMMARY, LOCATION, DTSTART, DTEND or DURATION, CLASS, STATUS, TRANSP,
  X-MICROSOFT-CDO-BUSYSTATUS, RRULE, EXDATE, RECURRENCE-ID.
- Identity: the UID for a single event and for a series; UID plus original start for an occurrence.
  An occurrence without its master is a single event.
- Series: rules go through the existing `fromRRule`; a new expander lists occurrences in the
  window for every rule that function accepts. An unsupported rule is skipped, counted as such in
  preview and activity, and never treated as deleted.
- Time zones: IANA names, and Windows names through the existing CLDR table. Times without a zone
  use the user's zone. An unknown zone skips the event and counts it.

### Deletions

A feed has no lookup for a single event, and it may cover a limited, moving period.

- **Invalid feed** (not a calendar, no closing `END:VCALENDAR`, over the limit): the run fails and
  changes nothing.
- **Empty feed** (no events at all, inside or outside the window) while copies exist: the profile
  pauses and asks, whatever the number of copies. Confirming removes the future copies, stops
  tracking the past ones, and accepts an empty feed until events return. The confirmation lasts
  until that work is finished, across continuations.
- **Event missing from a valid feed:** the copy is removed only if the event had not started yet.
  Past copies stay. If the publisher shortens the period, copies beyond it go too: the originals are
  untouched, the copies return when the period is extended again, and the bulk-delete guard asks
  first when there are many.
- **Series missing from a valid feed:** removed whole, past occurrences included, as for the other
  providers, but only if it still had future occurrences. While a series exists, its past
  occurrences are never cancelled because the feed no longer lists them.
- **Bulk-delete guard:** for ICS sources it also counts series, one each. Today it counts only
  single events; changing that for the other providers is a separate decision.

### Loops

Feeds do not carry the Traghetto copy marker, so a feed of a calendar that receives copies could
copy them again. Events whose UID belongs to a known Traghetto copy are skipped: Google copies
through their event id, Microsoft copies through the `iCalUId` stored when the copy is created.
Microsoft copies made before this feature are not recognized; the setup text warns against using
the feed of a calendar Traghetto writes to.

### Uploaded file (phase 2)

- The browser parses the file and sends only the fields above, for events that end after the start
  of the largest allowed window. The file itself is never uploaded.
- The events are stored encrypted in D1, replaced at each upload and deleted with the connection.
  This is new: today Traghetto keeps little event content, so the privacy page must say it.
- Before an upload replaces the previous one, the user sees how many events are added, changed and
  missing. Missing events are deleted only between the first and last event of the new file.
- The account and its profiles show the date of the last upload. No claim of automatic sync.

### Failures the user sees

- Link gone or refused (401, 403, 404, 410): the profile is marked `degraded`, with
  "publish the calendar again and replace the link". It keeps trying at its interval, so a brief
  outage heals by itself.
- A sign-in page instead of a calendar: same message.
- Temporary errors: retried at the next run, like other providers.

## What a real Outlook feed looks like

Checked on 2026-12-29 with a test calendar published from Outlook on the web by a work account.

- UIDs do not change after an edit, or after unpublishing and publishing again (which changes the
  link). Still to check: a read a day later.
- Changes appeared within minutes. The old link stops working once the calendar is unpublished.
- Series keep their rule; a cancelled occurrence is an EXDATE, a changed one has a RECURRENCE-ID and
  the UID of the series.
- The feed covers about one year back and one ahead, and the UNTIL of a longer series is cut to that
  period. The copy gets a later end as the feed moves forward.
- Private events are marked `CLASS:PRIVATE` and have no description.
- DTSTAMP is the time of the read and SEQUENCE stays 0: neither tells whether an event changed.

## Checks

- Unit tests for the reader and expander: folded lines, all-day events, daylight saving changes,
  moved and cancelled occurrences, EXDATE, Windows zones, truncated and empty feeds.
- Worker tests for link checks and redirects, each deletion rule, loops, the migration, and secrecy
  of the link.
- Before release: CPU time on Cloudflare with the real feed. If the P50 of a run is above 30 ms
  (today's P90 of all sync runs), reduce it first.

## Documentation

ADR 0015, setup guide text, privacy page, changelog, and the free-tier measurements.

## Left to the builder

Table layout, module boundaries, exact texts (English and Italian), and card layout, following
what exists.
