import { describe, expect, it } from "vitest";
import { DEFAULT_COPY_OPTIONS } from "./copy";
import type { CalendarEvent } from "./model";
import type { SideEvent } from "./twoway";
import {
  initialSeriesBaseline,
  mergeSeries,
  type OccurrenceRow,
  occurrenceKey,
  planOccurrences,
  ruleKey,
  type SeriesSide,
} from "./twowaySeries";

const options = { ...DEFAULT_COPY_OPTIONS, subjectPrefix: "[W] " };
const at = (h: number, d = 1) => ({
  kind: "dateTime" as const,
  dateTime: `2026-12-0${d}T${String(h).padStart(2, "0")}:00:00Z`,
  timeZone: "UTC",
});
const ev = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  provider: "microsoft",
  calendarId: "c",
  id,
  kind: "series_master",
  subject: "Stand-up",
  start: at(9),
  end: at(10),
  availability: "busy",
  visibility: "default",
  cancelled: false,
  ...over,
});
const daily = { frequency: "daily" as const, interval: 1, count: 3 };
const side = (master: CalendarEvent, rule: SeriesSide["rule"] = daily): SeriesSide => ({
  master,
  rule,
  timeZone: "UTC",
  protectedMeeting: master.protectedMeeting === true,
});

describe("ruleKey", () => {
  it("ignores weekday order and an irrelevant week start", () => {
    expect(
      ruleKey({
        frequency: "weekly",
        interval: 1,
        byWeekday: [{ day: "TH" }, { day: "TU" }],
        weekStart: "SU",
      }),
    ).toBe(
      ruleKey({ frequency: "weekly", interval: 1, byWeekday: [{ day: "TU" }, { day: "TH" }] }),
    );
  });
  it("keeps the week start when weeks are skipped", () => {
    expect(ruleKey({ frequency: "weekly", interval: 2, weekStart: "SU" })).not.toBe(
      ruleKey({ frequency: "weekly", interval: 2, weekStart: "MO" }),
    );
  });
});

describe("mergeSeries", () => {
  const a = side(ev("ma"));
  const b = side(ev("mb", { subject: "[W] Stand-up" }));
  const base = initialSeriesBaseline("a", a, b, options);

  it("writes nothing when neither side changed", () => {
    const d = mergeSeries("a", base, a, b, options);
    expect(d).toMatchObject({
      kind: "merge",
      writeA: { master: false, rule: false },
      writeB: { master: false, rule: false },
      conflicts: [],
    });
  });

  it("flows a rule change on the copy back to the origin", () => {
    const d = mergeSeries("a", base, a, side(b.master, { ...daily, count: 2 }), options);
    expect(d).toMatchObject({
      kind: "merge",
      writeA: { rule: true },
      writeB: { rule: false },
      conflicts: [],
    });
    if (d.kind === "merge") expect(d.baseline.rule.count).toBe(2);
  });

  it("lets the origin win when both sides changed the rule", () => {
    const d = mergeSeries(
      "a",
      base,
      side(a.master, { ...daily, count: 5 }),
      side(b.master, { ...daily, count: 2 }),
      options,
    );
    expect(d).toMatchObject({ kind: "merge", writeA: { rule: false }, writeB: { rule: true } });
    if (d.kind === "merge") {
      expect(d.baseline.rule.count).toBe(5);
      expect(d.conflicts.map((c) => c.field)).toEqual(["rule"]);
    }
  });

  it("re-applies the origin rule over an unsupported copy rule and logs it", () => {
    const d = mergeSeries("a", base, a, side(b.master, { unsupported: "RDATE" }), options);
    expect(d).toMatchObject({ kind: "merge", writeB: { rule: true } });
    if (d.kind === "merge") expect(d.conflicts[0]!.field).toBe("rule");
  });

  it("reports an unsupported origin rule", () => {
    expect(mergeSeries("a", base, side(a.master, { unsupported: "BYSETPOS" }), b, options)).toEqual(
      {
        kind: "unsupported",
        reason: "BYSETPOS",
      },
    );
  });

  it("re-applies a protected origin's rule over a copy-side rule change and logs it", () => {
    const pa = side(ev("ma", { protectedMeeting: true }));
    const pBase = initialSeriesBaseline("a", pa, b, options);
    const d = mergeSeries("a", pBase, pa, side(b.master, { ...daily, count: 2 }), options);
    expect(d).toMatchObject({ kind: "merge", writeA: { rule: false }, writeB: { rule: true } });
    if (d.kind === "merge") {
      expect(d.baseline.rule.count).toBe(3);
      expect(d.conflicts.map((c) => c.field)).toEqual(["rule"]);
    }
  });

  it("does not re-apply the rule again once an unsupported copy rule was seen after the write", () => {
    const unsupported = side(b.master, { unsupported: "RDATE" });
    const first = mergeSeries("a", base, a, unsupported, options);
    if (first.kind !== "merge") throw new Error("expected a merge");
    const again = mergeSeries("a", first.baseline, a, unsupported, options);
    expect(again).toMatchObject({ kind: "merge", writeB: { rule: false }, conflicts: [] });
  });

  it("seeds the master baseline from the copy, so a shifted copy master is never written back", () => {
    const shifted = side(ev("mb", { subject: "[W] Stand-up", start: at(10), end: at(11) }));
    const seeded = initialSeriesBaseline("a", a, shifted, options);
    expect(seeded.master.subject).toBe("Stand-up");
    const d = mergeSeries("a", seeded, a, shifted, options);
    expect(d).toMatchObject({ kind: "merge", writeA: { master: false }, writeB: { master: true } });
  });

  it("flows a master subject edit on the copy back, without the prefix", () => {
    const d = mergeSeries("a", base, a, side(ev("mb", { subject: "[W] Daily" })), options);
    expect(d).toMatchObject({ kind: "merge", writeA: { master: true }, writeB: { master: false } });
    if (d.kind === "merge") expect(d.baseline.master.subject).toBe("Daily");
  });
});

const inst = (id: string, day: number, over: Partial<CalendarEvent> = {}): SideEvent => ({
  event: ev(id, {
    kind: "occurrence",
    seriesId: "m",
    originalStart: at(9, day),
    start: at(9, day),
    end: at(10, day),
    ...over,
  }),
  protectedMeeting: over.protectedMeeting === true,
  isCopy: false,
});
const copyInst = (id: string, day: number, over: Partial<CalendarEvent> = {}) =>
  inst(id, day, { subject: "[W] Stand-up", ...over });

describe("planOccurrences", () => {
  const first = planOccurrences(
    "a",
    [],
    [inst("a1", 1), inst("a2", 2)],
    [copyInst("b1", 1), copyInst("b2", 2)],
    options,
    false,
  );
  const rows: OccurrenceRow[] = first.rows;

  it("baselines new occurrences without writing", () => {
    expect(first.actions).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.baseline.subject).toBe("Stand-up");
  });

  it("patches the origin when the copy moved an occurrence", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a1", 1), inst("a2", 2)],
      [copyInst("b1", 1, { start: at(11, 1), end: at(12, 1) }), copyInst("b2", 2)],
      options,
      false,
    );
    expect(r.actions).toMatchObject([{ kind: "patch", side: "a", id: "a1" }]);
  });

  it("cancels the copy occurrence when the origin's is gone and keeps the row as cancelled", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a2", 2)],
      [copyInst("b1", 1), copyInst("b2", 2)],
      options,
      false,
    );
    expect(r.actions).toEqual([
      { kind: "cancel", side: "b", id: "b1", verifySide: "a", verifyId: "a1" },
    ]);
    expect(
      r.rows.find((x) => x.originalStart === occurrenceKey(inst("a1", 1).event)),
    ).toMatchObject({
      cancelled: true,
    });
  });

  it("cancels the origin occurrence when the copy's is gone, to be verified on the copy side", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a1", 1), inst("a2", 2)],
      [copyInst("b2", 2)],
      options,
      false,
    );
    expect(r.actions).toEqual([
      { kind: "cancel", side: "a", id: "a1", verifySide: "b", verifyId: "b1" },
    ]);
  });

  it("with noCancels keeps a row missing on one side unchanged and plans nothing for it", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a2", 2)],
      [copyInst("b1", 1, { start: at(11, 1), end: at(12, 1) }), copyInst("b2", 2)],
      options,
      false,
      true,
    );
    expect(r.actions).toEqual([]);
    expect(r.rows).toContainEqual(rows[0]);
  });

  it("with noCancels a protected series row missing on the copy stays unchanged, no note", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a1", 1), inst("a2", 2)],
      [copyInst("b2", 2)],
      options,
      true,
      true,
    );
    expect(r.actions).toEqual([]);
    expect(r.rows).toContainEqual(rows[0]);
  });

  it("cancellation beats an edit on the other side and logs the lost edit", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a2", 2)],
      [copyInst("b1", 1, { start: at(11, 1), end: at(12, 1) }), copyInst("b2", 2)],
      options,
      false,
    );
    expect(r.actions.map((x) => x.kind).sort()).toEqual(["cancel", "conflict"]);
  });

  it("never cancels an occurrence of a protected series because its copy was cancelled", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a1", 1), inst("a2", 2)],
      [copyInst("b2", 2)],
      options,
      true,
    );
    expect(r.actions).toMatchObject([{ kind: "settle", verifySide: "b", verifyId: "b1" }]);
    const again = planOccurrences(
      "a",
      r.rows,
      [inst("a1", 1), inst("a2", 2)],
      [copyInst("b2", 2)],
      options,
      true,
    );
    expect(again.actions).toEqual([]);
  });

  it("does not treat an occurrence present on one side only and never agreed on as a cancellation", () => {
    const r = planOccurrences(
      "a",
      rows,
      [inst("a1", 1), inst("a2", 2), inst("a3", 3)],
      [copyInst("b1", 1), copyInst("b2", 2)],
      options,
      false,
    );
    expect(r.actions).toEqual([]);
  });
});
