# Free plan analysis

Traghetto targets the Cloudflare Workers Free plan for normal personal use. This is an
engineering requirement to measure, not a guarantee.

Figures checked on 2026-11-25. Always confirm against the official pages:

- <https://developers.cloudflare.com/workers/platform/limits/>
- <https://developers.cloudflare.com/workers/platform/pricing/>
- <https://developers.cloudflare.com/d1/platform/limits/>
- <https://developers.cloudflare.com/queues/platform/limits/>
- <https://developers.cloudflare.com/durable-objects/platform/pricing/>

## Relevant limits (Workers Free)

| Resource                       | Limit                                                 | Consequence for Traghetto                                      |
| ------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------- |
| Requests                       | 100,000 / day                                         | Dashboard + API traffic only; static assets do not count       |
| CPU time                       | 10 ms per request, per cron run, per queue invocation | JSON parsing of large provider pages must be sliced            |
| External subrequests           | 50 per invocation                                     | Hard cap on provider API calls per slice (incl. token refresh) |
| Cloudflare-service subrequests | 1,000 per invocation                                  | D1 calls per slice                                             |
| Cron Triggers                  | 5 per account                                         | One scheduler cron for all profiles                            |
| Cron wall-clock                | 15 min                                                | Not the bottleneck; CPU is                                     |
| D1 rows read                   | 5,000,000 / day                                       | Enforced since 2026-09-01: queries fail when exceeded          |
| D1 rows written                | 100,000 / day                                         | Do not write per unchanged event; batch writes                 |
| Queues                         | 10,000 operations / day                               | Write + read + delete ≈ 3 ops per message                      |
| Queue retention                | 24 h, fixed on Free                                   | Queue is not a source of truth                                 |

## Estimated baseline (1 user, 1 profile, 5-minute interval)

| Item                                                | Per day                                                  | Share of limit          |
| --------------------------------------------------- | -------------------------------------------------------- | ----------------------- |
| Cron runs                                           | 288                                                      | —                       |
| Queue operations                                    | ~864 (288 × 3)                                           | ~9 %                    |
| D1 writes (job row + cursor checkpoint, no changes) | ~600–900                                                 | <1 %                    |
| D1 reads (due-profile scan + job state)             | low thousands                                            | <0.1 %                  |
| Provider calls with no changes                      | 288 × (1 delta call per side + occasional token refresh) | well under 50 per slice |

These were the estimates; measured numbers follow below (0.9.0).

## Design rules that follow

1. One scheduler cron. Profiles are selected by an indexed `next_run_at` query.
2. Each profile run executes in queue invocations, each with its own budget.
3. A slice stops at a configurable subrequest budget (default 40 of 50) and checkpoints.
4. Cursors advance only after changes are durably recorded.
5. No per-event log rows for unchanged events. Activity is aggregated per run.
6. Log retention is configurable and enforced by the scheduler.
7. When a daily budget nears its limit, defer work and lengthen intervals; never switch to paid.

## E-mail report cost

- One indexed D1 query per scheduler tick to find due reports.
- Per report: one queue message, at most 10 calendars with up to 5 list calls each, and one
  send. A report stops at 40 provider calls (the 50 subrequest limit leaves room for the send
  and D1) and lists calendars it could not read as not included.
- Cloudflare Email Service on the Free plan delivers only to verified addresses.

## Measurements (0.3.1, one user, two profiles, ~30 events each)

| Invocation                         | CPU    |
| ---------------------------------- | ------ |
| Sync run, access token still valid | ~5 ms  |
| Sync run with a token refresh      | ~12 ms |
| Scheduler tick                     | 1–3 ms |
| API request, cold isolate          | 4–7 ms |

Before 0.3.1 (947 KB bundle) sync runs measured 10–26 ms.

Measured 2026-11-26 with the destination check (one-way) and two-way sync:

| Invocation                                  | CPU    | Calls |
| ------------------------------------------- | ------ | ----- |
| One-way run (source scan + destination ids) | ~13 ms | 4     |
| Two-way run (both scans, one pair update)   | ~11 ms | 3     |

Both are slightly above the documented 10 ms Free plan CPU limit; Cloudflare has completed every
run so far. This stays an open risk to reduce before 1.0.

## Measurements (0.9.0, 2026-11-26 to 2026-12-03)

Production installation: one user, two enabled profiles (one-way and two-way, both every
30 minutes), about 50 mapped events, about 90 runs a day averaging 8.5 provider calls. Source:
Cloudflare GraphQL analytics (`workersInvocationsAdaptive`, `d1AnalyticsAdaptiveGroups`,
`queueMessageOperationsAdaptiveGroups`) and `wrangler d1 insights`, seven days.

CPU per invocation (ms):

| Invocation             | Count | P50 | P90 | P99 |
| ---------------------- | ----- | --- | --- | --- |
| Queue (sync run)       | 468   | 21  | 30  | 39  |
| Cron (scheduler tick)  | 2,033 | 2.5 | 4.5 | 7   |
| Fetch (dashboard, API) | 859   | 2.4 | 9.3 | 24  |

Sync runs are consistently above the documented 10 ms. No invocation failed in the seven days
(0 errors, none for exceeded CPU), so the limit is not enforced per invocation at this level
today. It remains the main risk: Cloudflare can enforce it at any time.

Daily usage:

| Resource         | Per day        | Share of the Free limit |
| ---------------- | -------------- | ----------------------- |
| Queue operations | 130–290        | 1–3 %                   |
| D1 rows written  | 700–1,600      | 1–2 %                   |
| D1 rows read     | 70,000–320,000 | 1–6 %, growing          |
| Requests         | 330–580        | <1 %                    |

D1 rows read grew every day: the activity retention cleanup ran on every scheduler tick (every
5 minutes) and, with a retention lookup per row, scanned all of `sync_runs` each time. It was
92 % of all rows read. With about 10 profiles at 5 minutes and 30 days of activity it would
have passed the 5,000,000 rows-a-day limit. Fixed in 0.9.0: one delete per user on the
`(user_id, started_at)` index, which reads only the rows it deletes.
Measured after the fix: about 1,800 rows read over most of a day, down from about 320,000.

The Activity summary reads every stored run of the user once per page view (about 8,600 rows
for one profile at 5 minutes with 30 days of retention); fine for a few views a day.

Scaling from these numbers, per profile:

- Queue: about 3 operations per run. At 5 minutes, 864 a day: the 10,000 limit allows about 11
  profiles per installation. At 30 minutes, about 70.
- D1 writes: about 15 rows per run, so about 4,300 a day at 5 minutes; 100,000 allows about 23.
- The 10-profile cap is per person; several people on one installation share these budgets.

## Measurements (calendar link, 2026-12-29)

Test installation: one profile every 5 minutes from an Outlook calendar link (8 events, 2 of them
series) to Google. CPU per sync run (ms), from `wrangler tail`:

| Reader                                 | Runs | P50 | P90 | Max |
| -------------------------------------- | ---- | --- | --- | --- |
| Time zones from the runtime (`Intl`)   | 7    | 32  | 38  | 38  |
| Time zones from the feed (`VTIMEZONE`) | 12   | 17  | 28  | 33  |

The first use of `Intl.DateTimeFormat` in a new isolate loads its time zone data: about 6.5 ms of
the 7.9 ms a laptop needs to read this feed. Feeds define their own zones, so the reader uses those
and asks `Intl` only when a definition is missing or unusual. Part of the difference can come from
warmer isolates: in the first round most runs were 10 minutes apart (see the scheduler fix in the
changelog). Large feeds have not been measured on Cloudflare.

## Open risks

- **10 ms CPU**: sync runs measure about 21 ms (P50). Not enforced today; if Cloudflare starts
  enforcing it, runs fail. Mitigation to explore before 1.0: smaller slices, less JSON parsing.
- **Calendar links (ICS)**: a run downloads and reads the whole feed in every slice. A small feed
  measures 17 ms (P50). Large ones were only measured on a laptop, before the time zone change: 300
  events took about 8 ms and 5,000 about 44 ms.
- **Free plan queue ops** grow linearly with profiles × frequency: about 11 profiles at 5
  minutes per installation. Each person is capped at 10 profiles; with several people, use
  longer intervals.
