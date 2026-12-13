import { type CopyEvent, type CopyOptions, privateCopiesOn, toCopy } from "./copy";
import type { CalendarEvent, EventTime } from "./model";

/**
 * Two-way planning (ADR 0009). Pure: no I/O.
 *
 * Each mapped pair has an origin side (where the event was born) and a canonical baseline: the
 * synchronized fields as last agreed, in the origin's view. The other side holds a copy whose
 * subject may carry a prefix/suffix or a privacy placeholder; it is mapped back to canonical form
 * before comparing, and a placeholder subject never counts as a change.
 */

export type Side = "a" | "b";

export interface SyncedFields {
  subject: string;
  /** Start and end as comparable keys: "d:YYYY-MM-DD" or "t:<epoch ms>". */
  start: string;
  end: string;
  free: boolean;
  /** Present only when the profile copies locations. */
  location?: string;
}

export type FieldName = keyof SyncedFields;

export interface TwoWayMapping {
  aId: string;
  bId: string;
  origin: Side;
  baseline: SyncedFields;
}

/** A side's event plus what the planner needs to know about it. */
export interface SideEvent {
  event: CalendarEvent;
  /** A meeting organized by someone else with attendees: never written to. */
  protectedMeeting: boolean;
  /** Set when the event carries this profile's copy marker. */
  isCopy: boolean;
}

export interface FieldConflict {
  field: FieldName;
  originValue: SyncedFields[FieldName];
  otherValue: SyncedFields[FieldName];
}

export interface PairUpdate {
  mapping: TwoWayMapping;
  /** New canonical baseline. */
  merged: SyncedFields;
  writeA: boolean;
  writeB: boolean;
  /** Same-field changes on both sides; resolved for the origin side and logged. */
  conflicts: FieldConflict[];
}

export interface TwoWayPlan {
  /** Unmapped originals on A to copy to B, and vice versa. */
  createOnB: CalendarEvent[];
  createOnA: CalendarEvent[];
  updates: PairUpdate[];
  /** Pairs with an event missing from a side's scan: look it up before deciding. */
  missingA: TwoWayMapping[];
  missingB: TwoWayMapping[];
  unchanged: number;
}

function timeKey(t: EventTime): string {
  return t.kind === "date" ? `d:${t.date}` : `t:${Date.parse(t.dateTime)}`;
}

/** The synchronized fields of an event, in its own side's view. */
export function syncedFields(event: CalendarEvent, options: CopyOptions): SyncedFields {
  return {
    subject: event.subject,
    start: timeKey(event.start),
    end: timeKey(event.end),
    free: event.availability === "free",
    ...(options.copyLocation && { location: event.location ?? "" }),
  };
}

/**
 * Maps a copy's subject back to the origin's view. Returns null when the subject carries no
 * information (privacy placeholder), so it can never overwrite the real subject.
 */
export function canonicalSubject(copySubject: string, options: CopyOptions): string | null {
  let s = copySubject;
  if (options.subjectPrefix && s.startsWith(options.subjectPrefix)) {
    s = s.slice(options.subjectPrefix.length);
  }
  if (options.subjectSuffix && s.endsWith(options.subjectSuffix)) {
    s = s.slice(0, s.length - options.subjectSuffix.length);
  }
  const placeholderInUse =
    options.privateEvents === "busy_placeholder" || options.birthdays === "busy_placeholder";
  if (placeholderInUse && s === options.privatePlaceholder) return null;
  return s;
}

/** The subject the copy side should show for a canonical event. */
export function copySubjectFor(
  origin: CalendarEvent,
  canonical: SyncedFields,
  options: CopyOptions,
) {
  // shortcut: a series master is skipped by toCopy (occurrences mode), but its subject still maps
  // through the prefix/suffix, so it is treated as an occurrence here.
  const r = toCopy({ ...origin, kind: "occurrence", subject: canonical.subject }, options);
  return "copy" in r ? r.copy.subject : canonical.subject;
}

const FIELDS: FieldName[] = ["subject", "start", "end", "free", "location"];

function changed(now: SyncedFields, base: SyncedFields, f: FieldName): boolean {
  return now[f] !== base[f];
}

/** Three-way merge of one pair. Origin wins same-field conflicts (ADR 0009). */
export function mergePair(
  mapping: TwoWayMapping,
  aNow: SideEvent,
  bNow: SideEvent,
  options: CopyOptions,
): PairUpdate | null {
  const originSide = mapping.origin === "a" ? aNow : bNow;
  const copySide = mapping.origin === "a" ? bNow : aNow;
  const base = mapping.baseline;
  const origin = syncedFields(originSide.event, options);
  const copyRaw = syncedFields(copySide.event, options);
  const copySubject = canonicalSubject(copyRaw.subject, options);
  // A placeholder or an unchanged transformed subject means "no subject change on the copy".
  const copy: SyncedFields = { ...copyRaw, subject: copySubject ?? base.subject };

  const merged: SyncedFields = { ...base };
  const conflicts: FieldConflict[] = [];
  for (const f of FIELDS) {
    if (!(f in base) && !(f in origin)) continue;
    const o = changed(origin, base, f);
    const c = changed(copy, base, f);
    if (o && c && origin[f] !== copy[f]) {
      conflicts.push({ field: f, originValue: origin[f], otherValue: copy[f] });
      (merged as Record<FieldName, unknown>)[f] = origin[f];
    } else if (o) {
      (merged as Record<FieldName, unknown>)[f] = origin[f];
    } else if (c) {
      (merged as Record<FieldName, unknown>)[f] = copy[f];
    }
  }

  // A protected meeting is never written: its own fields win everywhere.
  if (originSide.protectedMeeting) Object.assign(merged, origin);
  else if (copySide.protectedMeeting) Object.assign(merged, copy);

  const originNeedsWrite = FIELDS.some((f) => merged[f] !== origin[f]);
  const expectedCopySubject = copySubjectFor(originSide.event, merged, options);
  const copyNeedsWrite =
    copyRaw.subject !== expectedCopySubject ||
    FIELDS.some((f) => f !== "subject" && merged[f] !== copyRaw[f]) ||
    (privateCopiesOn(options, mapping.origin === "a" ? "b" : "a") && !isPrivate(copySide.event));

  if (!originNeedsWrite && !copyNeedsWrite && FIELDS.every((f) => merged[f] === base[f])) {
    return null;
  }
  const writeOrigin = originNeedsWrite && !originSide.protectedMeeting;
  const writeCopy = copyNeedsWrite && !copySide.protectedMeeting;
  return {
    mapping,
    merged,
    writeA: mapping.origin === "a" ? writeOrigin : writeCopy,
    writeB: mapping.origin === "a" ? writeCopy : writeOrigin,
    conflicts,
  };
}

/**
 * Plans a two-way run from complete scans of both windows. Copies of this profile that have no
 * mapping are ignored (never treated as new originals), which prevents loops.
 */
export function planTwoWay(
  aEvents: SideEvent[],
  bEvents: SideEvent[],
  mappings: TwoWayMapping[],
  options: CopyOptions,
): TwoWayPlan {
  const aById = new Map(aEvents.map((e) => [e.event.id, e]));
  const bById = new Map(bEvents.map((e) => [e.event.id, e]));
  const mappedA = new Set(mappings.map((m) => m.aId));
  const mappedB = new Set(mappings.map((m) => m.bId));
  const plan: TwoWayPlan = {
    createOnB: [],
    createOnA: [],
    updates: [],
    missingA: [],
    missingB: [],
    unchanged: 0,
  };

  for (const m of mappings) {
    const a = aById.get(m.aId);
    const b = bById.get(m.bId);
    if (!a) plan.missingA.push(m);
    if (!b) plan.missingB.push(m);
    if (!a || !b) continue;
    const update = mergePair(m, a, b, options);
    if (update) plan.updates.push(update);
    else plan.unchanged++;
  }

  const qualifies = (e: SideEvent) => "copy" in toCopy(e.event, options);
  for (const e of aEvents) {
    if (!mappedA.has(e.event.id) && !e.isCopy && qualifies(e)) plan.createOnB.push(e.event);
  }
  for (const e of bEvents) {
    if (!mappedB.has(e.event.id) && !e.isCopy && qualifies(e)) plan.createOnA.push(e.event);
  }
  return plan;
}

/**
 * A side's event in canonical (origin) form: on the copy side the subject is mapped back, and a
 * placeholder subject keeps the baseline's subject.
 */
export function canonicalFields(
  mapping: TwoWayMapping,
  side: Side,
  event: CalendarEvent,
  options: CopyOptions,
): SyncedFields {
  const f = syncedFields(event, options);
  if (side === mapping.origin) return f;
  return { ...f, subject: canonicalSubject(f.subject, options) ?? mapping.baseline.subject };
}

/** True when a side's event differs from the pair's baseline in any synchronized field. */
export function changedSinceBaseline(
  mapping: TwoWayMapping,
  side: Side,
  event: CalendarEvent,
  options: CopyOptions,
): boolean {
  const c = canonicalFields(mapping, side, event, options);
  return FIELDS.some((f) => c[f] !== mapping.baseline[f]);
}

/** A time key back to an EventTime; timed keys are written as UTC instants in the given zone. */
export function fromKey(key: string, timeZone: string | undefined): EventTime {
  return key.startsWith("d:")
    ? { kind: "date", date: key.slice(2) }
    : {
        kind: "dateTime",
        dateTime: new Date(Number(key.slice(2))).toISOString().replace(".000Z", "Z"),
        timeZone: timeZone ?? "UTC",
      };
}

const isPrivate = (e: CalendarEvent) =>
  e.visibility === "private" || e.visibility === "confidential";

/**
 * Fields to write on one side, in that side's view. Copies on a side with private copies are
 * marked private; the flag is never cleared, since the owner may have set it by hand.
 */
export function sideFields(
  merged: SyncedFields,
  side: "a" | "b",
  originSide: "a" | "b",
  originEvent: CalendarEvent,
  options: CopyOptions,
): Partial<CopyEvent> {
  const isOriginSide = side === originSide;
  return {
    ...(!isOriginSide && privateCopiesOn(options, side) && { private: true }),
    subject: isOriginSide ? merged.subject : copySubjectFor(originEvent, merged, options),
    start: fromKey(merged.start, options.timeZone),
    end: fromKey(merged.end, options.timeZone),
    free: merged.free,
    ...(merged.location !== undefined && { location: merged.location }),
  };
}
