import { queuedFetch } from "@traghetto/core/test-utils";
import { describe, expect, it } from "vitest";
import {
  fromGraphEvent,
  getMicrosoftEvent,
  listMicrosoftEventsPage,
  createMicrosoftCopy,
  getMicrosoftSeries,
  patchMicrosoftFields,
} from "./index";

const graphEvent = (over: Record<string, unknown> = {}) => ({
  id: "ev1",
  subject: "Weekly sync",
  start: { dateTime: "2026-12-01T09:00:00.0000000", timeZone: "UTC" },
  end: { dateTime: "2026-12-01T09:30:00.0000000", timeZone: "UTC" },
  isAllDay: false,
  isCancelled: false,
  showAs: "busy",
  sensitivity: "normal",
  type: "occurrence",
  seriesMasterId: "master1",
  responseStatus: { response: "accepted" },
  location: { displayName: "Room 1" },
  ...over,
});

describe("Microsoft event reading", () => {
  it("converts timed events to UTC instants and asks Graph for UTC", async () => {
    const fetchFn = queuedFetch([Response.json({ value: [graphEvent()] })]);
    const page = await listMicrosoftEventsPage({ accessToken: "at", fetch: fetchFn }, "cal", {
      timeMin: "2026-11-10T00:00:00Z",
      timeMax: "2027-02-23T00:00:00Z",
    });
    expect(page.events[0]).toMatchObject({
      id: "ev1",
      kind: "occurrence",
      seriesId: "master1",
      start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
      end: { kind: "dateTime", dateTime: "2026-12-01T09:30:00Z", timeZone: "UTC" },
      availability: "busy",
      visibility: "default",
      myResponse: "accepted",
      location: "Room 1",
    });
    expect(page.nextPageUrl).toBeUndefined();
    const req = fetchFn.calls[0]!;
    expect(req.headers.get("Prefer")).toContain('outlook.timezone="UTC"');
    const url = new URL(req.url);
    expect(url.pathname).toBe("/v1.0/me/calendars/cal/calendarView");
    expect(url.searchParams.get("startDateTime")).toBe("2026-11-10T00:00:00Z");
  });

  it("maps the online meeting join link", () => {
    const join = "https://teams.microsoft.com/l/meetup-join/abc";
    expect(
      fromGraphEvent("cal", graphEvent({ onlineMeeting: { joinUrl: join } }) as never)
        .onlineMeetingUrl,
    ).toBe(join);
    expect(
      fromGraphEvent(
        "cal",
        graphEvent({ onlineMeeting: { joinUrl: "http://x.example" } }) as never,
      ),
    ).not.toHaveProperty("onlineMeetingUrl");
    // Graph sends null for events without a meeting.
    expect(fromGraphEvent("cal", graphEvent({ onlineMeeting: null }) as never)).not.toHaveProperty(
      "onlineMeetingUrl",
    );
  });

  it("keeps all-day events date-only with an exclusive end", () => {
    const e = fromGraphEvent(
      "cal",
      graphEvent({
        isAllDay: true,
        start: { dateTime: "2026-12-24T00:00:00.0000000", timeZone: "UTC" },
        end: { dateTime: "2026-12-26T00:00:00.0000000", timeZone: "UTC" },
      }) as never,
    );
    expect(e.start).toEqual({ kind: "date", date: "2026-12-24" });
    expect(e.end).toEqual({ kind: "date", date: "2026-12-26" });
  });

  it("maps privacy, free/busy, declined and cancelled", () => {
    const e = fromGraphEvent(
      "cal",
      graphEvent({
        sensitivity: "private",
        showAs: "free",
        responseStatus: { response: "declined" },
        isCancelled: true,
        type: "singleInstance",
      }) as never,
    );
    expect(e).toMatchObject({
      visibility: "private",
      availability: "free",
      myResponse: "declined",
      cancelled: true,
      kind: "single",
    });
  });

  it("returns null for a deleted event and follows pages", async () => {
    const fetchFn = queuedFetch([
      new Response("", { status: 404 }),
      Response.json({
        value: [graphEvent()],
        "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars/cal/calendarView?$skip=1",
      }),
    ]);
    const ctx = { accessToken: "at", fetch: fetchFn };
    expect(await getMicrosoftEvent(ctx, "cal", "gone")).toBeNull();
    const page = await listMicrosoftEventsPage(ctx, "cal", { timeMin: "a", timeMax: "b" });
    expect(page.nextPageUrl).toContain("$skip=1");
  });
});

describe("two-way support", () => {
  it("flags meetings organized by others and reads the copy marker", () => {
    expect(
      fromGraphEvent("cal", graphEvent({ isOrganizer: false }) as never).protectedMeeting,
    ).toBe(true);
    expect(fromGraphEvent("cal", graphEvent({ isOrganizer: true }) as never)).not.toHaveProperty(
      "protectedMeeting",
    );
    const copy = fromGraphEvent(
      "cal",
      graphEvent({
        singleValueExtendedProperties: [{ id: "x", value: "profile-1:src-9" }],
      }) as never,
    );
    expect(copy.copyOf).toBe("profile-1");
  });

  it("patches only the requested fields of an original", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "ev1" })]);
    await patchMicrosoftFields(
      { accessToken: "at", fetch: fetchFn },
      "cal",
      "ev1",
      { subject: "New" },
      "Europe/Rome",
    );
    expect(await fetchFn.calls[0]!.json()).toEqual({ subject: "New" });
  });

  it("marks a copy private through sensitivity", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "ev1" })]);
    await patchMicrosoftFields(
      { accessToken: "at", fetch: fetchFn },
      "cal",
      "ev1",
      { private: true },
      "Europe/Rome",
    );
    expect(await fetchFn.calls[0]!.json()).toEqual({ sensitivity: "private" });
  });

  it("writes a series rule with a range starting on the master's date", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "m1" })]);
    await patchMicrosoftFields(
      { accessToken: "at", fetch: fetchFn },
      "cal",
      "m1",
      {
        start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
        end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00Z", timeZone: "UTC" },
        recurrence: { frequency: "daily", interval: 1, count: 2 },
      },
      undefined,
    );
    const body = (await fetchFn.calls[0]!.json()) as { recurrence: Record<string, unknown> };
    expect(body.recurrence).toMatchObject({
      pattern: { type: "daily", interval: 1 },
      range: { type: "numbered", startDate: "2026-12-01", numberOfOccurrences: 2 },
    });
  });

  it("takes the range date in the start's zone when no user zone is set", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "m1" })]);
    await patchMicrosoftFields(
      { accessToken: "at", fetch: fetchFn },
      "cal",
      "m1",
      {
        start: { kind: "dateTime", dateTime: "2026-12-01T23:30:00Z", timeZone: "Europe/Rome" },
        end: { kind: "dateTime", dateTime: "2026-12-02T00:30:00Z", timeZone: "Europe/Rome" },
        recurrence: { frequency: "daily", interval: 1, count: 2 },
      },
      undefined,
    );
    const body = (await fetchFn.calls[0]!.json()) as {
      start: { dateTime: string };
      recurrence: { range: { startDate: string } };
    };
    expect(body.start.dateTime).toMatch(/^2026-12-02T00:30/);
    expect(body.recurrence.range.startDate).toBe("2026-12-02");
  });

  it("refuses a rule without a start", async () => {
    const fetchFn = queuedFetch([]);
    await expect(
      patchMicrosoftFields(
        { accessToken: "at", fetch: fetchFn },
        "cal",
        "m1",
        { recurrence: { frequency: "daily", interval: 1 } },
        undefined,
      ),
    ).rejects.toThrow(/start/);
  });
});

describe("series (Microsoft)", () => {
  it("reads a master with its rule and maps the Windows zone to IANA", async () => {
    const fetchFn = queuedFetch([
      Response.json({
        ...graphEvent({ type: "seriesMaster", seriesMasterId: null }),
        recurrence: {
          pattern: {
            type: "weekly",
            interval: 1,
            daysOfWeek: ["monday"],
            firstDayOfWeek: "monday",
          },
          range: { type: "noEnd", startDate: "2026-11-30" },
        },
        originalStartTimeZone: "W. Europe Standard Time",
      }),
    ]);
    const s = await getMicrosoftSeries({ accessToken: "at", fetch: fetchFn }, "cal", "m1");
    expect(s).toMatchObject({
      master: { kind: "series_master" },
      rule: { frequency: "weekly", byWeekday: [{ day: "MO" }] },
      timeZone: "Europe/Berlin",
    });
  });

  it("maps an occurrence's original start", () => {
    const e = fromGraphEvent("cal", graphEvent({ originalStart: "2026-12-07T08:00:00Z" }) as never);
    expect(e.originalStart).toEqual({
      kind: "dateTime",
      dateTime: "2026-12-07T08:00:00Z",
      timeZone: "UTC",
    });
  });

  it("keys all-day occurrences by their local date, not the UTC instant Graph sends", () => {
    // Real Graph output: originalStart is local midnight (Rome) in UTC, a day early once sliced.
    const allDay = (over: Record<string, unknown>) =>
      fromGraphEvent(
        "cal",
        graphEvent({
          isAllDay: true,
          start: { dateTime: "2026-12-02T00:00:00.0000000", timeZone: "UTC" },
          end: { dateTime: "2026-12-03T00:00:00.0000000", timeZone: "UTC" },
          originalStart: "2026-12-01T23:00:00Z",
          ...over,
        }) as never,
      ).originalStart;
    expect(allDay({})).toEqual({ kind: "date", date: "2026-12-02" });
    // An exception moved to another day keeps its original date.
    const moved = {
      type: "exception",
      start: { dateTime: "2026-12-05T00:00:00.0000000", timeZone: "UTC" },
      end: { dateTime: "2026-12-06T00:00:00.0000000", timeZone: "UTC" },
    };
    expect(allDay(moved)).toEqual({ kind: "date", date: "2026-12-02" });
    // West of UTC: New York midnight is 05:00Z the same day.
    expect(allDay({ ...moved, originalStart: "2026-12-02T05:00:00Z" })).toEqual({
      kind: "date",
      date: "2026-12-02",
    });
  });

  it("creates a series copy with a Graph recurrence in the series zone", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "new" }, { status: 201 })]);
    await createMicrosoftCopy(
      { accessToken: "at", fetch: fetchFn },
      "cal",
      {
        subject: "Weekly",
        // 08:00 UTC = 09:00 in Rome (winter); the series starts on Monday 2026-11-30 local.
        start: { kind: "dateTime", dateTime: "2026-11-30T08:00:00Z", timeZone: "Europe/Rome" },
        end: { kind: "dateTime", dateTime: "2026-11-30T09:00:00Z", timeZone: "Europe/Rome" },
        free: false,
        recurrence: { frequency: "weekly", interval: 1, byWeekday: [{ day: "MO" }] },
      },
      { profileId: "p", sourceEventId: "s" },
      "Europe/Rome",
    );
    expect(await fetchFn.calls[0]!.json()).toMatchObject({
      start: { dateTime: "2026-11-30T09:00:00", timeZone: "W. Europe Standard Time" },
      recurrence: {
        pattern: { type: "weekly", daysOfWeek: ["monday"] },
        range: {
          type: "noEnd",
          startDate: "2026-11-30",
          recurrenceTimeZone: "W. Europe Standard Time",
        },
      },
    });
  });
});
