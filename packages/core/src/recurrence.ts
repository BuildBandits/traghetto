import type { RecurrenceRule } from "./model";

/**
 * Recurrence conversion between Microsoft Graph `patternedRecurrence` and RFC 5545 RRULE lines
 * (Google), through the canonical RecurrenceRule (ADR 0010). Pure.
 *
 * Only patterns both providers express identically are converted. Everything else returns
 * `{ unsupported: reason }`, and the caller copies that series as individual occurrences.
 */

type Day = NonNullable<RecurrenceRule["byWeekday"]>[number]["day"];
export type Converted<T> = T | { unsupported: string };

const isUnsupported = <T>(r: Converted<T>): r is { unsupported: string } =>
  typeof r === "object" && r !== null && "unsupported" in r;
export { isUnsupported };

const GRAPH_DAYS: Record<string, Day> = {
  monday: "MO",
  tuesday: "TU",
  wednesday: "WE",
  thursday: "TH",
  friday: "FR",
  saturday: "SA",
  sunday: "SU",
};
const DAY_TO_GRAPH = Object.fromEntries(
  Object.entries(GRAPH_DAYS).map(([k, v]) => [v, k]),
) as Record<Day, string>;
const GRAPH_INDEX: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
const INDEX_TO_GRAPH: Record<number, string> = {
  1: "first",
  2: "second",
  3: "third",
  4: "fourth",
  [-1]: "last",
};

/** Canonical rule plus the week start, which only matters for weekly rules with interval > 1. */
export interface RuleWithWeekStart extends RecurrenceRule {
  weekStart?: Day;
}

export interface GraphRecurrence {
  pattern: {
    type:
      | "daily"
      | "weekly"
      | "absoluteMonthly"
      | "relativeMonthly"
      | "absoluteYearly"
      | "relativeYearly";
    interval: number;
    month?: number;
    dayOfMonth?: number;
    daysOfWeek?: string[];
    firstDayOfWeek?: string;
    index?: string;
  };
  range: {
    type: "endDate" | "noEnd" | "numbered";
    startDate: string;
    endDate?: string;
    numberOfOccurrences?: number;
    recurrenceTimeZone?: string;
  };
}

export function fromGraphRecurrence(r: GraphRecurrence): Converted<RuleWithWeekStart> {
  const p = r.pattern;
  const interval = p.interval > 0 ? p.interval : 1;
  const days = (p.daysOfWeek ?? []).map((d) => GRAPH_DAYS[d.toLowerCase()]);
  if (days.some((d) => !d)) return { unsupported: "unknown weekday" };
  const range: Partial<RecurrenceRule> =
    r.range.type === "endDate" && r.range.endDate
      ? { until: r.range.endDate.slice(0, 10) }
      : r.range.type === "numbered" && r.range.numberOfOccurrences
        ? { count: r.range.numberOfOccurrences }
        : {};
  const weekStart = p.firstDayOfWeek ? GRAPH_DAYS[p.firstDayOfWeek.toLowerCase()] : undefined;
  const ordinal = GRAPH_INDEX[p.index ?? "first"];

  switch (p.type) {
    case "daily":
      return { frequency: "daily", interval, ...range };
    case "weekly":
      if (days.length === 0) return { unsupported: "weekly rule without weekdays" };
      return {
        frequency: "weekly",
        interval,
        byWeekday: days.map((day) => ({ day: day! })),
        ...(weekStart && { weekStart }),
        ...range,
      };
    case "absoluteMonthly":
      if (!p.dayOfMonth) return { unsupported: "monthly rule without day of month" };
      return { frequency: "monthly", interval, byMonthDay: [p.dayOfMonth], ...range };
    case "relativeMonthly":
      // Graph picks the first matching day when several are given; RRULE would match all of them.
      if (days.length !== 1 || ordinal === undefined) {
        return { unsupported: "relative monthly rule with several weekdays" };
      }
      return { frequency: "monthly", interval, byWeekday: [{ day: days[0]!, ordinal }], ...range };
    case "absoluteYearly":
      if (!p.dayOfMonth || !p.month) return { unsupported: "yearly rule without date" };
      return {
        frequency: "yearly",
        interval,
        byMonth: [p.month],
        byMonthDay: [p.dayOfMonth],
        ...range,
      };
    case "relativeYearly":
      if (days.length !== 1 || !p.month || ordinal === undefined) {
        return { unsupported: "relative yearly rule with several weekdays" };
      }
      return {
        frequency: "yearly",
        interval,
        byMonth: [p.month],
        byWeekday: [{ day: days[0]!, ordinal }],
        ...range,
      };
    default:
      return { unsupported: `pattern type ${String(p.type)}` };
  }
}

/** startDate: the series' first occurrence date (YYYY-MM-DD), required by Graph. */
export function toGraphRecurrence(
  rule: RuleWithWeekStart,
  startDate: string,
  windowsTimeZone?: string,
): Converted<GraphRecurrence> {
  const interval = rule.interval > 0 ? rule.interval : 1;
  const day = rule.byWeekday ?? [];
  const graphDays = day.map((d) => DAY_TO_GRAPH[d.day]);
  const ordinals = new Set(day.map((d) => d.ordinal));
  const range: GraphRecurrence["range"] = {
    type: rule.until ? "endDate" : rule.count ? "numbered" : "noEnd",
    startDate,
    ...(rule.until && { endDate: rule.until }),
    ...(rule.count && { numberOfOccurrences: rule.count }),
    ...(windowsTimeZone && { recurrenceTimeZone: windowsTimeZone }),
  };
  const start = new Date(`${startDate}T00:00:00Z`);
  const startDay = (["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const)[start.getUTCDay()]!;

  switch (rule.frequency) {
    case "daily":
      if (day.length || rule.byMonthDay?.length || rule.byMonth?.length) {
        return { unsupported: "daily rule with filters" };
      }
      return { pattern: { type: "daily", interval }, range };
    case "weekly": {
      if ([...ordinals].some((o) => o !== undefined))
        return { unsupported: "weekly rule with ordinals" };
      const days = graphDays.length ? graphDays : [DAY_TO_GRAPH[startDay]];
      return {
        pattern: {
          type: "weekly",
          interval,
          daysOfWeek: days,
          firstDayOfWeek: DAY_TO_GRAPH[rule.weekStart ?? "MO"],
        },
        range,
      };
    }
    case "monthly": {
      if (day.length === 1 && day[0]!.ordinal !== undefined && !rule.byMonthDay?.length) {
        const index = INDEX_TO_GRAPH[day[0]!.ordinal];
        if (!index) return { unsupported: `weekday ordinal ${day[0]!.ordinal}` };
        return {
          pattern: { type: "relativeMonthly", interval, daysOfWeek: graphDays, index },
          range,
        };
      }
      if (day.length) return { unsupported: "monthly rule with several weekdays" };
      const dom = rule.byMonthDay ?? [start.getUTCDate()];
      if (dom.length !== 1 || dom[0]! < 1) return { unsupported: "monthly rule with several days" };
      return { pattern: { type: "absoluteMonthly", interval, dayOfMonth: dom[0]! }, range };
    }
    case "yearly": {
      const month = rule.byMonth ?? [start.getUTCMonth() + 1];
      if (month.length !== 1) return { unsupported: "yearly rule with several months" };
      if (day.length === 1 && day[0]!.ordinal !== undefined && !rule.byMonthDay?.length) {
        const index = INDEX_TO_GRAPH[day[0]!.ordinal];
        if (!index) return { unsupported: `weekday ordinal ${day[0]!.ordinal}` };
        return {
          pattern: {
            type: "relativeYearly",
            interval,
            month: month[0]!,
            daysOfWeek: graphDays,
            index,
          },
          range,
        };
      }
      if (day.length) return { unsupported: "yearly rule with several weekdays" };
      const dom = rule.byMonthDay ?? [start.getUTCDate()];
      if (dom.length !== 1 || dom[0]! < 1) return { unsupported: "yearly rule with several days" };
      return {
        pattern: { type: "absoluteYearly", interval, month: month[0]!, dayOfMonth: dom[0]! },
        range,
      };
    }
  }
}

const FREQ: Record<string, RecurrenceRule["frequency"]> = {
  DAILY: "daily",
  WEEKLY: "weekly",
  MONTHLY: "monthly",
  YEARLY: "yearly",
};
const KNOWN_PARTS = new Set([
  "FREQ",
  "INTERVAL",
  "COUNT",
  "UNTIL",
  "BYDAY",
  "BYMONTHDAY",
  "BYMONTH",
  "WKST",
]);

/**
 * Parses Google `recurrence` lines. EXDATE lines are returned as excluded dates/instants;
 * RDATE, several RRULEs or unknown parts are unsupported.
 */
export function fromRRule(
  lines: string[],
): Converted<{ rule: RuleWithWeekStart; exdates: string[] }> {
  const rrules = lines.filter((l) => l.startsWith("RRULE:"));
  if (rrules.length !== 1) return { unsupported: "zero or several RRULE lines" };
  if (lines.some((l) => l.startsWith("RDATE"))) return { unsupported: "RDATE" };
  const exdates = lines
    .filter((l) => l.startsWith("EXDATE"))
    .flatMap((l) => l.slice(l.indexOf(":") + 1).split(","));

  const parts = Object.fromEntries(
    rrules[0]!
      .slice("RRULE:".length)
      .split(";")
      .map((kv) => kv.split("=") as [string, string]),
  );
  const unknown = Object.keys(parts).filter((k) => !KNOWN_PARTS.has(k));
  if (unknown.length) return { unsupported: `RRULE parts ${unknown.join(",")}` };
  const frequency = FREQ[parts.FREQ ?? ""];
  if (!frequency) return { unsupported: `FREQ=${parts.FREQ}` };
  if (parts.COUNT && parts.UNTIL) return { unsupported: "COUNT and UNTIL together" };

  const byWeekday: NonNullable<RecurrenceRule["byWeekday"]> = [];
  for (const token of parts.BYDAY ? parts.BYDAY.split(",") : []) {
    const m = /^([+-]?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(token);
    if (!m) return { unsupported: `BYDAY=${token}` };
    const ordinal = m[1] ? Number(m[1]) : undefined;
    if (ordinal !== undefined && !(ordinal >= 1 && ordinal <= 4) && ordinal !== -1) {
      return { unsupported: `weekday ordinal ${ordinal}` };
    }
    byWeekday.push({ day: m[2] as Day, ...(ordinal !== undefined && { ordinal }) });
  }
  const nums = (v?: string) => (v ? v.split(",").map(Number) : undefined);
  const byMonthDay = nums(parts.BYMONTHDAY);
  const byMonth = nums(parts.BYMONTH);
  if (byMonthDay?.some((d) => !(d >= 1 && d <= 31)))
    return { unsupported: "negative or invalid BYMONTHDAY" };
  // UNTIL is inclusive; keep its date. A UTC date-time keeps its UTC date.
  const until = parts.UNTIL
    ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}`
    : undefined;

  return {
    rule: {
      frequency,
      interval: parts.INTERVAL ? Number(parts.INTERVAL) : 1,
      ...(byWeekday.length && { byWeekday }),
      ...(byMonthDay && { byMonthDay }),
      ...(byMonth && { byMonth }),
      ...(until && { until }),
      ...(parts.COUNT && { count: Number(parts.COUNT) }),
      ...(parts.WKST && { weekStart: parts.WKST as Day }),
    },
    exdates,
  };
}

/**
 * Builds Google `recurrence` lines. All-day series use a date UNTIL; timed series end at the last
 * second of the UNTIL date in UTC.
 * shortcut: a timed series in a zone far from UTC may gain or lose its last occurrence near
 * midnight; compute UNTIL in the series zone if users report it.
 */
export function toRRule(rule: RuleWithWeekStart, allDay: boolean): string[] {
  const parts = [`FREQ=${rule.frequency.toUpperCase()}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byWeekday?.length) {
    parts.push(`BYDAY=${rule.byWeekday.map((d) => `${d.ordinal ?? ""}${d.day}`).join(",")}`);
  }
  if (rule.byMonthDay?.length) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if (rule.byMonth?.length) parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  if (rule.until) {
    const d = rule.until.replace(/-/g, "");
    parts.push(`UNTIL=${allDay ? d : `${d}T235959Z`}`);
  } else if (rule.count) {
    parts.push(`COUNT=${rule.count}`);
  }
  if (rule.weekStart && rule.frequency === "weekly" && rule.interval > 1) {
    parts.push(`WKST=${rule.weekStart}`);
  }
  return [`RRULE:${parts.join(";")}`];
}
