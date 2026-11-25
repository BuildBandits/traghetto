import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./model";
import { MockCalendarProvider } from "./mock-provider";

const ctx = { accessToken: "test", fetch };

function event(subject: string): CalendarEvent {
  return {
    provider: "google",
    calendarId: "cal",
    id: "",
    kind: "single",
    subject,
    start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00", timeZone: "Europe/Rome" },
    end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00", timeZone: "Europe/Rome" },
    availability: "busy",
    visibility: "default",
    cancelled: false,
  };
}

describe("MockCalendarProvider", () => {
  const calendars = [
    { provider: "google" as const, id: "cal", name: "Family", isPrimary: false, canWrite: true },
  ];

  it("creates idempotently", async () => {
    const p = new MockCalendarProvider("google", calendars);
    const a = await p.createEvent(ctx, "cal", event("A"), { idempotencyKey: "k" });
    const b = await p.createEvent(ctx, "cal", event("A"), { idempotencyKey: "k" });
    expect(b.id).toBe(a.id);
    expect((await p.listEvents(ctx, "cal", { timeMin: "", timeMax: "" })).items).toHaveLength(1);
  });

  it("returns incremental changes and tombstones after a cursor", async () => {
    const p = new MockCalendarProvider("google", calendars);
    const a = await p.createEvent(ctx, "cal", event("A"), {});
    const initial = await p.getChanges(ctx, "cal", { timeMin: "", timeMax: "" });
    expect(initial.items.map((e) => e.subject)).toEqual(["A"]);

    await p.updateEvent(ctx, "cal", a.id, { subject: "A2" }, { ifRevision: "1" });
    await p.createEvent(ctx, "cal", event("B"), {});
    const b = (await p.listEvents(ctx, "cal", { timeMin: "", timeMax: "" })).items[1]!;
    await p.deleteEvent(ctx, "cal", b.id, {});

    const delta = await p.getChanges(ctx, "cal", {
      timeMin: "",
      timeMax: "",
      cursor: initial.nextCursor!,
    });
    expect(delta.items.map((e) => e.subject)).toEqual(["A2"]);
    expect(delta.deletedIds).toEqual([b.id]);
  });

  it("paginates and rejects stale revisions and unknown cursors", async () => {
    const p = new MockCalendarProvider("google", calendars, 2);
    for (const s of ["A", "B", "C"]) await p.createEvent(ctx, "cal", event(s), {});
    const first = await p.listEvents(ctx, "cal", { timeMin: "", timeMax: "" });
    expect(first.items).toHaveLength(2);
    const second = await p.listEvents(ctx, "cal", {
      timeMin: "",
      timeMax: "",
      pageToken: first.nextPageToken!,
    });
    expect(second.items).toHaveLength(1);
    expect(second.nextPageToken).toBeUndefined();

    const a = first.items[0]!;
    await expect(
      p.updateEvent(ctx, "cal", a.id, { subject: "x" }, { ifRevision: "9" }),
    ).rejects.toThrow(/Revision mismatch/);
    await expect(
      p.getChanges(ctx, "cal", { timeMin: "", timeMax: "", cursor: "999" }),
    ).rejects.toMatchObject({
      category: "invalid_sync_cursor",
    });
  });
});
