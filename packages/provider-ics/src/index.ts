import {
  type Availability,
  type CalendarEvent,
  type Converted,
  type EventTime,
  expandRule,
  fromRRule,
  isUnsupported,
  ProviderError,
  type RuleWithWeekStart,
} from "@traghetto/core";
import { resolveZone, zoneClock } from "./zone";

/**
 * Reads an iCalendar feed (RFC 5545) into canonical events. Pure: no I/O.
 *
 * Feeds hold the whole published calendar, often years of it, while a run needs a few months: events
 * outside the window are recognized from the raw text and never parsed.
 */

export interface IcsSeries {
  master: CalendarEvent;
  rule: Converted<RuleWithWeekStart>;
  /** IANA zone the series repeats in; absent for all-day series. */
  timeZone?: string;
}

export interface IcsFeed {
  /** Every event in the feed, inside or outside the window. */
  total: number;
  /** Events and occurrences that overlap the window. */
  events: CalendarEvent[];
  /** Start of the last event of the whole feed that does not repeat. */
  lastSingleStart: string | null;
  /** Events left out because they cannot be read faithfully. */
  skipped: { unsupported_recurrence: number; unknown_zone: number };
  /** An event or occurrence by id, wherever it is; "unreadable" when present but left out. */
  find(id: string): CalendarEvent | "unreadable" | null;
  series(uid: string): IcsSeries | null;
}

export interface FeedOptions {
  calendarId: string;
  /** Zone for times without one (the user's). */
  timeZone?: string;
  /** UIDs of copies Traghetto made: marked, so they are never copied again. */
  copyUids?: ReadonlySet<string>;
}

const DAY_MS = 86_400_000;

interface Property {
  value: string;
  params: Record<string, string>;
}
type Properties = Map<string, Property[]>;

/** A boundary: a date, or an instant with the zone it was written in. */
type Point = { date: string } | { instant: number; zone: string };

interface Entry {
  uid: string;
  props: Properties;
  start: Point;
  end: Point;
}

export function readFeed(
  text: string,
  window: { timeMin: string; timeMax: string },
  options: FeedOptions,
): IcsFeed {
  // A download cut short must not look like a calendar whose events were deleted.
  if (
    !/^\uFEFF?\s*BEGIN:VCALENDAR\r?\n/.test(text.slice(0, 200)) ||
    !text.trimEnd().endsWith("END:VCALENDAR")
  ) {
    throw new ProviderError("feed_invalid", "Calendar link: not a complete calendar");
  }

  const clock = zoneClock();
  const min = Date.parse(window.timeMin);
  const max = Date.parse(window.timeMax);
  // Raw dates are local: two days of margin cover every zone.
  const rawMin = compactDate(min - 2 * DAY_MS);
  const rawMax = compactDate(max + 2 * DAY_MS);
  const skipped = { unsupported_recurrence: 0, unknown_zone: 0 };

  // 1. Sort the raw blocks: singles by UID, series and changed occurrences together.
  const singles = new Map<string, string>();
  const groups = new Map<string, { master?: string; changes: string[] }>();
  let total = 0;
  let lastRaw = "";
  let lastBlock: string | undefined;
  for (const block of eventBlocks(text)) {
    total++;
    const uid = rawValue(block, "UID");
    if (!uid) continue;
    const change = block.includes("\nRECURRENCE-ID");
    if (change || /\nR(RULE|DATE)[:;]/.test(block)) {
      let group = groups.get(uid);
      if (!group) groups.set(uid, (group = { changes: [] }));
      if (change) group.changes.push(block);
      else group.master = block;
      continue;
    }
    singles.set(uid, block);
    const start = rawValue(block, "DTSTART") ?? "";
    if (/^\d{8}/.test(start) && start > lastRaw) {
      lastRaw = start;
      lastBlock = block;
    }
  }

  // 2. Parsing helpers.
  const point = (p: Property | undefined): Point | "unknown_zone" | null => {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(p?.value.trim() ?? "");
    if (!p || !m) return null;
    if (m[4] === undefined) return { date: `${m[1]}-${m[2]}-${m[3]}` };
    const local = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4], +m[5]!, +m[6]!);
    const tzid = p.params.TZID;
    const zone = m[7] ? "UTC" : tzid ? resolveZone(tzid) : (options.timeZone ?? "UTC");
    if (!zone) return "unknown_zone";
    return { instant: clock.toInstant(local, zone), zone };
  };
  const entry = (block: string): Entry | "unknown_zone" | null => {
    const props = parseProperties(block);
    const uid = props.get("UID")?.[0]?.value.trim();
    const start = point(props.get("DTSTART")?.[0]);
    if (!uid || !start || start === "unknown_zone") return uid ? start && "unknown_zone" : null;
    const end = point(props.get("DTEND")?.[0]);
    if (end === "unknown_zone") return end;
    return {
      uid,
      props,
      start,
      end: end && "date" in end === "date" in start ? end : defaultEnd(start, props),
    };
  };
  const toEvent = (e: Entry, extra: Partial<CalendarEvent> = {}): CalendarEvent => {
    const text = (name: string) => unescapeText(e.props.get(name)?.[0]?.value ?? "");
    const upper = (name: string) => e.props.get(name)?.[0]?.value.trim().toUpperCase() ?? "";
    const visibility = upper("CLASS");
    const location = text("LOCATION");
    return {
      provider: "ics",
      calendarId: options.calendarId,
      id: e.uid,
      iCalUid: e.uid,
      kind: "single",
      subject: text("SUMMARY"),
      ...(location && { location }),
      start: eventTime(e.start),
      end: eventTime(e.end),
      availability:
        AVAILABILITY[upper("X-MICROSOFT-CDO-BUSYSTATUS")] ??
        (upper("TRANSP") === "TRANSPARENT" ? "free" : "busy"),
      visibility:
        visibility === "PRIVATE"
          ? "private"
          : visibility === "CONFIDENTIAL"
            ? "confidential"
            : "default",
      cancelled: upper("STATUS") === "CANCELLED",
      ...(options.copyUids?.has(e.uid) && { copyOf: "feed" }),
      ...extra,
    };
  };

  // 3. Series: one reader per UID, built when needed.
  const readers = new Map<string, SeriesReader | null>();
  const seriesReader = (uid: string): SeriesReader | null => {
    let reader = readers.get(uid);
    if (reader === undefined) {
      const group = groups.get(uid);
      reader = group ? makeSeries(group) : null;
      readers.set(uid, reader);
    }
    return reader;
  };
  interface SeriesReader {
    series: IcsSeries | null;
    /** Why the occurrences cannot be listed. */
    unreadable?: keyof typeof skipped;
    between(from: number, to: number): CalendarEvent[];
    at(key: string): CalendarEvent | null;
  }
  const makeSeries = (group: { master?: string; changes: string[] }): SeriesReader => {
    const nothing = { between: () => [], at: () => null };
    const master = group.master === undefined ? undefined : entry(group.master);
    if (master === null || master === "unknown_zone") {
      return { ...nothing, series: null, unreadable: "unknown_zone" };
    }

    // Changed occurrences, by their original start.
    const changes = new Map<string, CalendarEvent>();
    let unreadableChange = false;
    for (const block of group.changes) {
      const e = entry(block);
      const original = e && e !== "unknown_zone" && point(e.props.get("RECURRENCE-ID")?.[0]);
      if (!e || e === "unknown_zone" || !original || original === "unknown_zone") {
        unreadableChange = true;
        continue;
      }
      const key = pointKey(original);
      changes.set(
        key,
        toEvent(e, {
          id: `${e.uid}/${key}`,
          // Without its series (an invitation to one occurrence) it stands alone.
          ...(master && {
            kind: "exception",
            seriesId: e.uid,
            originalStart: eventTime(original),
          }),
        }),
      );
    }
    if (!master) {
      return {
        series: null,
        ...(unreadableChange && { unreadable: "unknown_zone" }),
        between: (from, to) => [...changes.values()].filter((e) => overlaps(e, from, to)),
        at: (key) => changes.get(key) ?? null,
      };
    }

    const { start } = master;
    const allDay = "date" in start;
    const zone = allDay ? undefined : start.zone;
    const converted = fromRRule(rawLines(master.props, ["RRULE", "RDATE"]));
    const event = toEvent(master, { kind: "series_master" });
    if (isUnsupported(converted)) {
      return {
        ...nothing,
        series: { master: event, rule: converted, ...(zone && { timeZone: zone }) },
        unreadable: "unsupported_recurrence",
      };
    }

    const local = (instant: number) =>
      new Date(zone ? clock.toLocal(instant, zone) : instant).toISOString().slice(0, 19);
    const localStart = allDay ? start.date : local(start.instant);
    const rule = { ...converted.rule };
    // UNTIL is an instant, often on the next UTC day: keep the local day of the last occurrence.
    const until = /UNTIL=(\d{8}T\d{6}Z?)/.exec(master.props.get("RRULE")![0]!.value)?.[1];
    if (until && zone) {
      const p = point({ value: until, params: until.endsWith("Z") ? {} : { TZID: zone } });
      if (p && p !== "unknown_zone" && "instant" in p) {
        const last = local(p.instant);
        const sameDay = last.slice(11) >= localStart.slice(11);
        rule.until = sameDay
          ? last.slice(0, 10)
          : isoDate(Date.parse(`${last.slice(0, 10)}T00:00:00Z`) - DAY_MS);
      }
    }

    const excluded = new Set<string>();
    for (const line of master.props.get("EXDATE") ?? []) {
      for (const value of line.value.split(",")) {
        const p = point({ value, params: line.params });
        if (p && p !== "unknown_zone") excluded.add(pointKey(p));
      }
    }
    const length = pointMs(master.end) - pointMs(start);

    const occurrence = (at: string): CalendarEvent => {
      const p: Point = zone
        ? { instant: clock.toInstant(Date.parse(`${at}Z`), zone), zone }
        : { date: at };
      const end: Point =
        "date" in p
          ? { date: isoDate(Date.parse(p.date) + length) }
          : { instant: p.instant + length, zone: p.zone };
      const time = eventTime(p);
      return {
        ...event,
        id: `${master.uid}/${time.kind === "date" ? time.date : time.dateTime}`,
        kind: "occurrence",
        seriesId: master.uid,
        originalStart: time,
        start: time,
        end: eventTime(end),
      };
    };
    /** Unchanged occurrences that start in [from, to). */
    const regular = (from: number, to: number): CalendarEvent[] =>
      expandRule(
        rule,
        localStart,
        allDay
          ? { from: isoDate(from + DAY_MS - 1), to: isoDate(to + DAY_MS - 1) }
          : { from: local(from), to: local(to) },
      )
        .map(occurrence)
        .filter((e) => {
          const key = e.id.slice(master.uid.length + 1);
          // Some calendars exclude a timed occurrence by its date alone.
          return !changes.has(key) && !excluded.has(key) && !excluded.has(key.slice(0, 10));
        });

    return {
      series: { master: event, rule, ...(zone && { timeZone: zone }) },
      between: (from, to) =>
        [...regular(from - length, to), ...changes.values()].filter((e) => overlaps(e, from, to)),
      at: (key) => {
        const changed = changes.get(key);
        if (changed) return changed;
        const at = Date.parse(key);
        if (Number.isNaN(at)) return null;
        const id = `${master.uid}/${key}`;
        return regular(at, at + 1000).find((e) => e.id === id) ?? null;
      },
    };
  };

  // 4. The window.
  const events: CalendarEvent[] = [];
  for (const block of singles.values()) {
    const start = rawValue(block, "DTSTART") ?? "";
    // A DURATION needs parsing; otherwise the raw dates decide.
    const end = rawValue(block, "DTEND") ?? (block.includes("\nDURATION") ? "9" : start);
    if (start.slice(0, 8) > rawMax || end.slice(0, 8) < rawMin) continue;
    const e = entry(block);
    if (e === "unknown_zone") skipped.unknown_zone++;
    if (!e || e === "unknown_zone") continue;
    const event = toEvent(e);
    if (overlaps(event, min, max)) events.push(event);
  }
  for (const [uid, group] of groups) {
    if (group.master && isOver(group, rawMin)) continue;
    const reader = seriesReader(uid)!;
    if (reader.unreadable) skipped[reader.unreadable]++;
    events.push(...reader.between(min, max));
  }

  const last = lastBlock && entry(lastBlock);
  return {
    total,
    events,
    lastSingleStart:
      last && last !== "unknown_zone"
        ? "date" in last.start
          ? last.start.date
          : isoInstant(last.start.instant)
        : null,
    skipped,
    find(id) {
      const single = singles.get(id);
      if (single !== undefined) {
        const e = entry(single);
        return e && e !== "unknown_zone" ? toEvent(e) : "unreadable";
      }
      const whole = seriesReader(id);
      if (whole) return whole.series && !whole.unreadable ? whole.series.master : "unreadable";
      const slash = id.lastIndexOf("/");
      const reader = slash > 0 ? seriesReader(id.slice(0, slash)) : null;
      if (!reader) return null;
      return reader.at(id.slice(slash + 1)) ?? (reader.unreadable ? "unreadable" : null);
    },
    series: (uid) => seriesReader(uid)?.series ?? null,
  };
}

const AVAILABILITY: Record<string, Availability> = {
  FREE: "free",
  TENTATIVE: "tentative",
  BUSY: "busy",
  OOF: "out_of_office",
  WORKINGELSEWHERE: "working_elsewhere",
};

/** Raw VEVENT blocks, each starting with a line break so every property is preceded by one. */
function* eventBlocks(text: string): Generator<string> {
  let at = 0;
  while ((at = text.indexOf("\nBEGIN:VEVENT", at)) >= 0) {
    const begin = at + "\nBEGIN:VEVENT".length;
    const end = text.indexOf("\nEND:VEVENT", begin);
    if (end < 0) return;
    yield text.slice(begin, end + 1);
    at = end;
  }
}

/** Unfolded value of the first property with this name, without parsing the block. */
function rawValue(block: string, name: string): string | undefined {
  let at = -1;
  while ((at = block.indexOf(`\n${name}`, at + 1)) >= 0) {
    const next = block[at + 1 + name.length];
    if (next !== ":" && next !== ";") continue;
    let end = block.indexOf("\n", at + 1);
    while (end >= 0 && (block[end + 1] === " " || block[end + 1] === "\t")) {
      end = block.indexOf("\n", end + 1);
    }
    const line = unfold(block.slice(at + 1, end < 0 ? undefined : end));
    return parseLine(line)?.[1].value.trim();
  }
  return undefined;
}

const unfold = (s: string) => s.replace(/\r?\n[ \t]/g, "").replace(/\r$/, "");

function parseLine(line: string): [name: string, property: Property] | null {
  // Most properties have no parameters.
  const colon = line.indexOf(":");
  const semicolon = line.indexOf(";");
  if (colon > 0 && (semicolon < 0 || semicolon > colon)) {
    return [line.slice(0, colon).toUpperCase(), { value: line.slice(colon + 1), params: {} }];
  }
  // The value starts at the first colon outside quotes: TZID="tzone://..." holds some.
  const m = /^([^:;]+)((?:;[^=;:]+=(?:"[^"]*"|[^";:]*(?::\/\/[^;:]*)?))*):(.*)$/s.exec(line);
  if (!m) return null;
  const params: Record<string, string> = {};
  for (const [, name, value] of m[2]!.matchAll(/;([^=;:]+)=("[^"]*"|[^;]*)/g)) {
    params[name!.toUpperCase()] = value!;
  }
  return [m[1]!.toUpperCase(), { value: m[3]!, params }];
}

function parseProperties(block: string): Properties {
  const props: Properties = new Map();
  let nested = 0;
  for (const line of block.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    // Alarms have descriptions and durations of their own.
    if (line.startsWith("BEGIN:")) nested++;
    else if (line.startsWith("END:")) nested--;
    else if (nested === 0 && line) {
      const parsed = parseLine(line);
      if (!parsed) continue;
      const list = props.get(parsed[0]);
      if (list) list.push(parsed[1]);
      else props.set(parsed[0], [parsed[1]]);
    }
  }
  return props;
}

const rawLines = (props: Properties, names: string[]) =>
  names.flatMap((n) => (props.get(n) ?? []).map((p) => `${n}:${p.value.trim()}`));

const unescapeText = (s: string) =>
  s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c)).trim();

/** RFC 5545: DURATION, else one day for a date and no length for a time. */
function defaultEnd(start: Point, props: Properties): Point {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    props.get("DURATION")?.[0]?.value.trim() ?? "",
  );
  const n = (i: number) => Number(m?.[i] ?? 0);
  const days = n(1) * 7 + n(2);
  if ("date" in start) {
    return { date: isoDate(Date.parse(start.date) + Math.max(1, days) * DAY_MS) };
  }
  const ms = days * DAY_MS + (n(3) * 3600 + n(4) * 60 + n(5)) * 1000;
  return { instant: start.instant + ms, zone: start.zone };
}

/** A series whose rule and changes all end before the window; undecided ones are read. */
function isOver(group: { master?: string; changes: string[] }, rawMin: string): boolean {
  const until = /UNTIL=(\d{8})/.exec(rawValue(group.master!, "RRULE") ?? "")?.[1];
  if (!until || until >= rawMin) return false;
  const lastsLong = (rawValue(group.master!, "DTEND") ?? "").slice(0, 8) >= rawMin;
  return (
    !lastsLong && group.changes.every((c) => (rawValue(c, "DTEND") ?? "9").slice(0, 8) < rawMin)
  );
}

function overlaps(e: CalendarEvent, from: number, to: number): boolean {
  const start = timeMs(e.start);
  return start < to && (timeMs(e.end) > from || start >= from);
}

const timeMs = (t: EventTime) => Date.parse(t.kind === "date" ? t.date : t.dateTime);
const pointMs = (p: Point) => ("date" in p ? Date.parse(p.date) : p.instant);
const isoInstant = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const compactDate = (ms: number) => isoDate(ms).replaceAll("-", "");
const pointKey = (p: Point) => ("date" in p ? p.date : isoInstant(p.instant));
const eventTime = (p: Point): EventTime =>
  "date" in p
    ? { kind: "date", date: p.date }
    : { kind: "dateTime", dateTime: isoInstant(p.instant), timeZone: "UTC" };
