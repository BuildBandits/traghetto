# ICS Link Source Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Copy events from a published ICS link to Google Calendar or Microsoft 365 through a normal one-way profile (phase 1 of the spec; file upload is a separate plan).

**Architecture:** A pure reader (`packages/provider-ics`) turns feed text into canonical events for a window, using a new rule expander in `packages/core`. The worker fetches the link, wraps the reader in the existing `SourceAdapter`, and the one-way engine gets separate deletion rules for feeds.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Hono, zod/mini, React, Vitest, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-ics-source-design.md`

## Global Constraints

- Work on branch `feat/ics-source`, after the pending setup-wizard change has its own commit. Commits: Conventional Commits, signed off (`git commit -s`).
- The link is a secret: never in logs, error messages, API responses or the data export.
- `https` only (`webcal://` becomes `https://`), no credentials, no custom port, at most 3 redirects, 15 s timeout, 5 MB limit.
- ICS is never a destination and never two-way.
- UI strings in English and Italian. Examples use `contoso.com`. Changelog under `[Unreleased]`.
- Behavior of Microsoft and Google sources does not change.
- `pnpm check` and `pnpm test:e2e` pass at the end.

## Review Focus

1. A daily evening series in a zone behind UTC with `UNTIL` in UTC: no extra occurrence on the last day (Task 2).
2. An occurrence moved from outside the window into it, or out of it: shown at its new time only (Task 3).
3. A feed with a byte-order mark, LF-only line endings and escaped `\,` `\;` `\n`: read normally (Task 3).
4. Missing `DTEND`: `DURATION`, else one day for all-day events and zero length for timed ones (Task 3).
5. Two ICS connections copied to the same destination calendar: both profiles can be created (Task 5).

---

### Task 1: Check a real Outlook feed (gate)

Blocks Tasks 3 to 8. Task 2 can proceed meanwhile. The probe is throwaway and stays out of the repository.

- [ ] **Step 1:** Write a probe that takes the path of a file containing the link and prints only: size, event count, count of RRULE / RECURRENCE-ID / EXDATE, distinct TZID values, first and last date, property names, and a salted hash of each UID. Never the link, subjects or raw UIDs.
- [ ] **Step 2:** Run it at least four times over 24 hours, with one event edited and one deleted in between, and once after unpublishing and publishing again.
- [ ] **Step 3:** Copy one event into the calendar with Traghetto or Graph and check whether its feed UID equals the `iCalUId` Graph returns.
- [ ] **Step 4:** Record the findings in the spec, replacing the open questions. **Stop and return to the design** if UIDs change between reads or after republishing. If recurring events arrive as separate events without RRULE, revise Task 3 first.

### Task 2: Rule expander

**Files:** Create `packages/core/src/expand.ts`, `packages/core/src/expand.test.ts`; modify `packages/core/src/index.ts`.

**Interfaces — Produces:**

```ts
/** Local starts ("YYYY-MM-DD" or "YYYY-MM-DDTHH:MM:SS", same form as `start`) in [from, to). */
export function expandRule(
  rule: RuleWithWeekStart,
  start: string,
  range: { from: string; to: string },
  /** Exact end in local time; replaces the date-only rule.until. */
  untilLocal?: string,
): string[];
```

- [ ] **Step 1: Write failing tests**, one per line, asserting the full returned array:
  - daily, interval 2, count 3, from `2026-12-01T09:00:00` gives 1, 3, 5 December
  - weekly MO,WE, interval 2, `weekStart` MO and SU give different second weeks
  - monthly on day 31 skips months without one
  - monthly on the last Friday (`ordinal: -1`)
  - yearly on 29 February gives leap years only
  - several `byMonth` with `byMonthDay`
  - count is consumed by occurrences before `from`
  - a weekly series started in 2016 with no end returns only the range
  - `untilLocal: "2026-12-10T20:00:00"` with a daily 20:30 start: last occurrence is 9 December
  - every rule shape accepted by `fromRRule` in `recurrence.test.ts` returns without throwing
- [ ] **Step 2:** Run `pnpm --filter @traghetto/core test`. Expected: FAIL, `expandRule` not exported.
- [ ] **Step 3:** Implement. Calendar arithmetic on UTC-based day numbers, no `Intl`. Without `count`, start at the period containing `from` rather than at `start`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): expand recurrence rules inside a window`.

### Task 3: Feed reader

**Files:** Create `packages/provider-ics/{package.json,tsconfig.json,src/index.ts,src/index.test.ts}` following `packages/provider-google`; move `packages/provider-microsoft/src/windowsZones.ts` to `packages/core/src/` and keep the re-export in provider-microsoft; modify `packages/core/src/model.ts`.

**Interfaces — Consumes:** `expandRule`, `fromRRule`. **Produces:**

```ts
// packages/core/src/model.ts
export type SourceId = ProviderId | "ics"; // CalendarEvent.provider and Calendar.provider use it

// packages/core/src/provider.ts: ProviderError categories gain
//   "feed_unavailable" | "feed_invalid"

// packages/provider-ics
export interface IcsFeed {
  /** All VEVENTs, inside or outside the window. */
  total: number;
  events: CalendarEvent[];
  /** Start of the last non-recurring event in the whole feed. */
  lastSingleStart: string | null;
  skipped: { unsupported_recurrence: number; unknown_zone: number };
  /** Event or occurrence by id, wherever it is; "unreadable" when present but skipped. */
  find(id: string): CalendarEvent | "unreadable" | null;
  series(uid: string): {
    master: CalendarEvent;
    rule: Converted<RuleWithWeekStart>;
    timeZone?: string;
  } | null;
}
export function readFeed(
  text: string,
  window: { timeMin: string; timeMax: string },
  options: { calendarId: string; timeZone?: string; copyUids?: ReadonlySet<string> },
): IcsFeed; // throws ProviderError("feed_invalid")
```

Decisions: an event id is the UID; an occurrence id is `<UID>/<original start>`, with `seriesId` = UID and `originalStart` set. An occurrence without its master is a single event with that same id. Timed values become UTC instants like the Microsoft adapter; `series().timeZone` is the IANA zone of DTSTART. A UID in `copyUids` sets `copyOf: "feed"`. CLASS maps to `visibility`; `X-MICROSOFT-CDO-BUSYSTATUS` to `availability`, else TRANSP. STATUS:CANCELLED sets `cancelled`.

- [ ] **Step 1: Write failing tests** with small inline feeds:
  - folded lines, plus Review Focus 3 in one feed: exact subject and location
  - all-day event over three days: `{ kind: "date" }`, exclusive end
  - Review Focus 4, three cases
  - `TZID=W. Europe Standard Time`, weekly 09:00 across 29 March 2027: `08:00Z` before, `07:00Z` after
  - floating time uses `options.timeZone`; unknown TZID counts in `skipped.unknown_zone` and `find` returns `"unreadable"`
  - EXDATE removes one occurrence; `find` of it returns `null`
  - Review Focus 2, both directions
  - `FREQ=HOURLY`: nothing in `events`, `skipped.unsupported_recurrence === 1`, `find` returns `"unreadable"`
  - `lastSingleStart` ignores an endless series
  - busy status and class mapping; `copyUids` sets `copyOf`
  - HTML text, and a feed without `END:VCALENDAR`: throws `feed_invalid`; a calendar without events: `total === 0`, no throw
- [ ] **Step 2:** Run `pnpm --filter @traghetto/provider-ics test`. Expected: FAIL.
- [ ] **Step 3:** Implement: scan blocks with `indexOf` first, and parse properties only for events in the window, recurring ones, and `find` targets. Convert zones with `Intl`, caching offsets per zone and hour.
- [ ] **Step 4:** Run the new tests and provider-microsoft's. Expected: PASS.
- [ ] **Step 5:** Commit `feat(ics): read calendar feeds into canonical events`.

### Task 4: Fetching a link

**Files:** Create `apps/worker/src/ics/fetch.ts`, `apps/worker/test/ics-fetch.test.ts`.

**Interfaces — Produces:**

```ts
/** https URL without credentials, port, IP literal or local name; null when not acceptable. */
export function normalizeIcsUrl(input: string): string | null;
export function fetchIcs(fetchFn: typeof fetch, url: string): Promise<string>;
```

- [ ] **Step 1: Write failing tests:**
  - `normalizeIcsUrl` accepts `webcal://contoso.com/a.ics` as `https://…`; rejects `http://`, `https://u:p@contoso.com`, `:8443`, `https://10.0.0.1`, `https://2130706433`, `https://[::1]`, `localhost`, `nas.local`, `x.internal`, and a name without a dot
  - three redirects work, a fourth fails, a redirect to `http://` or `https://127.0.0.1` fails without being requested
  - 401, 403, 404, 410 and a `text/html` body: `feed_unavailable`; 429: `rate_limited`; 500 and a timeout: `provider_unavailable`
  - a body over 5 MB without `Content-Length` stops while reading: `feed_invalid`
  - no error message contains the URL, its host or its path
- [ ] **Step 2:** Run `pnpm --filter @traghetto/worker exec vitest run test/ics-fetch.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `redirect: "manual"` and `AbortSignal.timeout(15_000)`; every hop goes through `fetchFn` so it counts against the call budget.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** In the container image, point a public-looking hostname at a private address and confirm that `workerd` refuses the connection. If it does not, restrict its network in `container/start.mjs` and repeat. Record the result in ADR 0015 (Task 8).
- [ ] **Step 6:** Commit `feat(worker): fetch calendar links safely`.

### Task 5: Connection, migration and API

**Files:** Create `migrations/0022_ics_connections.sql`, `apps/worker/src/ics/routes.ts`, `apps/worker/test/ics-connections.test.ts`; modify `packages/security/src/index.ts` (purpose `"ics-url"`), `packages/shared/src/index.ts`, `apps/worker/src/{connections,data,users}.ts`, `apps/worker/src/sync/routes.ts`.

**Interfaces — Consumes:** `normalizeIcsUrl`, `fetchIcs`, `readFeed`. **Produces:**

```sql
ALTER TABLE connections ADD COLUMN ics_url TEXT; -- sealed, purpose 'ics-url', aad 'connections:<id>'
ALTER TABLE connections ADD COLUMN kind TEXT
  GENERATED ALWAYS AS (CASE WHEN ics_url IS NULL THEN provider ELSE 'ics' END) VIRTUAL;
ALTER TABLE event_mappings ADD COLUMN dest_ical_uid TEXT;
```

An ICS row stores the placeholder `provider = 'microsoft'`, `provider_subject = 'ics:<id>'`, `access = 'read'`, `granted_scopes = ''`. **Every read selects `kind AS provider`**, never `provider`, except the OAuth callback lookup. `SourceId` replaces `ProviderId` in `ConnectionSummary`, `CalendarSummary`, `ProfileSide` and `DataExport`.

- `POST /api/v1/connections/ics` `{ name, url }` → 201 `{ id, events }`
- `PUT /api/v1/connections/:id/ics` `{ url }` → 200 `{ events }`; keeps profiles and mappings, sets profiles with a `feed_*` reason back to `unknown`
- `GET /connections/:id/calendars` → one calendar: id = the connection id, `canWrite: false`
- [ ] **Step 1: Write failing tests:**
  - migration: apply 0001–0021, insert a user, connection, tokens, profile, job, mapping and run, apply 0022: every row count is unchanged and `kind` equals `provider`
  - create returns the event count; the stored `ics_url` does not contain the link; no response, export or captured `console` output contains it
  - bad URL → 400, unreadable feed → 502 with its category, and nothing is stored
  - another user's connection → 404 on PUT
  - `/access` and authorize on ICS → 400; ICS as destination → 400; two-way → 400
  - Review Focus 5
  - disconnecting makes no outbound call and removes the row
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the whole worker suite and `grep -rnE "SELECT[^;]*\bprovider\b" apps/worker/src`; each hit reads `kind` or is the OAuth callback. Expected: PASS.
- [ ] **Step 5:** Commit `feat(worker): ICS calendar connections`.

### Task 6: Sync and report from a feed

**Files:** Create `apps/worker/src/sync/open.ts`, `apps/worker/src/ics/missing.ts`, `apps/worker/test/{sync-ics,ics-missing}.test.ts`; modify `apps/worker/src/sync/{adapters,engine,series,routes,twoway,twowaySeries}.ts`, `apps/worker/src/report/jobs.ts`, `packages/core/src/copy.ts`, `packages/provider-microsoft/src/index.ts`.

**Interfaces — Produces:**

```ts
// adapters.ts: SourceAdapter gains
feed?: () => Promise<IcsFeed>; // only for ICS; fetched and parsed once per adapter

// open.ts, used by engine.ts and report/jobs.ts
export function openSource(
  env: Env,
  deps: Deps,
  at: { userId: string; connectionId: string; calendarId: string; timeZone?: string },
  window: { timeMin: string; timeMax: string },
): Promise<SourceAdapter>;

// missing.ts, pure
export function missingFromFeed(
  m: MappingState,
  feed: IcsFeed,
  now: number,
): "delete" | "stop_tracking" | "keep";
```

`missingFromFeed`: found or unreadable → `keep`; already started → `stop_tracking` (status `out_of_window`); later than `lastSingleStart` → `keep`, except when `total === 0`; otherwise `delete`. A found event outside the window follows the existing `out_of_window` path. `keep` does not make the run partial.

Engine rules, ICS only:

- `total === 0` with active copies: pause with `empty_feed_confirmation`. The confirm endpoint accepts it and sets `empty_feed_confirmed`, which skips the bulk guard while the feed is empty and survives until a slice has nothing pending.
- A missing series is deleted only if `dest.listInstances` from now to the window end is not empty; otherwise only its mapping goes.
- The bulk guard counts missing series, one each, and series copies count as active.
- When updating an existing series, `syncSeries` gets a window that starts now, so past occurrences are never cancelled.
- `SkipReason` gains `unsupported_recurrence` and `unknown_zone`, added to the preview and run counts.

`copyUids` for a user: `<id>@google.com` for each copy id, plus every `dest_ical_uid`. The copy id is `dest_event_id`, or `source_event_id` when `origin = 'b'`. `CopyWriteResult` `written` gains `iCalUid?: string`, returned by `createMicrosoftCopy` and stored by every writer of `event_mappings`.

- [ ] **Step 1: Write failing tests.** `ics-missing.test.ts`: one per rule above, plus an all-day event today (`stop_tracking`). `sync-ics.test.ts`, with a feed and a fake Google calendar:
  - first run creates copies; an identical second run writes nothing
  - an edited event is patched; a removed future event is deleted; a removed past event keeps its copy and is not checked again
  - a feed cut from six to three months deletes nothing after its last single event
  - truncated feed: run `failed`, `degraded` / `feed_invalid`, no writes; 404: `degraded` / `feed_unavailable`, and the next scheduled tick still dispatches it
  - empty feed pauses; after confirming with 60 copies, all future ones go over several slices without a second question; the next empty run succeeds quietly
  - seven series disappearing pauses the profile; one with only past occurrences keeps its copy
  - an event whose UID matches a known Google copy, or a stored `dest_ical_uid`, is skipped as `copy`
  - Microsoft as destination: one create and one delete
  - the e-mail report includes ICS events, and lists the calendar as incomplete when events were skipped
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the whole worker suite. Expected: PASS, with existing sync tests unmodified.
- [ ] **Step 5:** Commit `feat(sync): copy events from an ICS link`.

### Task 7: Dashboard

**Files:** Create `apps/web/src/IcsCard.tsx`; modify `apps/web/src/{Accounts,Profiles}.tsx`, `apps/web/src/profileState.ts`, `apps/web/src/i18n/{en,it}.ts`, `tests/e2e/shell.spec.ts`.

- [ ] **Step 1: Write a failing e2e test** with mocked API routes: add a link on Accounts, see "42 events found"; the link field is empty afterwards; the account row has no read/write switch and offers **Replace link**; the profile wizard offers it as source and not as destination; an existing ICS profile has no two-way switch.
- [ ] **Step 2:** Run `pnpm test:e2e -g "ICS"`. Expected: FAIL.
- [ ] **Step 3:** Implement. The card is visible to every user, not only the owner. Its text says: read-only; anyone with the link can read the calendar; updates depend on how often the publisher refreshes the feed; do not use the feed of a calendar Traghetto writes to. Add texts for `feed_unavailable` ("publish the calendar again and replace the link"), `feed_invalid`, the empty-feed question and the two skip reasons. Point to this card from the Microsoft setup, next to the IT request. The card also has step-by-step instructions to find the link in Outlook on the web (Settings, Calendar, Shared calendars, Publish a calendar, all details, **ICS** link), saying that the "Sharing and permissions" window, which asks for an e-mail address, is not the right place, and that a missing section means the organization blocks publishing. Check every label against the real page in English and Italian.
- [ ] **Step 4:** Run the e2e suite, including accessibility. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): add ICS calendars from Accounts`.

### Task 8: Documentation and measurement

**Files:** Create `docs/adr/0015-ics-source.md`; modify `CLAUDE.md` (layout), `README.md`, `CHANGELOG.md`, `docs/architecture/{overview,free-tier}.md`, the privacy text used by `apps/web/src/Legal.tsx`.

- [ ] **Step 1:** Write the ADR: reasons, own reader, deletion rules, loop detection and its limit, additive migration, network result from Task 4.
- [ ] **Step 2:** Update the other documents. Prepare the same Outlook instructions, with screenshots free of personal data, as a page for the public documentation site (separate repository; publishing needs the user's go-ahead). Privacy: the link is stored encrypted, and event content is read at each run and not stored in phase 1.
- [ ] **Step 3:** Run `pnpm check` and `pnpm test:e2e`. Expected: PASS.
- [ ] **Step 4:** With the user's go-ahead, deploy to a test installation, run the Task 1 feed for a day, and record CPU P50 and P90 in `free-tier.md`. If the P50 is above 30 ms, reduce it before release.
- [ ] **Step 5:** Commit `docs: ICS calendars as a source`.
