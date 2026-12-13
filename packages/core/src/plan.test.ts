import { describe, expect, it } from "vitest";
import { copyHash, DEFAULT_COPY_OPTIONS, toCopy } from "./copy";
import type { CalendarEvent } from "./model";
import { exceedsDeleteThreshold, type MappingState, planOneWay } from "./plan";

function ev(id: string, over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    provider: "microsoft",
    calendarId: "work",
    id,
    kind: "single",
    subject: `Meeting ${id}`,
    start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
    end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00Z", timeZone: "UTC" },
    availability: "busy",
    visibility: "default",
    cancelled: false,
    ...over,
  };
}

async function mappingFor(e: CalendarEvent, status: MappingState["status"] = "active") {
  const r = toCopy(e, DEFAULT_COPY_OPTIONS);
  if (!("copy" in r)) throw new Error("not copyable");
  return {
    sourceEventId: e.id,
    destEventId: `dest-${e.id}`,
    contentHash: await copyHash(r.copy),
    sourceStart: "2026-12-01T09:00:00Z",
    status,
  } satisfies MappingState;
}

describe("private copies", () => {
  it("marks copies private only on the chosen side", () => {
    const opts = { ...DEFAULT_COPY_OPTIONS, privateCopiesB: true };
    expect(toCopy(ev("a"), opts)).toMatchObject({ copy: { private: true } });
    expect(toCopy(ev("a"), opts, "a")).not.toHaveProperty("copy.private");
    expect(toCopy(ev("a"), DEFAULT_COPY_OPTIONS)).not.toHaveProperty("copy.private");
  });

  it("keeps the hash of copies made without the option", async () => {
    const r = toCopy(ev("a"), DEFAULT_COPY_OPTIONS);
    if (!("copy" in r)) throw new Error("not copyable");
    expect(await copyHash(r.copy)).toBe(await copyHash({ ...r.copy, private: false }));
    expect(await copyHash(r.copy)).not.toBe(await copyHash({ ...r.copy, private: true }));
  });
});

describe("Google birthdays", () => {
  const bday = ev("bd", {
    provider: "google",
    subject: "Alice's birthday",
    start: { kind: "date", date: "2026-12-13" },
    end: { kind: "date", date: "2026-12-14" },
    availability: "free",
    visibility: "private",
    birthday: true,
  });

  it("are not copied by default", () => {
    expect(toCopy(bday, DEFAULT_COPY_OPTIONS)).toEqual({ skip: "birthday" });
  });

  it("follow their own option, not the private-events one", () => {
    const placeholder = { ...DEFAULT_COPY_OPTIONS, privateEvents: "copy_subject" as const };
    expect(toCopy(bday, { ...placeholder, birthdays: "busy_placeholder" })).toMatchObject({
      copy: { subject: "Busy", free: true },
    });
    const skipPrivate = { ...DEFAULT_COPY_OPTIONS, privateEvents: "skip" as const };
    expect(toCopy(bday, { ...skipPrivate, birthdays: "copy_subject" })).toMatchObject({
      copy: { subject: "Alice's birthday" },
    });
  });

  it("removes the copies of an existing profile once birthdays are off", async () => {
    const m = {
      ...(await mappingFor(ev("x"))),
      sourceEventId: "bd",
      destEventId: "dest-bd",
    };
    const plan = await planOneWay([bday], [m], DEFAULT_COPY_OPTIONS);
    expect(plan.removals).toEqual([{ mapping: m, reason: "birthday" }]);
  });
});

describe("toCopy privacy defaults", () => {
  it("copies subject and times only", () => {
    const r = toCopy(ev("a", { location: "Room 1", description: "secret" }), DEFAULT_COPY_OPTIONS);
    expect(r).toEqual({
      copy: {
        subject: "Meeting a",
        start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
        end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00Z", timeZone: "UTC" },
        free: false,
      },
    });
  });

  it("replaces private and confidential subjects with a placeholder", () => {
    for (const visibility of ["private", "confidential"] as const) {
      const r = toCopy(ev("a", { visibility, location: "x" }), {
        ...DEFAULT_COPY_OPTIONS,
        copyLocation: true,
      });
      expect(r).toMatchObject({ copy: { subject: "Busy" } });
      expect(r).not.toHaveProperty("copy.location");
    }
  });

  it("skips cancelled, declined and series masters; keeps free time as free", () => {
    expect(toCopy(ev("a", { cancelled: true }), DEFAULT_COPY_OPTIONS)).toEqual({
      skip: "cancelled",
    });
    expect(toCopy(ev("a", { myResponse: "declined" }), DEFAULT_COPY_OPTIONS)).toEqual({
      skip: "declined",
    });
    expect(toCopy(ev("a", { kind: "series_master" }), DEFAULT_COPY_OPTIONS)).toEqual({
      skip: "series_master",
    });
    expect(toCopy(ev("a", { availability: "free" }), DEFAULT_COPY_OPTIONS)).toMatchObject({
      copy: { free: true },
    });
  });

  it("applies prefix and suffix", () => {
    const r = toCopy(ev("a"), {
      ...DEFAULT_COPY_OPTIONS,
      subjectPrefix: "[W] ",
      subjectSuffix: "!",
    });
    expect(r).toMatchObject({ copy: { subject: "[W] Meeting a!" } });
  });
});

describe("time zone", () => {
  it("labels timed copies with the chosen zone and leaves all-day copies alone", () => {
    const opts = { ...DEFAULT_COPY_OPTIONS, timeZone: "Europe/Rome" };
    expect(toCopy(ev("a"), opts)).toMatchObject({
      copy: { start: { dateTime: "2026-12-01T09:00:00Z", timeZone: "Europe/Rome" } },
    });
    const allDay = ev("b", {
      start: { kind: "date", date: "2026-12-24" },
      end: { kind: "date", date: "2026-12-25" },
    });
    expect(toCopy(allDay, opts)).toMatchObject({
      copy: { start: { kind: "date", date: "2026-12-24" } },
    });
  });

  it("changing the zone changes the hash, so copies are updated once", async () => {
    const a = ev("a");
    const m = await mappingFor(a);
    const plan = await planOneWay([a], [m], { ...DEFAULT_COPY_OPTIONS, timeZone: "Europe/Rome" });
    expect(plan.updates).toHaveLength(1);
  });
});

describe("planOneWay", () => {
  it("creates unmapped events and leaves unchanged copies alone", async () => {
    const a = ev("a");
    const plan = await planOneWay([a, ev("b")], [await mappingFor(a)], DEFAULT_COPY_OPTIONS);
    expect(plan.creates.map((c) => c.sourceEventId)).toEqual(["b"]);
    expect(plan.unchanged).toBe(1);
    expect(plan.updates).toEqual([]);
  });

  it("updates when the written fields change, not otherwise", async () => {
    const a = ev("a");
    const m = await mappingFor(a);
    const moved = ev("a", {
      start: { kind: "dateTime", dateTime: "2026-12-01T11:00:00Z", timeZone: "UTC" },
    });
    expect((await planOneWay([moved], [m], DEFAULT_COPY_OPTIONS)).updates).toHaveLength(1);
    // A change in a field that is not copied (location) causes no write.
    const relocated = ev("a", { location: "Elsewhere" });
    expect((await planOneWay([relocated], [m], DEFAULT_COPY_OPTIONS)).unchanged).toBe(1);
  });

  it("removes a mapped copy when its source becomes cancelled or declined", async () => {
    const a = ev("a");
    const plan = await planOneWay(
      [ev("a", { myResponse: "declined" })],
      [await mappingFor(a)],
      DEFAULT_COPY_OPTIONS,
    );
    expect(plan.removals).toEqual([
      { mapping: expect.objectContaining({ sourceEventId: "a" }), reason: "declined" },
    ]);
  });

  it("recreates a copy the user deleted while its source still qualifies", async () => {
    const deleted = await mappingFor(ev("a"), "dest_deleted");
    const plan = await planOneWay([ev("a")], [deleted], DEFAULT_COPY_OPTIONS);
    expect(plan.recreates.map((r) => r.mapping.sourceEventId)).toEqual(["a"]);
    expect(plan.creates).toEqual([]);
    expect(plan.updates).toEqual([]);
    // If the source no longer qualifies, the deleted copy is simply forgotten.
    const declined = await planOneWay(
      [ev("a", { myResponse: "declined" })],
      [deleted],
      DEFAULT_COPY_OPTIONS,
    );
    expect(declined.recreates).toEqual([]);
    expect(declined.removals).toEqual([]);
  });

  it("reports active copies missing from the scan for individual lookup", async () => {
    const gone = await mappingFor(ev("gone"));
    const userDeleted = await mappingFor(ev("x"), "dest_deleted");
    const plan = await planOneWay([], [gone, userDeleted], DEFAULT_COPY_OPTIONS);
    expect(plan.missing).toEqual([gone]);
  });

  it("refreshes a copy that comes back into the window", async () => {
    const a = ev("a");
    const plan = await planOneWay(
      [a],
      [await mappingFor(a, "out_of_window")],
      DEFAULT_COPY_OPTIONS,
    );
    expect(plan.updates).toHaveLength(1);
  });
});

describe("bulk delete guard", () => {
  it("allows up to max(5, 20 %)", () => {
    expect(exceedsDeleteThreshold(5, 3)).toBe(false);
    expect(exceedsDeleteThreshold(6, 3)).toBe(true);
    expect(exceedsDeleteThreshold(20, 100)).toBe(false);
    expect(exceedsDeleteThreshold(21, 100)).toBe(true);
  });
});
