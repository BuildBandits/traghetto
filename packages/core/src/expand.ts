import type { RuleWithWeekStart } from "./recurrence";

/**
 * Lists the occurrences of a recurrence rule in local time (RFC 5545), for sources that do not
 * expand series themselves. Pure calendar arithmetic on day numbers: no time zones involved.
 */

const DAY_MS = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

const toDay = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS;
const fromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** Months may overflow the year (12 = January of the next one). */
const dayOf = (year: number, month: number, date: number) => Date.UTC(year, month, date) / DAY_MS;
/** 1 January 1970 (day 0) was a Thursday. */
const weekdayOf = (day: number) => (((day + 4) % 7) + 7) % 7;

/**
 * Local starts in [from, to), in order. `start`, `from` and `to` share one form: "YYYY-MM-DD" or
 * "YYYY-MM-DDTHH:MM:SS". `untilLocal` (same form, inclusive) replaces the date-only `rule.until`,
 * which cannot tell whether an occurrence on the last day is still included.
 */
export function expandRule(
  rule: RuleWithWeekStart,
  start: string,
  range: { from: string; to: string },
  untilLocal?: string,
): string[] {
  // Feeds are untrusted input: a zero or missing interval would never advance.
  const interval = Math.max(1, Math.trunc(rule.interval) || 1);
  const first = toDay(start);
  const time = start.slice(10);
  const startDate = new Date(first * DAY_MS);
  const year0 = startDate.getUTCFullYear();
  const month0 = startDate.getUTCMonth();

  const weekdays = rule.byWeekday?.map((d) => ({
    index: WEEKDAYS.indexOf(d.day),
    ordinal: d.ordinal,
  }));
  const monthDays = rule.byMonthDay;
  const months = rule.byMonth && [...new Set(rule.byMonth)].filter((m) => m >= 1 && m <= 12);

  /** Days in [begin, end) that match BYDAY and BYMONTHDAY; ordinals count within the span. */
  const matching = (begin: number, end: number): number[] => {
    const days: number[] = [];
    for (let day = begin; day < end; day++) {
      if (monthDays && !monthDays.includes(new Date(day * DAY_MS).getUTCDate())) continue;
      if (
        weekdays &&
        !weekdays.some(
          ({ index, ordinal }) =>
            weekdayOf(day) === index &&
            (ordinal === undefined ||
              (ordinal > 0
                ? Math.floor((day - begin) / 7) === ordinal - 1
                : Math.floor((end - 1 - day) / 7) === -ordinal - 1)),
        )
      ) {
        continue;
      }
      days.push(day);
    }
    return days;
  };
  const inMonth = (year: number, month: number): number[] => {
    const begin = dayOf(year, month, 1);
    const end = dayOf(year, month + 1, 1);
    if (weekdays || monthDays) return matching(begin, end);
    const day = begin + startDate.getUTCDate() - 1;
    return day < end ? [day] : [];
  };
  const inListedMonth = (day: number) =>
    !months || months.includes(new Date(day * DAY_MS).getUTCMonth() + 1);

  const weekStart = WEEKDAYS.indexOf(rule.weekStart ?? "MO");
  const firstWeek = first - ((weekdayOf(first) - weekStart + 7) % 7);

  /** First day and candidate days of the n-th period of the rule. */
  const period = (n: number): { begin: number; days: () => number[] } => {
    const step = n * interval;
    switch (rule.frequency) {
      case "daily":
        return {
          begin: first + step,
          days: () => matching(first + step, first + step + 1).filter(inListedMonth),
        };
      case "weekly": {
        const begin = firstWeek + step * 7;
        return {
          begin,
          days: () =>
            (weekdays ? matching(begin, begin + 7) : [first + step * 7]).filter(inListedMonth),
        };
      }
      case "monthly":
        return {
          begin: dayOf(year0, month0 + step, 1),
          days: () => inMonth(year0, month0 + step).filter(inListedMonth),
        };
      case "yearly": {
        const year = year0 + step;
        return {
          begin: dayOf(year, 0, 1),
          days: () => {
            if (months) {
              return months.sort((a, b) => a - b).flatMap((m) => inMonth(year, m - 1));
            }
            return weekdays || monthDays
              ? matching(dayOf(year, 0, 1), dayOf(year + 1, 0, 1))
              : inMonth(year, month0);
          },
        };
      }
    }
  };

  const until = untilLocal ?? (rule.until && `${rule.until}${time && "T23:59:59"}`);
  const lastDay = toDay(range.to);
  // Without a count nothing before the range matters: start one period early and skip the rest.
  const longest = { daily: 1, weekly: 7, monthly: 31, yearly: 366 }[rule.frequency] * interval;
  let n = rule.count ? 0 : Math.max(0, Math.floor((toDay(range.from) - first) / longest) - 1);

  const found: string[] = [];
  let counted = 0;
  for (; ; n++) {
    const { begin, days } = period(n);
    if (begin > lastDay) return found;
    for (const day of days()) {
      if (day < first) continue;
      const local = `${fromDay(day)}${time}`;
      if (local >= range.to || (until && local > until)) return found;
      if (rule.count && ++counted > rule.count) return found;
      if (local >= range.from) found.push(local);
    }
  }
}
