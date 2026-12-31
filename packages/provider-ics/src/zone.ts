import { ianaTimeZone, windowsTimeZone } from "@traghetto/core";
import { blocks } from "./blocks";

/**
 * Local wall clock <-> instant, in milliseconds. Offsets are cached: feeds repeat them a lot.
 *
 * The first use of Intl in a new isolate loads its time zone data, which costs more CPU than
 * reading the whole feed. Feeds define their own zones (VTIMEZONE), so Intl is the fallback.
 */

const formats = new Map<string, Intl.DateTimeFormat | null>();

function format(zone: string): Intl.DateTimeFormat | null {
  let f = formats.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      f = null;
    }
    formats.set(zone, f);
  }
  return f;
}

/** IANA zone for a TZID (IANA or Windows name), or null when unknown. */
export function resolveZone(tzid: string): string | null {
  const name = tzid.replace(/^"|"$/g, "");
  if (/^(utc|gmt|tzone:\/\/microsoft\/utc)$/i.test(name)) return "UTC";
  const windows = ianaTimeZone(name);
  if (windows) return windows;
  // A zone in the table is known to exist: no need to ask Intl.
  return windowsTimeZone(name) !== "UTC" || format(name) ? name : null;
}

const DAY = 86_400_000;
const QUARTER = 900_000;

/** A clock change: once, or every year on the nth weekday of a month. */
interface Change {
  /** Local time of the first one, in the offset before it. */
  first: number;
  before: number;
  after: number;
  yearly?: { month: number; nth: number; weekday: number };
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/**
 * Always read with the runtime's data: no single yearly rule describes them (clocks that follow
 * Ramadan, for example), or their rules changed lately and feeds may still carry the old ones.
 */
const RUNTIME_ONLY = new Set([
  "Africa/Cairo",
  "Africa/Casablanca",
  "Africa/El_Aaiun",
  "America/Edmonton",
  "America/Godthab",
  "America/Inuvik",
  "America/Nuuk",
  "America/Santiago",
  "America/Scoresbysund",
  "America/Vancouver",
  "America/Winnipeg",
  "America/Yellowknife",
  "Asia/Gaza",
  "Asia/Hebron",
  "Asia/Jerusalem",
  "Asia/Tel_Aviv",
  "Canada/Central",
  "Canada/Mountain",
  "Canada/Pacific",
  "Chile/Continental",
  "Egypt",
  "Israel",
]);

/**
 * Zones the feed defines, by IANA name. The destination repeats a series by the zone's real rules,
 * so a definition that may differ from them is left out: the hour would be wrong, and occurrences
 * that do not match would be cancelled.
 */
export function feedZones(text: string): Map<string, Change[]> {
  const zones = new Map<string, Change[]>();
  for (const block of blocks(text, "VTIMEZONE")) {
    const tzid = /^TZID:(.+?)\r?$/m.exec(block)?.[1];
    const zone = tzid && resolveZone(tzid);
    if (!zone || zones.has(zone) || RUNTIME_ONLY.has(zone)) continue;
    const parts = [...blocks(block, "STANDARD"), ...blocks(block, "DAYLIGHT")];
    const changes = parts.map(readChange);
    if (changes.every((c) => c !== null) && isComplete(changes, zone !== tzid)) {
      zones.set(zone, changes);
    }
  }
  return zones;
}

/**
 * True for a yearly pair of clock changes, or for one constant offset. The latter only under a
 * Windows name: under an IANA name, some publishers write just the offset of the moment.
 */
function isComplete(changes: Change[], windowsName: boolean): boolean {
  const [a, b] = changes;
  if (changes.length === 1) return windowsName && a!.before === a!.after;
  return (
    changes.length === 2 &&
    !!a!.yearly &&
    !!b!.yearly &&
    a!.before === b!.after &&
    a!.after === b!.before
  );
}

function readChange(part: string): Change | null {
  const value = (name: string) => new RegExp(`^${name}:(.+?)\\r?$`, "m").exec(part)?.[1];
  const offset = (name: string) => {
    const m = /^([+-])(\d\d)(\d\d)$/.exec(value(name) ?? "");
    return m ? (m[1] === "-" ? -1 : 1) * (+m[2]! * 60 + +m[3]!) * 60_000 : null;
  };
  const d = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(value("DTSTART") ?? "");
  const before = offset("TZOFFSETFROM");
  const after = offset("TZOFFSETTO");
  if (!d || before === null || after === null || /^(RDATE|EXDATE)/m.test(part)) return null;
  const first = Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!, +d[4]!, +d[5]!, +d[6]!);
  const rrule = value("RRULE");
  if (!rrule) return { first, before, after };
  const rule = new Map(rrule.split(";").map((p) => p.split("=") as [string, string]));
  const day = /^(-?[1-4])(SU|MO|TU|WE|TH|FR|SA)$/.exec(rule.get("BYDAY") ?? "");
  const month = Number(rule.get("BYMONTH"));
  const plain = [...rule].every(
    ([k, v]) =>
      k === "BYDAY" ||
      k === "BYMONTH" ||
      (k === "FREQ" && v === "YEARLY") ||
      /^INTERVAL1$/.test(k + v),
  );
  if (!plain || !day || !(month >= 1 && month <= 12)) return null;
  return {
    first,
    before,
    after,
    yearly: { month: month - 1, nth: +day[1]!, weekday: WEEKDAYS.indexOf(day[2]!) },
  };
}

/** Offset at an instant: that of the latest clock change. Null before the first one. */
function offsetFrom(changes: Change[], at: number): number | null {
  let latest = -Infinity;
  let offset: number | null = null;
  const consider = (local: number, c: Change) => {
    const instant = local - c.before;
    if (local >= c.first && instant <= at && instant > latest) {
      latest = instant;
      offset = c.after;
    }
  };
  const year = new Date(at).getUTCFullYear();
  for (const c of changes) {
    if (!c.yearly) consider(c.first, c);
    // The next year too: its first hours can be this year in UTC.
    else for (const y of [year - 1, year, year + 1]) consider(yearlyChange(c, c.yearly, y), c);
  }
  return offset;
}

function yearlyChange(c: Change, { month, nth, weekday }: Change["yearly"] & {}, year: number) {
  const time = ((c.first % DAY) + DAY) % DAY;
  // From the first day of the month, or back from the last one.
  const edge = nth > 0 ? Date.UTC(year, month, 1) : Date.UTC(year, month + 1, 0);
  const away = weekday - new Date(edge).getUTCDay();
  const days = nth > 0 ? ((away + 7) % 7) + (nth - 1) * 7 : -((7 - away) % 7) + (nth + 1) * 7;
  return edge + days * DAY + time;
}

/** Converter for one feed; the cache lives as long as the feed. */
export function zoneClock(defined: ReadonlyMap<string, Change[]> = new Map()) {
  const zones = new Map<string, Map<number, number>>();
  /** Offset at an instant on a quarter hour. Each one is worked out once. */
  const offsetAt = (zone: string, at: number): number => {
    let offsets = zones.get(zone);
    if (!offsets) zones.set(zone, (offsets = new Map()));
    let o = offsets.get(at);
    if (o === undefined) {
      const changes = defined.get(zone);
      o = (changes && offsetFrom(changes, at)) ?? undefined;
      if (o !== undefined) offsets.set(at, o);
    }
    if (o === undefined) {
      const p: Record<string, number> = {};
      for (const { type, value } of format(zone)!.formatToParts(at)) p[type] = Number(value);
      o = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - at;
      offsets.set(at, o);
    }
    return o;
  };
  const offset = (zone: string, instant: number): number => {
    if (zone === "UTC") return 0;
    const day = Math.floor(instant / DAY) * DAY;
    const o = offsetAt(zone, day);
    // Same offset at both ends: no clock change that day. Changes happen on quarter hours.
    if (offsetAt(zone, day + DAY) === o) return o;
    return offsetAt(zone, Math.floor(instant / QUARTER) * QUARTER);
  };
  return {
    /**
     * Around a clock change the offset before it applies (RFC 5545, 3.3.5): a time that does not
     * exist moves forward, and of a time that comes twice this is the first.
     */
    toInstant(local: number, zone: string): number {
      const before = offset(zone, local - DAY);
      const early = local - before;
      const after = offset(zone, early);
      if (after === before) return early;
      const late = local - after;
      return offset(zone, late) === after ? late : early;
    },
    toLocal: (instant: number, zone: string): number => instant + offset(zone, instant),
  };
}
