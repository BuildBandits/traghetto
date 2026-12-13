import { queuedFetch } from "@traghetto/core/test-utils";
import { describe, expect, it } from "vitest";
import {
  createGoogleCopy,
  deleteGoogleCopy,
  fromGoogleEvent,
  getGoogleSeries,
  googleCopyId,
  patchGoogleCopy,
  patchGoogleFields,
} from "./index";

const copy = {
  subject: "Weekly sync",
  start: { kind: "dateTime" as const, dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
  end: { kind: "dateTime" as const, dateTime: "2026-12-01T09:30:00Z", timeZone: "UTC" },
  free: false,
};

describe("Google copy writes", () => {
  it("derives a stable id in Google's base32hex alphabet", async () => {
    const a = await googleCopyId("p1", "ev1");
    expect(a).toBe(await googleCopyId("p1", "ev1"));
    expect(a).not.toBe(await googleCopyId("p1", "ev2"));
    expect(a).not.toBe(await googleCopyId("p2", "ev1"));
    expect(a).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it("creates without attendees or notifications and with the copy marker", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "x" })]);
    const r = await createGoogleCopy({ accessToken: "at", fetch: fetchFn }, "fam", "cbid", copy, {
      profileId: "p1",
      sourceEventId: "ev1",
    });
    expect(r).toEqual({ status: "written", id: "cbid" });
    const req = fetchFn.calls[0]!;
    expect(new URL(req.url).searchParams.get("sendUpdates")).toBe("none");
    const body = (await req.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: "cbid",
      summary: "Weekly sync",
      start: { dateTime: "2026-12-01T09:00:00Z" },
      transparency: "opaque",
      visibility: "default",
      reminders: { useDefault: false, overrides: [] },
      extendedProperties: {
        private: { calendarbridgeProfile: "p1", calendarbridgeSource: "ev1" },
      },
    });
    expect(body).not.toHaveProperty("attendees");
    expect(body).not.toHaveProperty("conferenceData");
  });

  it("reports an existing id on 409 and a user-deleted copy on patch", async () => {
    const fetchFn = queuedFetch([
      new Response("", { status: 409 }),
      Response.json({ status: "cancelled" }),
      new Response("", { status: 410 }),
    ]);
    const ctx = { accessToken: "at", fetch: fetchFn };
    expect(
      await createGoogleCopy(ctx, "fam", "cbid", copy, { profileId: "p", sourceEventId: "s" }),
    ).toEqual({ status: "exists", id: "cbid" });
    expect(await patchGoogleCopy(ctx, "fam", "cbid", copy)).toEqual({ status: "dest_deleted" });
    expect(await patchGoogleCopy(ctx, "fam", "cbid", copy)).toEqual({ status: "dest_deleted" });
  });

  it("writes all-day copies as dates and treats already-deleted as deleted", async () => {
    const fetchFn = queuedFetch([Response.json({}), new Response("", { status: 410 })]);
    const ctx = { accessToken: "at", fetch: fetchFn };
    await patchGoogleCopy(ctx, "fam", "cbid", {
      ...copy,
      start: { kind: "date", date: "2026-12-24" },
      end: { kind: "date", date: "2026-12-25" },
      free: true,
    });
    expect(await fetchFn.calls[0]!.json()).toMatchObject({
      start: { date: "2026-12-24" },
      end: { date: "2026-12-25" },
      transparency: "transparent",
    });
    await expect(deleteGoogleCopy(ctx, "fam", "cbid")).resolves.toBeUndefined();
  });
});

describe("Google as a source", () => {
  const base = {
    id: "g1",
    summary: "Dinner",
    start: { dateTime: "2026-12-01T20:00:00+01:00", timeZone: "Europe/Rome" },
    end: { dateTime: "2026-12-01T22:00:00+01:00", timeZone: "Europe/Rome" },
  };

  it("normalizes offsets to UTC instants and keeps all-day dates", () => {
    expect(fromGoogleEvent("fam", base)).toMatchObject({
      kind: "single",
      start: { kind: "dateTime", dateTime: "2026-12-01T19:00:00Z", timeZone: "UTC" },
      availability: "busy",
      visibility: "default",
      cancelled: false,
    });
    expect(
      fromGoogleEvent("fam", {
        ...base,
        start: { date: "2026-12-24" },
        end: { date: "2026-12-25" },
      }),
    ).toMatchObject({ start: { kind: "date", date: "2026-12-24" } });
  });

  it("maps the Meet link, preferring the video entry point", () => {
    const e = fromGoogleEvent("fam", {
      ...base,
      hangoutLink: "https://meet.google.com/aaa-bbbb-ccc",
      conferenceData: {
        entryPoints: [
          { entryPointType: "phone", uri: "tel:+1-555-0100" },
          { entryPointType: "video", uri: "https://meet.google.com/aaa-bbbb-ccc" },
        ],
      },
    });
    expect(e?.onlineMeetingUrl).toBe("https://meet.google.com/aaa-bbbb-ccc");
    // Older events carry only hangoutLink, without conferenceData.
    expect(
      fromGoogleEvent("fam", { ...base, hangoutLink: "https://meet.google.com/ddd-eeee-fff" })
        ?.onlineMeetingUrl,
    ).toBe("https://meet.google.com/ddd-eeee-fff");
    expect(fromGoogleEvent("fam", { ...base, hangoutLink: "http://x.example" })).not.toHaveProperty(
      "onlineMeetingUrl",
    );
  });

  it("maps privacy, free time, out of office, declines and series instances", () => {
    expect(
      fromGoogleEvent("fam", {
        ...base,
        visibility: "private",
        transparency: "transparent",
        recurringEventId: "series1",
        attendees: [{ self: true, responseStatus: "declined" }, { responseStatus: "accepted" }],
      }),
    ).toMatchObject({
      visibility: "private",
      availability: "free",
      kind: "occurrence",
      seriesId: "series1",
      myResponse: "declined",
    });
    expect(fromGoogleEvent("fam", { ...base, eventType: "outOfOffice" })).toMatchObject({
      availability: "out_of_office",
    });
  });

  it("marks birthdays as such and never writable", () => {
    const e = fromGoogleEvent("primary", {
      ...base,
      eventType: "birthday",
      visibility: "private",
      transparency: "transparent",
    });
    expect(e).toMatchObject({ birthday: true, protectedMeeting: true, visibility: "private" });
    expect(fromGoogleEvent("primary", base)).not.toHaveProperty("birthday");
  });

  it("ignores working-location entries", () => {
    expect(fromGoogleEvent("fam", { ...base, eventType: "workingLocation" })).toBeNull();
  });
});

describe("two-way support (Google)", () => {
  const base = {
    id: "g1",
    summary: "Dinner",
    start: { dateTime: "2026-12-01T20:00:00+01:00" },
    end: { dateTime: "2026-12-01T22:00:00+01:00" },
  };

  it("flags meetings organized by others and reads the copy marker", () => {
    expect(
      fromGoogleEvent("fam", {
        ...base,
        attendees: [{ self: true }, {}],
        organizer: { self: false },
      })?.protectedMeeting,
    ).toBe(true);
    expect(
      fromGoogleEvent("fam", { ...base, attendees: [{ self: true }], organizer: { self: true } }),
    ).not.toHaveProperty("protectedMeeting");
    expect(
      fromGoogleEvent("fam", {
        ...base,
        extendedProperties: { private: { calendarbridgeProfile: "profile-1" } },
      })?.copyOf,
    ).toBe("profile-1");
  });

  it("patches only the requested fields of an original", async () => {
    const fetchFn = queuedFetch([Response.json({ status: "confirmed" })]);
    await patchGoogleFields({ accessToken: "at", fetch: fetchFn }, "fam", "g1", { free: true });
    expect(await fetchFn.calls[0]!.json()).toEqual({ transparency: "transparent" });
  });

  it("marks a copy private through visibility", async () => {
    const fetchFn = queuedFetch([Response.json({ status: "confirmed" })]);
    await patchGoogleFields({ accessToken: "at", fetch: fetchFn }, "fam", "g1", { private: true });
    expect(await fetchFn.calls[0]!.json()).toEqual({ visibility: "private" });
  });

  it("writes a series rule as RRULE lines", async () => {
    const fetchFn = queuedFetch([Response.json({ id: "g1", status: "confirmed" })]);
    await patchGoogleFields({ accessToken: "at", fetch: fetchFn }, "fam", "g1", {
      start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
      end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00Z", timeZone: "UTC" },
      recurrence: { frequency: "daily", interval: 1, count: 2 },
    });
    expect(((await fetchFn.calls[0]!.json()) as { recurrence: string[] }).recurrence).toEqual([
      "RRULE:FREQ=DAILY;COUNT=2",
    ]);
  });
});

describe("series (Google)", () => {
  it("reads a recurring event with its rule and zone", async () => {
    const fetchFn = queuedFetch([
      Response.json({
        id: "s1",
        summary: "Piano",
        start: { dateTime: "2026-12-01T17:00:00+01:00", timeZone: "Europe/Rome" },
        end: { dateTime: "2026-12-01T18:00:00+01:00", timeZone: "Europe/Rome" },
        recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;TZID=Europe/Rome:20261208T170000"],
      }),
    ]);
    const s = await getGoogleSeries({ accessToken: "at", fetch: fetchFn }, "fam", "s1");
    expect(s).toMatchObject({
      rule: { frequency: "weekly", byWeekday: [{ day: "TU" }] },
      timeZone: "Europe/Rome",
    });
  });

  it("maps an instance's original start to a UTC instant", () => {
    const e = fromGoogleEvent("fam", {
      id: "s1_20261208T160000Z",
      summary: "Piano",
      start: { dateTime: "2026-12-08T18:00:00+01:00" },
      end: { dateTime: "2026-12-08T19:00:00+01:00" },
      recurringEventId: "s1",
      originalStartTime: { dateTime: "2026-12-08T17:00:00+01:00", timeZone: "Europe/Rome" },
    });
    expect(e?.originalStart).toEqual({
      kind: "dateTime",
      dateTime: "2026-12-08T16:00:00Z",
      timeZone: "UTC",
    });
  });

  it("creates a series copy with an RRULE", async () => {
    const fetchFn = queuedFetch([Response.json({})]);
    await createGoogleCopy(
      { accessToken: "at", fetch: fetchFn },
      "fam",
      "cbid",
      {
        ...copy,
        start: { kind: "dateTime", dateTime: "2026-12-01T08:00:00Z", timeZone: "Europe/Rome" },
        end: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "Europe/Rome" },
        recurrence: { frequency: "daily", interval: 1, count: 5 },
      },
      { profileId: "p", sourceEventId: "s" },
    );
    expect(await fetchFn.calls[0]!.json()).toMatchObject({
      start: { dateTime: "2026-12-01T08:00:00Z", timeZone: "Europe/Rome" },
      recurrence: ["RRULE:FREQ=DAILY;COUNT=5"],
    });
  });
});
