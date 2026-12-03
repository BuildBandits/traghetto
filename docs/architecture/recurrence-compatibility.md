# Recurrence compatibility between providers

Which recurring series CalendarBridge copies as real series between Microsoft 365 (Graph
`patternedRecurrence`) and Google Calendar (RFC 5545 `RRULE` lines), and what happens to the
rest. Design: ADR 0010; two-way behavior: `two-way-series.md`. Conversion code:
`packages/core/src/recurrence.ts`.

A series is converted only when both providers express exactly the same rule. Otherwise it is
**unsupported**: the profile copies it as individual occurrences inside the window and shows a
warning naming the series and the reason. A rule is never approximated.

## Supported patterns

| Pattern                                                       | Microsoft 365 (Graph)                           | Google (RRULE)                           |
| ------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------- |
| Every N days                                                  | `daily`, `interval`                             | `FREQ=DAILY;INTERVAL=N`                  |
| Every N weeks on some weekdays                                | `weekly`, `daysOfWeek`, `firstDayOfWeek`        | `FREQ=WEEKLY;BYDAY=MO,WE;WKST=…`         |
| Every N months on day D                                       | `absoluteMonthly`, `dayOfMonth`                 | `FREQ=MONTHLY;BYMONTHDAY=D`              |
| Every N months on the first…fourth / last weekday X           | `relativeMonthly`, `index`, one weekday         | `FREQ=MONTHLY;BYDAY=2TU` (`1`…`4`, `-1`) |
| Every N years on a date                                       | `absoluteYearly`, `month`, `dayOfMonth`         | `FREQ=YEARLY;BYMONTH=M;BYMONTHDAY=D`     |
| Every N years on the first…fourth / last weekday X of a month | `relativeYearly`, `index`, `month`, one weekday | `FREQ=YEARLY;BYMONTH=M;BYDAY=-1FR`       |

Ends: no end, after N occurrences (`numbered` / `COUNT`), or on a date (`endDate` / `UNTIL`).
Cancelled occurrences: Graph cancelled instances, Google `EXDATE` lines and cancelled instances.

Details:

- `WKST` is written only for weekly rules with an interval above 1, the only case where the week
  start changes the result. A Google weekly rule without `BYDAY` repeats on the start's weekday.
- `UNTIL` is inclusive. All-day series use a date; timed series end at 23:59:59 UTC of that date.
  For a timed series in a zone far from UTC, an occurrence near midnight on the last day can be
  gained or lost (known shortcut, computed in UTC).
- Time zones: a copy repeats in the series' own zone (Graph receives the mapped Windows zone
  name), so daylight saving shifts stay the same on both sides.

## Unsupported patterns

| Source rule                                                                                                      | Reason shown                     |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Google: hourly, minutely or secondly frequency                                                                   | `FREQ=…`                         |
| Google: `BYSETPOS`, `BYHOUR`, `BYMINUTE`, `BYYEARDAY`, `BYWEEKNO`, other parts                                   | `RRULE parts …`                  |
| Google: several `RRULE` lines, or `RDATE` (extra dates)                                                          | as named                         |
| Google: `COUNT` and `UNTIL` together                                                                             | as named                         |
| Weekday ordinals other than 1…4 and -1 (for example `5MO`, `-2FR`)                                               | `weekday ordinal …`              |
| Negative `BYMONTHDAY` (for example `-1`, last day of the month)                                                  | `negative or invalid BYMONTHDAY` |
| Monthly or yearly rule on several days, weekdays or months                                                       | as named                         |
| Weekly rule with ordinals; daily rule with day or month filters                                                  | as named                         |
| Graph: relative monthly or yearly rule with several weekdays (Graph takes the first match, RRULE would take all) | as named                         |

The Outlook and Google user interfaces create supported rules for their usual choices ("every
weekday", "every 2 weeks on Monday and Thursday", "monthly on the second Tuesday", "yearly on
3 March", "last Friday of the month"). Unsupported rules mostly come from imported calendars or
other clients.

## Verified on real calendars

- One-way (0.4.0): weekly and "second Tuesday" series created as series; a series moved to
  another weekday; one occurrence cancelled; a series deleted.
- Two-way (0.6.0, 2026-12-01): weekly and daily series both ways; an occurrence moved and one
  cancelled on either side; the number of occurrences changed; the end date changed on one and
  on both sides (origin wins); a whole series moved; a whole series deleted on either side; daily
  all-day series.

Monthly-by-day and yearly rules are covered by unit tests only.

## Provider behavior worth knowing

- Moving a whole series in the Outlook client drops all its exceptions (moved occurrences go
  back to the series time, cancelled ones come back) and can rewrite the rule: a "weekly, every
  day, 7 occurrences" rule became "daily, no end". This happens before the sync, which copies
  the result.
- Rule changes written through the APIs keep existing exceptions on both providers.
- Change detection looks at the occurrences inside the profile window. A change that affects only
  occurrences beyond it (for example an end date moved further into the future) is copied when an
  occurrence inside the window changes.
- A cancelled occurrence cannot be restored through Graph; at occurrence level a cancellation
  always wins (logged on the Conflicts page).
- A moved all-day occurrence of an Outlook series in a zone at UTC+13/+14 may be keyed one day
  off.
