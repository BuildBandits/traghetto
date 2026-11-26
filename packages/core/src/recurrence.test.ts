import { describe, expect, it } from "vitest";
import {
  fromGraphRecurrence,
  fromRRule,
  type GraphRecurrence,
  isUnsupported,
  type RuleWithWeekStart,
  toGraphRecurrence,
  toRRule,
} from "./recurrence";

const range = (r: Partial<GraphRecurrence["range"]> = {}): GraphRecurrence["range"] => ({
  type: "noEnd",
  startDate: "2026-12-01",
  ...r,
});

describe("Graph -> canonical", () => {
  it.each<[string, GraphRecurrence, RuleWithWeekStart]>([
    [
      "daily every 2 days",
      { pattern: { type: "daily", interval: 2 }, range: range() },
      { frequency: "daily", interval: 2 },
    ],
    [
      "weekly Mon/Wed, week starts Monday, until a date",
      {
        pattern: {
          type: "weekly",
          interval: 1,
          daysOfWeek: ["monday", "wednesday"],
          firstDayOfWeek: "monday",
        },
        range: range({ type: "endDate", endDate: "2027-03-31" }),
      },
      {
        frequency: "weekly",
        interval: 1,
        byWeekday: [{ day: "MO" }, { day: "WE" }],
        weekStart: "MO",
        until: "2027-03-31",
      },
    ],
    [
      "monthly on the 15th, 10 times",
      {
        pattern: { type: "absoluteMonthly", interval: 1, dayOfMonth: 15 },
        range: range({ type: "numbered", numberOfOccurrences: 10 }),
      },
      { frequency: "monthly", interval: 1, byMonthDay: [15], count: 10 },
    ],
    [
      "monthly on the last Friday",
      {
        pattern: { type: "relativeMonthly", interval: 1, daysOfWeek: ["friday"], index: "last" },
        range: range(),
      },
      { frequency: "monthly", interval: 1, byWeekday: [{ day: "FR", ordinal: -1 }] },
    ],
    [
      "yearly on 24 December",
      {
        pattern: { type: "absoluteYearly", interval: 1, month: 12, dayOfMonth: 24 },
        range: range(),
      },
      { frequency: "yearly", interval: 1, byMonth: [12], byMonthDay: [24] },
    ],
    [
      "yearly on the second Sunday of May",
      {
        pattern: {
          type: "relativeYearly",
          interval: 1,
          month: 5,
          daysOfWeek: ["sunday"],
          index: "second",
        },
        range: range(),
      },
      { frequency: "yearly", interval: 1, byMonth: [5], byWeekday: [{ day: "SU", ordinal: 2 }] },
    ],
  ])("%s", (_name, graph, rule) => {
    expect(fromGraphRecurrence(graph)).toEqual(rule);
  });

  it("refuses patterns RRULE would read differently", () => {
    const r = fromGraphRecurrence({
      pattern: {
        type: "relativeMonthly",
        interval: 1,
        daysOfWeek: ["monday", "tuesday"],
        index: "first",
      },
      range: range(),
    });
    expect(isUnsupported(r)).toBe(true);
  });
});

describe("canonical -> Graph", () => {
  it("fills weekday and day of month from the start date when the rule omits them", () => {
    // 2026-12-01 is a Tuesday.
    expect(toGraphRecurrence({ frequency: "weekly", interval: 1 }, "2026-12-01")).toMatchObject({
      pattern: { type: "weekly", daysOfWeek: ["tuesday"], firstDayOfWeek: "monday" },
    });
    expect(toGraphRecurrence({ frequency: "monthly", interval: 1 }, "2026-12-01")).toMatchObject({
      pattern: { type: "absoluteMonthly", dayOfMonth: 1 },
    });
    expect(toGraphRecurrence({ frequency: "yearly", interval: 1 }, "2026-12-01")).toMatchObject({
      pattern: { type: "absoluteYearly", month: 12, dayOfMonth: 1 },
    });
  });

  it("maps ranges and the series time zone", () => {
    expect(
      toGraphRecurrence(
        { frequency: "daily", interval: 1, until: "2027-01-31" },
        "2026-12-01",
        "W. Europe Standard Time",
      ),
    ).toEqual({
      pattern: { type: "daily", interval: 1 },
      range: {
        type: "endDate",
        startDate: "2026-12-01",
        endDate: "2027-01-31",
        recurrenceTimeZone: "W. Europe Standard Time",
      },
    });
    expect(
      toGraphRecurrence({ frequency: "daily", interval: 1, count: 5 }, "2026-12-01"),
    ).toMatchObject({
      range: { type: "numbered", numberOfOccurrences: 5 },
    });
  });

  it.each<[string, RuleWithWeekStart]>([
    ["several month days", { frequency: "monthly", interval: 1, byMonthDay: [1, 15] }],
    [
      "several ordinal weekdays",
      {
        frequency: "monthly",
        interval: 1,
        byWeekday: [
          { day: "MO", ordinal: 1 },
          { day: "FR", ordinal: 1 },
        ],
      },
    ],
    [
      "fifth weekday",
      { frequency: "monthly", interval: 1, byWeekday: [{ day: "MO", ordinal: 5 }] },
    ],
    ["several months", { frequency: "yearly", interval: 1, byMonth: [1, 7] }],
    ["daily with weekday filter", { frequency: "daily", interval: 1, byWeekday: [{ day: "MO" }] }],
  ])("refuses %s", (_name, rule) => {
    expect(isUnsupported(toGraphRecurrence(rule, "2026-12-01"))).toBe(true);
  });
});

describe("RRULE <-> canonical", () => {
  it.each<[string, string, RuleWithWeekStart]>([
    [
      "weekly",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
      {
        frequency: "weekly",
        interval: 1,
        byWeekday: [{ day: "MO" }, { day: "WE" }, { day: "FR" }],
      },
    ],
    [
      "every 2 weeks with WKST",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU",
      { frequency: "weekly", interval: 2, byWeekday: [{ day: "TU" }], weekStart: "SU" },
    ],
    [
      "last Friday monthly",
      "RRULE:FREQ=MONTHLY;BYDAY=-1FR",
      { frequency: "monthly", interval: 1, byWeekday: [{ day: "FR", ordinal: -1 }] },
    ],
    [
      "yearly with count",
      "RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24;COUNT=3",
      { frequency: "yearly", interval: 1, byMonth: [12], byMonthDay: [24], count: 3 },
    ],
    [
      "daily until (UTC date-time)",
      "RRULE:FREQ=DAILY;UNTIL=20270131T225959Z",
      { frequency: "daily", interval: 1, until: "2027-01-31" },
    ],
  ])("parses %s", (_name, line, rule) => {
    expect(fromRRule([line])).toEqual({ rule, exdates: [] });
  });

  it("keeps EXDATE values and refuses RDATE, several RRULEs and unknown parts", () => {
    expect(fromRRule(["RRULE:FREQ=DAILY", "EXDATE;VALUE=DATE:20261203,20261204"])).toEqual({
      rule: { frequency: "daily", interval: 1 },
      exdates: ["20261203", "20261204"],
    });
    expect(isUnsupported(fromRRule(["RRULE:FREQ=DAILY", "RDATE;VALUE=DATE:20261205"]))).toBe(true);
    expect(isUnsupported(fromRRule(["RRULE:FREQ=DAILY", "RRULE:FREQ=WEEKLY"]))).toBe(true);
    expect(isUnsupported(fromRRule(["RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2"]))).toBe(true);
    expect(isUnsupported(fromRRule(["RRULE:FREQ=HOURLY"]))).toBe(true);
    expect(isUnsupported(fromRRule(["RRULE:FREQ=MONTHLY;BYDAY=-2MO"]))).toBe(true);
    expect(isUnsupported(fromRRule(["RRULE:FREQ=MONTHLY;BYMONTHDAY=-1"]))).toBe(true);
  });

  it("writes all-day and timed UNTIL differently", () => {
    const rule: RuleWithWeekStart = { frequency: "daily", interval: 1, until: "2027-01-31" };
    expect(toRRule(rule, true)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270131"]);
    expect(toRRule(rule, false)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270131T235959Z"]);
  });

  it("round-trips Graph -> RRULE -> Graph for every supported pattern", () => {
    const patterns: GraphRecurrence[] = [
      {
        pattern: { type: "daily", interval: 3 },
        range: range({ type: "numbered", numberOfOccurrences: 4 }),
      },
      {
        pattern: {
          type: "weekly",
          interval: 2,
          daysOfWeek: ["tuesday", "thursday"],
          firstDayOfWeek: "sunday",
        },
        range: range(),
      },
      {
        pattern: { type: "absoluteMonthly", interval: 1, dayOfMonth: 31 },
        range: range({ type: "endDate", endDate: "2027-12-31" }),
      },
      {
        pattern: { type: "relativeMonthly", interval: 2, daysOfWeek: ["monday"], index: "third" },
        range: range(),
      },
      {
        pattern: { type: "absoluteYearly", interval: 1, month: 2, dayOfMonth: 29 },
        range: range(),
      },
      {
        pattern: {
          type: "relativeYearly",
          interval: 1,
          month: 11,
          daysOfWeek: ["thursday"],
          index: "fourth",
        },
        range: range(),
      },
    ];
    for (const graph of patterns) {
      const rule = fromGraphRecurrence(graph) as RuleWithWeekStart;
      const parsed = fromRRule(toRRule(rule, false));
      expect(isUnsupported(parsed)).toBe(false);
      const back = toGraphRecurrence((parsed as { rule: RuleWithWeekStart }).rule, "2026-12-01");
      expect(back).toMatchObject({
        pattern: { type: graph.pattern.type, interval: graph.pattern.interval },
      });
      expect((back as GraphRecurrence).pattern).toMatchObject(
        Object.fromEntries(
          Object.entries(graph.pattern).filter(
            ([k]) => k !== "firstDayOfWeek" || graph.pattern.type === "weekly",
          ),
        ),
      );
    }
  });
});
