import { describe, expect, it } from "vitest";
import { dueReportPeriod, localParts, reportWindow, zonedMidnightUtc } from "./report";

const ROME = "Europe/Rome";
const at = (iso: string) => Date.parse(iso);

describe("localParts", () => {
  it("gives the date, hour and ISO weekday in the zone", () => {
    // 2026-12-09 is a Wednesday; 23:30Z is 00:30 on Thursday in Rome (UTC+1).
    expect(localParts(at("2026-12-09T23:30:00Z"), ROME)).toEqual({
      date: "2026-12-10",
      hour: 0,
      weekday: 4,
    });
  });
});

describe("zonedMidnightUtc", () => {
  it("handles winter and summer offsets", () => {
    expect(zonedMidnightUtc("2026-12-10", ROME)).toBe("2026-12-09T23:00:00.000Z");
    expect(zonedMidnightUtc("2026-07-10", ROME)).toBe("2026-07-09T22:00:00.000Z");
  });
  it("handles half-hour offsets", () => {
    expect(zonedMidnightUtc("2026-12-10", "Asia/Kolkata")).toBe("2026-12-09T18:30:00.000Z");
  });
  it("works on the DST change day", () => {
    // 2026-03-29: clocks go forward at 02:00 in Rome; midnight is still UTC+1.
    expect(zonedMidnightUtc("2026-03-29", ROME)).toBe("2026-03-28T23:00:00.000Z");
  });
});

describe("dueReportPeriod", () => {
  const daily = { frequency: "daily" as const, weekday: null, hour: 7, lastSentPeriod: null };
  it("is due from the chosen local hour", () => {
    expect(dueReportPeriod(daily, ROME, at("2026-12-10T05:59:00Z"))).toBeNull();
    expect(dueReportPeriod(daily, ROME, at("2026-12-10T06:00:00Z"))).toBe("2026-12-10");
  });
  it("is not due twice in the same period", () => {
    const sent = { ...daily, lastSentPeriod: "2026-12-10" };
    expect(dueReportPeriod(sent, ROME, at("2026-12-10T20:00:00Z"))).toBeNull();
    expect(dueReportPeriod(sent, ROME, at("2026-12-11T06:00:00Z"))).toBe("2026-12-11");
  });
  it("weekly reports are due only on the chosen weekday", () => {
    const weekly = { frequency: "weekly" as const, weekday: 1, hour: 8, lastSentPeriod: null };
    // 2026-12-14 is a Monday.
    expect(dueReportPeriod(weekly, ROME, at("2026-12-13T09:00:00Z"))).toBeNull();
    expect(dueReportPeriod(weekly, ROME, at("2026-12-14T07:00:00Z"))).toBe("2026-12-14");
  });
});

describe("reportWindow", () => {
  it("covers today and tomorrow for daily reports", () => {
    expect(reportWindow("daily", "2026-12-10", ROME)).toEqual({
      timeMin: "2026-12-09T23:00:00.000Z",
      timeMax: "2026-12-11T23:00:00.000Z",
      days: ["2026-12-10", "2026-12-11"],
    });
  });
  it("covers seven days for weekly reports", () => {
    expect(reportWindow("weekly", "2026-12-14", ROME).days).toHaveLength(7);
  });
});
