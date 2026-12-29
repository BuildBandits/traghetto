import { ianaTimeZone } from "@traghetto/core";

/** Local wall clock <-> instant, in milliseconds. Offsets are cached: feeds repeat them a lot. */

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
  return format(name) ? name : null;
}

const DAY = 86_400_000;
const QUARTER = 900_000;

/** Converter for one feed; the cache lives as long as the feed. */
export function zoneClock() {
  const zones = new Map<string, Map<number, number>>();
  /** Offset at an instant on a quarter hour. Formatting is slow, so each one is asked once. */
  const offsetAt = (zone: string, at: number): number => {
    let offsets = zones.get(zone);
    if (!offsets) zones.set(zone, (offsets = new Map()));
    let o = offsets.get(at);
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
    toInstant(local: number, zone: string): number {
      const guess = local - offset(zone, local);
      return local - offset(zone, guess);
    },
    toLocal: (instant: number, zone: string): number => instant + offset(zone, instant),
  };
}
