import { describe, expect, it } from "vitest";
import { expandRule } from "./expand";
import { fromRRule, isUnsupported, type RuleWithWeekStart } from "./recurrence";

const YEAR = { from: "2026-12-01T00:00:00", to: "2027-12-01T00:00:00" };
const DAYS = { from: "2026-01-01", to: "2030-01-01" };

describe("expandRule", () => {
  it("repeats daily with an interval and a count", () => {
    expect(
      expandRule({ frequency: "daily", interval: 2, count: 3 }, "2026-12-01T09:00:00", YEAR),
    ).toEqual(["2026-12-01T09:00:00", "2026-12-03T09:00:00", "2026-12-05T09:00:00"]);
  });

  it("uses the week start to choose the weeks of a biweekly rule", () => {
    // Sunday 6 December: the last day of a Monday week, the first day of a Sunday week.
    const rule = (weekStart: "MO" | "SU"): RuleWithWeekStart => ({
      frequency: "weekly",
      interval: 2,
      count: 4,
      byWeekday: [{ day: "SU" }, { day: "WE" }],
      weekStart,
    });
    expect(expandRule(rule("MO"), "2026-12-06", DAYS)).toEqual([
      "2026-12-06",
      "2026-12-16",
      "2026-12-20",
      "2026-12-30",
    ]);
    expect(expandRule(rule("SU"), "2026-12-06", DAYS)).toEqual([
      "2026-12-06",
      "2026-12-09",
      "2026-12-20",
      "2026-12-23",
    ]);
  });

  it("repeats weekly on the start's weekday without BYDAY", () => {
    expect(expandRule({ frequency: "weekly", interval: 1, count: 2 }, "2026-12-01", DAYS)).toEqual([
      "2026-12-01",
      "2026-12-08",
    ]);
  });

  it("limits a daily rule to weekdays", () => {
    expect(
      expandRule(
        {
          frequency: "daily",
          interval: 1,
          count: 3,
          byWeekday: [{ day: "MO" }, { day: "FR" }],
        },
        "2026-12-04",
        DAYS,
      ),
    ).toEqual(["2026-12-04", "2026-12-07", "2026-12-11"]);
  });

  it("skips months without the day", () => {
    expect(expandRule({ frequency: "monthly", interval: 1, count: 4 }, "2026-12-31", DAYS)).toEqual(
      ["2026-12-31", "2027-01-31", "2027-03-31", "2027-05-31"],
    );
  });

  it("finds the last and the second weekday of a month", () => {
    const monthly = (ordinal: number): RuleWithWeekStart => ({
      frequency: "monthly",
      interval: 1,
      count: 2,
      byWeekday: [{ day: "FR", ordinal }],
    });
    expect(expandRule(monthly(-1), "2026-12-25", DAYS)).toEqual(["2026-12-25", "2027-01-29"]);
    expect(expandRule(monthly(2), "2026-12-11", DAYS)).toEqual(["2026-12-11", "2027-01-08"]);
  });

  it("repeats 29 February only in leap years", () => {
    expect(
      expandRule({ frequency: "yearly", interval: 1 }, "2024-02-29", {
        from: "2024-01-01",
        to: "2033-01-01",
      }),
    ).toEqual(["2024-02-29", "2028-02-29", "2032-02-29"]);
  });

  it("combines months, month days and weekdays in a yearly rule", () => {
    expect(
      expandRule(
        { frequency: "yearly", interval: 1, count: 4, byMonth: [6, 12], byMonthDay: [24, 1] },
        "2026-06-01",
        DAYS,
      ),
    ).toEqual(["2026-06-01", "2026-06-24", "2026-12-01", "2026-12-24"]);
    expect(
      expandRule(
        {
          frequency: "yearly",
          interval: 1,
          count: 2,
          byMonth: [11],
          byWeekday: [{ day: "TH", ordinal: 4 }],
        },
        "2026-11-26",
        DAYS,
      ),
    ).toEqual(["2026-11-26", "2027-11-25"]);
    // Without BYMONTH the ordinal counts within the year.
    expect(
      expandRule(
        { frequency: "yearly", interval: 1, count: 2, byWeekday: [{ day: "MO", ordinal: 1 }] },
        "2026-01-05",
        DAYS,
      ),
    ).toEqual(["2026-01-05", "2027-01-04"]);
  });

  it("counts occurrences before the range", () => {
    expect(
      expandRule({ frequency: "daily", interval: 1, count: 5 }, "2026-11-28T09:00:00", YEAR),
    ).toEqual(["2026-12-01T09:00:00", "2026-12-02T09:00:00"]);
  });

  it("jumps to the range for an old endless series, keeping its rhythm", () => {
    // 5 January 2016 is a Tuesday; 1 December 2026 is 569 weeks later, 8 December 570.
    expect(
      expandRule({ frequency: "weekly", interval: 2 }, "2016-01-05T09:00:00", {
        from: "2026-12-01T00:00:00",
        to: "2026-12-31T00:00:00",
      }),
    ).toEqual(["2026-12-08T09:00:00", "2026-12-22T09:00:00"]);
  });

  it("includes the range start and excludes its end", () => {
    expect(
      expandRule({ frequency: "daily", interval: 1 }, "2026-01-01", {
        from: "2026-12-01",
        to: "2026-12-03",
      }),
    ).toEqual(["2026-12-01", "2026-12-02"]);
  });

  it("includes the until date, unless an exact local end is given", () => {
    const rule: RuleWithWeekStart = { frequency: "daily", interval: 1, until: "2026-12-10" };
    const last = (until?: string) => expandRule(rule, "2026-12-01T20:30:00", YEAR, until).at(-1);
    expect(last()).toBe("2026-12-10T20:30:00");
    expect(last("2026-12-10T20:00:00")).toBe("2026-12-09T20:30:00");
    expect(last("2026-12-10T20:30:00")).toBe("2026-12-10T20:30:00");
  });

  it.each([
    "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
    "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU",
    "RRULE:FREQ=MONTHLY;BYDAY=-1FR",
    "RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24;COUNT=3",
    "RRULE:FREQ=DAILY;UNTIL=20270131T225959Z",
    // Broken input from a feed must end too.
    "RRULE:FREQ=DAILY;INTERVAL=0",
    "RRULE:FREQ=WEEKLY;INTERVAL=x",
    "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=3",
  ])("ends for %s", (line) => {
    const r = fromRRule([line]);
    if (isUnsupported(r)) throw new Error(r.unsupported);
    expect(expandRule(r.rule, "2026-12-01T09:00:00", YEAR).length).toBeLessThan(366);
  });
});
