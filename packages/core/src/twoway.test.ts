import { describe, expect, it } from "vitest";
import { type CopyOptions, DEFAULT_COPY_OPTIONS } from "./copy";
import type { CalendarEvent } from "./model";
import {
  canonicalSubject,
  changedSinceBaseline,
  mergePair,
  planTwoWay,
  type SideEvent,
  sideFields,
  syncedFields,
  type TwoWayMapping,
} from "./twoway";

const opts: CopyOptions = { ...DEFAULT_COPY_OPTIONS, subjectPrefix: "[W] " };

function ev(id: string, over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    provider: "microsoft",
    calendarId: "c",
    id,
    kind: "single",
    subject: "Review",
    start: { kind: "dateTime", dateTime: "2026-12-01T09:00:00Z", timeZone: "UTC" },
    end: { kind: "dateTime", dateTime: "2026-12-01T10:00:00Z", timeZone: "UTC" },
    availability: "busy",
    visibility: "default",
    cancelled: false,
    ...over,
  };
}

const side = (event: CalendarEvent, extra: Partial<SideEvent> = {}): SideEvent => ({
  event,
  protectedMeeting: false,
  isCopy: false,
  ...extra,
});

/** Pair born on A ("Review" 09-10), copy on B ("[W] Review"). */
function pair(): { m: TwoWayMapping; a: CalendarEvent; b: CalendarEvent } {
  const a = ev("a1");
  const b = ev("b1", { provider: "google", subject: "[W] Review" });
  return { m: { aId: "a1", bId: "b1", origin: "a", baseline: syncedFields(a, opts) }, a, b };
}

const at = (h: number) => ({
  kind: "dateTime" as const,
  dateTime: `2026-12-01T${String(h).padStart(2, "0")}:00:00Z`,
  timeZone: "UTC",
});

describe("canonicalSubject", () => {
  it("strips prefix and suffix and treats the placeholder as no information", () => {
    expect(canonicalSubject("[W] Review", opts)).toBe("Review");
    expect(canonicalSubject("Busy", opts)).toBeNull();
    expect(canonicalSubject("Plain", opts)).toBe("Plain");
  });

  it("treats the placeholder as no information when only birthdays use it", () => {
    const o = {
      ...opts,
      privateEvents: "copy_subject" as const,
      birthdays: "busy_placeholder" as const,
    };
    expect(canonicalSubject("Busy", o)).toBeNull();
    expect(canonicalSubject("Busy", { ...o, birthdays: "skip" as const })).toBe("Busy");
  });
});

describe("mergePair", () => {
  it("does nothing when neither side changed", () => {
    const { m, a, b } = pair();
    expect(mergePair(m, side(a), side(b), opts)).toBeNull();
  });

  it("propagates an origin change to the copy, with the prefix", () => {
    const { m, a, b } = pair();
    const u = mergePair(m, side({ ...a, subject: "Review v2" }), side(b), opts)!;
    expect(u).toMatchObject({ writeA: false, writeB: true, conflicts: [] });
    expect(u.merged.subject).toBe("Review v2");
  });

  it("propagates a copy change back to the origin without the prefix", () => {
    const { m, a, b } = pair();
    const u = mergePair(
      m,
      side(a),
      side({ ...b, subject: "[W] Moved", start: at(11), end: at(12) }),
      opts,
    )!;
    expect(u).toMatchObject({ writeA: true, writeB: false });
    expect(u.merged.subject).toBe("Moved");
    expect(u.merged.start).toBe(`t:${Date.parse("2026-12-01T11:00:00Z")}`);
  });

  it("merges different fields changed on both sides", () => {
    const { m, a, b } = pair();
    const u = mergePair(
      m,
      side({ ...a, subject: "Renamed on A" }),
      side({ ...b, start: at(14), end: at(15) }),
      opts,
    )!;
    expect(u.conflicts).toEqual([]);
    expect(u.merged.subject).toBe("Renamed on A");
    expect(u.merged.start).toBe(`t:${Date.parse("2026-12-01T14:00:00Z")}`);
    expect(u).toMatchObject({ writeA: true, writeB: true });
  });

  it("lets the origin win a same-field conflict and reports it", () => {
    const { m, a, b } = pair();
    const u = mergePair(
      m,
      side({ ...a, subject: "From A" }),
      side({ ...b, subject: "[W] From B" }),
      opts,
    )!;
    expect(u.merged.subject).toBe("From A");
    expect(u.conflicts).toEqual([
      { field: "subject", originValue: "From A", otherValue: "From B" },
    ]);
    expect(u).toMatchObject({ writeA: false, writeB: true });
  });

  it("never lets a privacy placeholder overwrite the real subject", () => {
    const a = ev("a1", { visibility: "private", subject: "Doctor" });
    const b = ev("b1", { subject: "[W] Busy" });
    const m: TwoWayMapping = { aId: "a1", bId: "b1", origin: "a", baseline: syncedFields(a, opts) };
    expect(mergePair(m, side(a), side(b), opts)).toBeNull();
    // A time change on the copy still flows back, the subject does not.
    const u = mergePair(m, side(a), side({ ...b, start: at(16), end: at(17) }), opts)!;
    expect(u.merged.subject).toBe("Doctor");
    expect(u.writeA).toBe(true);
  });

  it("never writes a protected meeting: copy edits are reverted instead", () => {
    const { m, a, b } = pair();
    const u = mergePair(
      m,
      side(a, { protectedMeeting: true }),
      side({ ...b, start: at(18), end: at(19) }),
      opts,
    )!;
    expect(u).toMatchObject({ writeA: false, writeB: true });
    expect(u.merged.start).toBe(syncedFields(a, opts).start);
  });
});

describe("private copies in two-way profiles", () => {
  const priv: CopyOptions = { ...opts, privateCopiesB: true };

  it("writes the private flag on a copy that lacks it, and only on the copy side", () => {
    const { m, a, b } = pair();
    const u = mergePair(m, side(a), side(b), priv)!;
    expect(u).toMatchObject({ writeA: false, writeB: true });
    expect(sideFields(u.merged, "b", "a", a, priv)).toMatchObject({ private: true });
    expect(sideFields(u.merged, "a", "a", a, priv)).not.toHaveProperty("private");
  });

  it("does nothing once the copy is private", () => {
    const { m, a, b } = pair();
    expect(mergePair(m, side(a), side({ ...b, visibility: "private" }), priv)).toBeNull();
  });

  it("never marks the original, even when its side has private copies", () => {
    const { m, a, b } = pair();
    const onA: CopyOptions = { ...opts, privateCopiesA: true };
    expect(mergePair(m, side(a), side(b), onA)).toBeNull();
  });
});

describe("planTwoWay", () => {
  it("creates unmapped originals on the other side and never re-copies copies", () => {
    const { m, a, b } = pair();
    const newOnA = ev("a2", { subject: "New work event" });
    const newOnB = ev("b2", { provider: "google", subject: "Family dinner" });
    const orphanCopy = ev("b3", { provider: "google", subject: "[W] Old" });
    const plan = planTwoWay(
      [side(a), side(newOnA)],
      [side(b), side(newOnB), side(orphanCopy, { isCopy: true })],
      [m],
      opts,
    );
    expect(plan.createOnB.map((e) => e.id)).toEqual(["a2"]);
    expect(plan.createOnA.map((e) => e.id)).toEqual(["b2"]);
    expect(plan.unchanged).toBe(1);
  });

  it("reports pairs missing from either scan for lookup", () => {
    const { m, a } = pair();
    const plan = planTwoWay([side(a)], [], [m], opts);
    expect(plan.missingB).toEqual([m]);
    expect(plan.missingA).toEqual([]);
  });

  it("does not create declined or cancelled originals", () => {
    const plan = planTwoWay(
      [side(ev("a9", { myResponse: "declined" })), side(ev("a8", { cancelled: true }))],
      [],
      [],
      opts,
    );
    expect(plan.createOnB).toEqual([]);
  });
});

describe("changedSinceBaseline", () => {
  it("compares the copy side in canonical form", () => {
    const { m, a, b } = pair();
    expect(changedSinceBaseline(m, "a", a, opts)).toBe(false);
    expect(changedSinceBaseline(m, "b", b, opts)).toBe(false);
    expect(changedSinceBaseline(m, "b", { ...b, subject: "[W] Changed" }, opts)).toBe(true);
    expect(changedSinceBaseline(m, "b", { ...b, start: at(12), end: at(13) }, opts)).toBe(true);
  });
});
