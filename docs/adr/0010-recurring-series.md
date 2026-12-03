# ADR 0010: Recurring series instead of occurrences

- Status: Accepted
- Date: 2026-11-25

## Context

0.3.0 copies each occurrence separately (ADR 0008). The spec wants real series where the
destination can represent them safely, and a visible warning otherwise. The providers model
recurrence differently:

| Concept              | Microsoft Graph                                                    | Google Calendar                                        |
| -------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| Rule                 | `patternedRecurrence` (pattern + range)                            | RFC 5545 `RRULE` lines                                 |
| Pattern types        | daily, weekly, absolute/relative monthly, absolute/relative yearly | FREQ with BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS…        |
| End                  | `endDate`, `numberOfOccurrences`, or no end                        | `UNTIL`, `COUNT`, or no end                            |
| Modified occurrence  | `exception` instance with `seriesMasterId`                         | instance with `recurringEventId` + `originalStartTime` |
| Cancelled occurrence | `cancelledOccurrences` / missing instance                          | instance with `status: cancelled` (or `EXDATE`)        |

## Decision

- Series are mapped master-to-master. Exceptions and cancellations are mapped per occurrence,
  keyed by the series mapping and the occurrence's **original start**, not by provider instance ids.
- Supported rules (both directions): DAILY, WEEKLY with weekdays, MONTHLY by month day or by
  ordinal weekday (first..fourth, last), YEARLY by date or by ordinal weekday of a month;
  INTERVAL; end by date, by count, or none. `firstDayOfWeek`/`WKST` carried over.
- Anything else (BYSETPOS other than a single ordinal, multiple RRULE lines, RDATE, hourly or
  minutely rules, BYHOUR…) is **unsupported**: that series is copied in occurrences mode, and the
  profile shows a warning naming the series. Never silently flattened.
- The series window: the master is copied whole; exceptions are synchronized only inside the
  profile window.
- Time zones: series keep their original zone where the destination accepts it (Graph: mapped to
  the Windows name, ADR 0008 addendum), because DST shifts depend on the series' zone.
- A profile option `recurrence: "series" | "occurrences"`; new profiles default to `series`.
  Existing profiles keep `occurrences` until the user switches. Switching rebuilds copies after a
  preview (old occurrence copies deleted, series created).

## Implementation notes (0.4.0)

- Series mode applies to one-way and two-way profiles. Two-way series follow `docs/architecture/two-way-series.md` (approved
  2026-11-30; rule changes flow both ways, origin wins same-field conflicts).
- A fingerprint of each series' instances in the window decides whether the master is read;
  unchanged series cost no calls. A rule change that alters no instance inside the window is
  picked up only when an instance in the window changes.
- Occurrences are reconciled by original start: differing ones are patched, ones missing at the
  source are cancelled in the copy.
- A series whose rule cannot be converted is stored as `series_unsupported` and copied as
  occurrences; the reason is logged.
- Switching a profile to series mode removes its occurrence copies of convertible series, which
  can trip the bulk-delete guard and ask for confirmation.

## Consequences

- Fewer destination events and correct "series" editing in the destination.
- The conversion table needs extensive fixtures (spec section 15), including DST transitions and
  all-day series.
- Unsupported patterns stay visible to the user instead of being corrupted.
- The full list of supported and unsupported patterns: `docs/architecture/recurrence-compatibility.md`.
