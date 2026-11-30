import type { CopyOptions } from "./copy";
import type { CalendarEvent, EventTime } from "./model";
import { type Converted, isUnsupported, type RuleWithWeekStart, toRRule } from "./recurrence";
import {
  canonicalFields,
  changedSinceBaseline,
  type FieldName,
  mergePair,
  type Side,
  type SideEvent,
  type SyncedFields,
  syncedFields,
  type TwoWayMapping,
} from "./twoway";

/**
 * Two-way recurring series (docs/architecture/two-way-series.md). Pure: no I/O.
 *
 * A series pair has a baseline: master fields (origin view), the agreed rule, and each side's rule
 * as last read (`seen`), so different provider normalizations never look like user changes.
 * Occurrences are matched by original start and merged with the per-event two-way merge.
 */

export interface SeriesBaseline {
  master: SyncedFields;
  rule: RuleWithWeekStart;
  seen: { a: string; b: string };
  timeZone: string | null;
}

export interface SeriesSide {
  master: CalendarEvent;
  rule: Converted<RuleWithWeekStart>;
  timeZone?: string;
  protectedMeeting: boolean;
}

export interface SeriesConflict {
  field: FieldName | "rule" | "cancelled";
  originValue: unknown;
  otherValue: unknown;
}

export interface SeriesWrite {
  master: boolean;
  rule: boolean;
}

export type SeriesDecision =
  | { kind: "unsupported"; reason: string }
  | {
      kind: "merge";
      baseline: SeriesBaseline;
      writeA: SeriesWrite;
      writeB: SeriesWrite;
      conflicts: SeriesConflict[];
    };

const DAY_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** Canonical JSON of a rule: set-like lists sorted, week start only where it changes anything. */
export function ruleKey(rule: RuleWithWeekStart): string {
  const { weekStart, byWeekday, byMonthDay, byMonth, ...rest } = rule;
  const norm: Record<string, unknown> = { ...rest };
  if (byWeekday?.length) {
    norm.byWeekday = [...byWeekday]
      .sort(
        (x, y) =>
          DAY_ORDER.indexOf(x.day) - DAY_ORDER.indexOf(y.day) ||
          (x.ordinal ?? 0) - (y.ordinal ?? 0),
      )
      .map((w) => (w.ordinal === undefined ? { day: w.day } : { day: w.day, ordinal: w.ordinal }));
  }
  if (byMonthDay?.length) norm.byMonthDay = [...byMonthDay].sort((x, y) => x - y);
  if (byMonth?.length) norm.byMonth = [...byMonth].sort((x, y) => x - y);
  if (weekStart && rule.frequency === "weekly" && rule.interval > 1) norm.weekStart = weekStart;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(norm)
        .filter(([, v]) => v !== undefined)
        .sort(([x], [y]) => x.localeCompare(y)),
    ),
  );
}

/** Short language-neutral text of a rule for the Conflicts page. */
export function ruleText(rule: Converted<RuleWithWeekStart>): string {
  return isUnsupported(rule) ? `unsupported: ${rule.unsupported}` : toRRule(rule, false).join(" ");
}

/** Occurrence identity: its original start as a time key. */
export function occurrenceKey(e: CalendarEvent): string {
  const t: EventTime = e.originalStart ?? e.start;
  return t.kind === "date" ? `d:${t.date}` : `t:${Date.parse(t.dateTime)}`;
}

/** A side's rule as last read; an unsupported read gets a token, so re-reading it is no change. */
export function seenKey(rule: Converted<RuleWithWeekStart>): string {
  return isUnsupported(rule) ? `unsupported:${rule.unsupported}` : ruleKey(rule);
}

/** Baseline of a freshly created pair: the origin is the truth, each side's rule as read. */
export function initialSeriesBaseline(
  origin: Side,
  a: SeriesSide,
  b: SeriesSide,
  options: CopyOptions,
): SeriesBaseline {
  const o = origin === "a" ? a : b;
  const c = origin === "a" ? b : a;
  if (isUnsupported(o.rule)) throw new Error(`Origin rule unsupported: ${o.rule.unsupported}`);
  // Seeded from the copy, like new occurrences: a provider-shifted copy is never a user change.
  const mapping: TwoWayMapping = {
    aId: a.master.id,
    bId: b.master.id,
    origin,
    baseline: syncedFields(o.master, options),
  };
  return {
    master: canonicalFields(mapping, origin === "a" ? "b" : "a", c.master, options),
    rule: o.rule,
    seen: { a: seenKey(a.rule), b: seenKey(b.rule) },
    timeZone: o.timeZone ?? null,
  };
}

/** Series-level three-way merge. Origin wins same-field and same-rule conflicts. */
export function mergeSeries(
  origin: Side,
  base: SeriesBaseline,
  a: SeriesSide,
  b: SeriesSide,
  options: CopyOptions,
): SeriesDecision {
  const copySide: Side = origin === "a" ? "b" : "a";
  const o = origin === "a" ? a : b;
  const c = origin === "a" ? b : a;
  if (isUnsupported(o.rule)) return { kind: "unsupported", reason: o.rule.unsupported };
  const oRule = o.rule;
  const cRule = isUnsupported(c.rule) ? null : c.rule;
  const conflicts: SeriesConflict[] = [];

  const oChanged = ruleKey(oRule) !== base.seen[origin];
  const cChanged = seenKey(c.rule) !== base.seen[copySide];
  const sameNow = cRule !== null && ruleKey(cRule) === ruleKey(oRule);
  let rule = base.rule;
  let writeOriginRule = false;
  let writeCopyRule = false;
  if (oChanged) {
    rule = oRule;
    if (!sameNow) writeCopyRule = true;
    if (cChanged && !sameNow) {
      conflicts.push({ field: "rule", originValue: ruleText(oRule), otherValue: ruleText(c.rule) });
    }
  } else if (cChanged) {
    if (cRule === null || o.protectedMeeting) {
      // Not representable on the origin side, or the organizer's rule: re-apply the origin's.
      writeCopyRule = true;
      conflicts.push({ field: "rule", originValue: ruleText(oRule), otherValue: ruleText(c.rule) });
    } else {
      rule = cRule;
      writeOriginRule = true;
    }
  }

  const mapping: TwoWayMapping = {
    aId: a.master.id,
    bId: b.master.id,
    origin,
    baseline: base.master,
  };
  const asSide = (s: SeriesSide): SideEvent => ({
    event: s.master,
    protectedMeeting: s.protectedMeeting,
    isCopy: false,
  });
  const upd = mergePair(mapping, asSide(a), asSide(b), options);
  const writeOrigin: SeriesWrite = {
    master: upd ? (origin === "a" ? upd.writeA : upd.writeB) : false,
    rule: writeOriginRule,
  };
  const writeCopy: SeriesWrite = {
    master: upd ? (origin === "a" ? upd.writeB : upd.writeA) : false,
    rule: writeCopyRule,
  };
  if (upd) conflicts.push(...upd.conflicts);

  return {
    kind: "merge",
    baseline: {
      master: upd?.merged ?? base.master,
      rule,
      seen: { a: seenKey(a.rule), b: seenKey(b.rule) },
      timeZone: o.timeZone ?? base.timeZone,
    },
    writeA: origin === "a" ? writeOrigin : writeCopy,
    writeB: origin === "a" ? writeCopy : writeOrigin,
    conflicts,
  };
}

export interface OccurrenceRow {
  originalStart: string;
  aId: string | null;
  bId: string | null;
  baseline: SyncedFields;
  /** Settled as cancelled: no more actions until it reappears on both sides. */
  cancelled: boolean;
}

export type OccurrenceAction =
  | { kind: "patch"; side: Side; id: string; merged: SyncedFields; originEvent: CalendarEvent }
  /** Propagate only once `verifyId` is confirmed gone on `verifySide` (null: nothing to check). */
  | { kind: "cancel"; side: Side; id: string; verifySide: Side; verifyId: string | null }
  /** Record a cancellation note, no write, once `verifyId` is confirmed gone on `verifySide`. */
  | {
      kind: "settle";
      aId: string;
      bId: string;
      conflict: SeriesConflict;
      verifySide: Side;
      verifyId: string | null;
    }
  | { kind: "conflict"; aId: string; bId: string; conflict: SeriesConflict };

/**
 * Occurrence decisions for one series pair, after master writes and re-listing.
 * Present on both: field merge. Missing on one side after agreement: a cancellation, which wins
 * over an edit on the other side (logged), once the caller verified it gone. Never agreed on, or
 * gone from both: no writes. `noCancels` (a master start or rule was written, keys may have shifted):
 * rows missing on one side stay unchanged.
 */
export function planOccurrences(
  origin: Side,
  rows: OccurrenceRow[],
  aInstances: SideEvent[],
  bInstances: SideEvent[],
  options: CopyOptions,
  protectedSeries: boolean,
  noCancels = false,
): { rows: OccurrenceRow[]; actions: OccurrenceAction[] } {
  const copySide: Side = origin === "a" ? "b" : "a";
  const byKey = (list: SideEvent[]) => new Map(list.map((e) => [occurrenceKey(e.event), e]));
  const aBy = byKey(aInstances);
  const bBy = byKey(bInstances);
  const rowBy = new Map(rows.map((r) => [r.originalStart, r]));
  const keys = new Set([...aBy.keys(), ...bBy.keys(), ...rowBy.keys()]);
  const out: OccurrenceRow[] = [];
  const actions: OccurrenceAction[] = [];
  const stateOf = (e: SideEvent) => syncedFields(e.event, options).start;

  for (const k of keys) {
    const a = aBy.get(k);
    const b = bBy.get(k);
    const row = rowBy.get(k);

    if (a && b) {
      const originNow = origin === "a" ? a : b;
      const copyNow = origin === "a" ? b : a;
      // A pair never agreed on (new series, or shifted by a rule change): the origin is the truth.
      const baseline =
        row && !row.cancelled
          ? row.baseline
          : canonicalFields(
              {
                aId: a.event.id,
                bId: b.event.id,
                origin,
                baseline: syncedFields(originNow.event, options),
              },
              copySide,
              copyNow.event,
              options,
            );
      const upd = mergePair({ aId: a.event.id, bId: b.event.id, origin, baseline }, a, b, options);
      if (upd?.writeA) {
        actions.push({
          kind: "patch",
          side: "a",
          id: a.event.id,
          merged: upd.merged,
          originEvent: originNow.event,
        });
      }
      if (upd?.writeB) {
        actions.push({
          kind: "patch",
          side: "b",
          id: b.event.id,
          merged: upd.merged,
          originEvent: originNow.event,
        });
      }
      for (const c of upd?.conflicts ?? []) {
        actions.push({ kind: "conflict", aId: a.event.id, bId: b.event.id, conflict: c });
      }
      out.push({
        originalStart: k,
        aId: a.event.id,
        bId: b.event.id,
        baseline: upd?.merged ?? baseline,
        cancelled: false,
      });
      continue;
    }

    const present = a ?? b;
    if (!present) continue; // gone from both sides: forget the row
    if (!row) continue; // never agreed on: wait until both sides show it
    if (row.cancelled || noCancels) {
      out.push(row);
      continue;
    }
    const presentSide: Side = a ? "a" : "b";
    const missingSide: Side = a ? "b" : "a";
    const ids = { aId: row.aId ?? present.event.id, bId: row.bId ?? present.event.id };
    const keepPresent = (r: OccurrenceRow): OccurrenceRow => ({
      ...r,
      aId: presentSide === "a" ? present.event.id : null,
      bId: presentSide === "b" ? present.event.id : null,
      cancelled: true,
    });

    if (missingSide === copySide && protectedSeries) {
      // The organizer's occurrence is never written; the copy stays cancelled.
      actions.push({
        kind: "settle",
        ...ids,
        conflict: { field: "cancelled", originValue: stateOf(present), otherValue: "cancelled" },
        verifySide: missingSide,
        verifyId: missingSide === "a" ? row.aId : row.bId,
      });
      out.push(keepPresent(row));
      continue;
    }
    const mapping: TwoWayMapping = { aId: ids.aId, bId: ids.bId, origin, baseline: row.baseline };
    if (changedSinceBaseline(mapping, presentSide, present.event, options)) {
      const presentIsOrigin = presentSide === origin;
      actions.push({
        kind: "conflict",
        ...ids,
        conflict: {
          field: "cancelled",
          originValue: presentIsOrigin ? stateOf(present) : "cancelled",
          otherValue: presentIsOrigin ? "cancelled" : stateOf(present),
        },
      });
    }
    actions.push({
      kind: "cancel",
      side: presentSide,
      id: present.event.id,
      verifySide: missingSide,
      verifyId: missingSide === "a" ? row.aId : row.bId,
    });
    out.push({ ...row, aId: null, bId: null, cancelled: true });
  }
  return { rows: out, actions };
}
