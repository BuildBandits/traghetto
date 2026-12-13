import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./model";
import {
  composeReport,
  dueReportPeriod,
  localParts,
  nextReportAt,
  reportWindow,
  zonedMidnightUtc,
} from "./report";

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
  it("starts the day after the jump where the clocks skip midnight", () => {
    // Santiago, 2026-09-06: 00:00 becomes 01:00 (UTC-4 to UTC-3), so the day starts at 04:00Z.
    expect(zonedMidnightUtc("2026-09-06", "America/Santiago")).toBe("2026-09-06T04:00:00.000Z");
    expect(zonedMidnightUtc("2026-09-07", "America/Santiago")).toBe("2026-09-07T03:00:00.000Z");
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
  it("handles Sunday (ISO 7) and never fires a weekly report without a weekday", () => {
    // 2026-12-13 is a Sunday.
    const sunday = { frequency: "weekly" as const, weekday: 7, hour: 8, lastSentPeriod: null };
    expect(dueReportPeriod(sunday, ROME, at("2026-12-13T07:00:00Z"))).toBe("2026-12-13");
    expect(dueReportPeriod(sunday, ROME, at("2026-12-14T07:00:00Z"))).toBeNull();
    const none = { ...sunday, weekday: null };
    expect(dueReportPeriod(none, ROME, at("2026-12-13T07:00:00Z"))).toBeNull();
  });
});

describe("nextReportAt", () => {
  const daily = { frequency: "daily" as const, weekday: null, hour: 7, lastSentPeriod: null };
  it("is today's hour before it, now when due, tomorrow once sent", () => {
    expect(nextReportAt(daily, ROME, at("2026-12-10T05:10:00Z"))).toBe(at("2026-12-10T06:00:00Z"));
    expect(nextReportAt(daily, ROME, at("2026-12-10T06:02:00Z"))).toBe(at("2026-12-10T06:02:00Z"));
    const sent = { ...daily, lastSentPeriod: "2026-12-10" };
    expect(nextReportAt(sent, ROME, at("2026-12-10T06:02:00Z"))).toBe(at("2026-12-11T06:00:00Z"));
  });
  it("finds the chosen weekday, also in a :45 zone", () => {
    // 2026-12-10 is a Thursday; next Monday 08:00 in Rome is 07:00Z.
    const weekly = { frequency: "weekly" as const, weekday: 1, hour: 8, lastSentPeriod: null };
    expect(nextReportAt(weekly, ROME, at("2026-12-10T12:00:00Z"))).toBe(at("2026-12-14T07:00:00Z"));
    // Asia/Kathmandu is UTC+5:45: 07:00 local is 01:15Z.
    expect(nextReportAt(daily, "Asia/Kathmandu", at("2026-12-10T00:00:00Z"))).toBe(
      at("2026-12-10T01:15:00Z"),
    );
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
  it("spans the DST change: 23 hours on the day the clocks go forward", () => {
    expect(reportWindow("daily", "2026-03-29", ROME)).toMatchObject({
      timeMin: "2026-03-28T23:00:00.000Z",
      timeMax: "2026-03-30T22:00:00.000Z",
    });
  });
});

const ev = (over: Partial<CalendarEvent>): CalendarEvent => ({
  provider: "google",
  calendarId: "cal",
  id: Math.random().toString(36),
  kind: "single",
  subject: "Planning",
  start: { kind: "dateTime", dateTime: "2026-12-10T09:00:00Z", timeZone: "UTC" },
  end: { kind: "dateTime", dateTime: "2026-12-10T10:00:00Z", timeZone: "UTC" },
  availability: "busy",
  visibility: "default",
  cancelled: false,
  ...over,
});

const base = {
  frequency: "daily" as const,
  period: "2026-12-10",
  timeZone: "Europe/Rome",
  language: "en" as const,
  appUrl: "https://calendar.contoso.com",
  status: { profileIssues: [], unreadableCalendars: [], newConflicts: 0 },
};

describe("composeReport", () => {
  it("groups by local day with time, title, place, link and calendar", () => {
    const r = composeReport({
      ...base,
      events: [
        {
          calendarName: "Work",
          event: ev({ location: "Room 4", onlineMeetingUrl: "https://meet.google.com/x" }),
        },
        {
          calendarName: "Home",
          event: ev({
            subject: "Dentist",
            start: { kind: "dateTime", dateTime: "2026-12-11T16:00:00Z", timeZone: "UTC" },
            end: { kind: "dateTime", dateTime: "2026-12-11T17:00:00Z", timeZone: "UTC" },
          }),
        },
      ],
    });
    expect(r.subject).toBe("Traghetto: your appointments for today and tomorrow");
    expect(r.text).toContain("10:00–11:00  Planning · Room 4 · Work");
    expect(r.text).toContain("https://meet.google.com/x");
    expect(r.text.indexOf("Planning")).toBeLessThan(r.text.indexOf("Dentist"));
    expect(r.html).toContain("Room 4");
  });
  it("orders timed lines by instant across offset formats", () => {
    // Google keeps the zone offset (09:30+01:00 = 08:30Z); Microsoft sends UTC (08:45Z).
    const r = composeReport({
      ...base,
      events: [
        {
          calendarName: "Home",
          event: ev({
            subject: "Google",
            start: {
              kind: "dateTime",
              dateTime: "2026-12-10T09:30:00+01:00",
              timeZone: "Europe/Rome",
            },
            end: {
              kind: "dateTime",
              dateTime: "2026-12-10T10:00:00+01:00",
              timeZone: "Europe/Rome",
            },
          }),
        },
        {
          calendarName: "Work",
          event: ev({
            subject: "Microsoft",
            start: { kind: "dateTime", dateTime: "2026-12-10T08:45:00Z", timeZone: "UTC" },
            end: { kind: "dateTime", dateTime: "2026-12-10T09:15:00Z", timeZone: "UTC" },
          }),
        },
      ],
    });
    expect(r.text.indexOf("Google")).toBeLessThan(r.text.indexOf("Microsoft"));
  });
  it("drops copies, cancelled events, and hides private ones", () => {
    const r = composeReport({
      ...base,
      events: [
        { calendarName: "Work", event: ev({ subject: "Copy", copyOf: "p1" }) },
        { calendarName: "Work", event: ev({ subject: "Gone", cancelled: true }) },
        { calendarName: "Work", event: ev({ subject: "Secret", visibility: "private" }) },
      ],
    });
    expect(r.text).not.toContain("Copy");
    expect(r.text).not.toContain("Gone");
    expect(r.text).not.toContain("Secret");
    expect(r.text).toContain("Busy");
  });
  it("shows Google birthdays with their title although Google marks them private", () => {
    const r = composeReport({
      ...base,
      events: [
        {
          calendarName: "Personal",
          event: ev({
            subject: "Alice's birthday",
            visibility: "private",
            birthday: true,
            start: { kind: "date", date: "2026-12-10" },
            end: { kind: "date", date: "2026-12-11" },
          }),
        },
      ],
    });
    expect(r.text).toContain("Alice's birthday");
    expect(r.text).not.toContain("Busy");
  });
  it("keeps location and meeting link of private and confidential events out of the report", () => {
    const hidden = {
      location: "Secret Room 9",
      onlineMeetingUrl: "https://meet.contoso.com/private-x",
    };
    const r = composeReport({
      ...base,
      events: [
        {
          calendarName: "Work",
          event: ev({ subject: "Secret A", visibility: "private", ...hidden }),
        },
        {
          calendarName: "Work",
          event: ev({ subject: "Secret B", visibility: "confidential", ...hidden }),
        },
      ],
    });
    for (const out of [r.text, r.html]) {
      expect(out).not.toContain("Secret");
      expect(out).not.toContain("Room 9");
      expect(out).not.toContain("meet.contoso.com");
    }
    expect(r.text).toContain("Busy");
  });
  it("shows all-day events first and an empty agenda explicitly", () => {
    const allDay = composeReport({
      ...base,
      events: [
        { calendarName: "Work", event: ev({ subject: "Late" }) },
        {
          calendarName: "Home",
          event: ev({
            subject: "Holiday",
            start: { kind: "date", date: "2026-12-10" },
            end: { kind: "date", date: "2026-12-11" },
          }),
        },
      ],
    });
    expect(allDay.text.indexOf("All day  Holiday")).toBeLessThan(allDay.text.indexOf("Late"));
    expect(composeReport({ ...base, events: [] }).text).toContain("No appointments");
  });
  it("reports sync issues and escapes HTML", () => {
    const r = composeReport({
      ...base,
      language: "it",
      events: [{ calendarName: "Lavoro", event: ev({ subject: "<b>Riunione</b>" }) }],
      status: {
        profileIssues: [{ name: "Work to Home", reason: "reauth_required" }],
        unreadableCalendars: ["Shared"],
        newConflicts: 2,
      },
    });
    expect(r.subject).toBe("Traghetto: i tuoi appuntamenti di oggi e domani");
    expect(r.text).toContain("Work to Home");
    expect(r.text).toContain("Shared");
    expect(r.text).toContain("2");
    expect(r.html).toContain("&lt;b&gt;Riunione&lt;/b&gt;");
    expect(r.html).not.toContain("<b>Riunione</b>");
  });
  it("lists timed events on every window day they cover", () => {
    const r = composeReport({
      ...base,
      events: [
        // 21:00 on Dec 9 to 10:00 on Dec 11 (Rome): started before the window, ends inside it.
        {
          calendarName: "Trip",
          event: ev({
            subject: "Conference",
            start: { kind: "dateTime", dateTime: "2026-12-09T20:00:00Z", timeZone: "UTC" },
            end: { kind: "dateTime", dateTime: "2026-12-11T09:00:00Z", timeZone: "UTC" },
          }),
        },
        // 22:00 on Dec 10 to 02:00 on Dec 11.
        {
          calendarName: "Home",
          event: ev({
            subject: "Night shift",
            start: { kind: "dateTime", dateTime: "2026-12-10T21:00:00Z", timeZone: "UTC" },
            end: { kind: "dateTime", dateTime: "2026-12-11T01:00:00Z", timeZone: "UTC" },
          }),
        },
        // Dec 12: after the window.
        {
          calendarName: "Home",
          event: ev({
            subject: "Later",
            start: { kind: "dateTime", dateTime: "2026-12-12T09:00:00Z", timeZone: "UTC" },
            end: { kind: "dateTime", dateTime: "2026-12-12T10:00:00Z", timeZone: "UTC" },
          }),
        },
        // All day Dec 9 to Dec 12 (exclusive end): shown on both window days.
        {
          calendarName: "Home",
          event: ev({
            subject: "Holiday",
            start: { kind: "date", date: "2026-12-09" },
            end: { kind: "date", date: "2026-12-12" },
          }),
        },
      ],
    });
    expect(r.text).toContain("All day  Conference · Trip");
    expect(r.text).toContain("→ 10:00  Conference · Trip");
    expect(r.text).toContain("22:00 →  Night shift · Home");
    expect(r.text).toContain("→ 02:00  Night shift · Home");
    expect(r.text).not.toContain("Later");
    expect(r.text.match(/All day {2}Holiday/g)).toHaveLength(2);
  });
  it("uses the weekly subject and lists calendars read only in part", () => {
    const r = composeReport({
      ...base,
      frequency: "weekly",
      period: "2026-12-14",
      events: [],
      status: { ...base.status, incompleteCalendars: ["Team"] },
    });
    expect(r.subject).toBe("Traghetto: your appointments for the week");
    expect(r.text).toContain("Possibly incomplete (too many events to read): Team");
  });
  it("omits the app link when appUrl is empty", () => {
    const r = composeReport({ ...base, appUrl: "", events: [] });
    expect(r.text).not.toContain("Open Traghetto");
    expect(r.html).not.toContain("Open Traghetto");
    expect(r.html).not.toContain("<a ");
    expect(r.html).not.toContain("<img");
  });
  it("shows the instance icon and links the footer to its settings page", () => {
    const r = composeReport({ ...base, events: [] });
    expect(r.html).toContain('src="https://calendar.contoso.com/icon-192.png"');
    expect(r.html).toContain('href="https://calendar.contoso.com/settings"');
    expect(r.text).toContain("https://calendar.contoso.com/settings");
    const slashes = composeReport({
      ...base,
      appUrl: "https://calendar.contoso.com//",
      events: [],
    });
    expect(slashes.html).toContain('href="https://calendar.contoso.com/settings"');
  });
});
