// Scheduling and composition of the periodic e-mail report (ADR 0014). No I/O.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Local calendar date, hour and ISO weekday (1 = Monday) of an instant in a zone. */
export function localParts(now: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    weekday: WEEKDAYS.indexOf(parts.weekday!) + 1,
  };
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** UTC instant of local midnight of `date` in `timeZone`. */
export function zonedMidnightUtc(date: string, timeZone: string): string {
  const guess = Date.parse(`${date}T00:00:00Z`);
  // Offset of the zone at an instant (local wall clock minus UTC), minutes included for zones
  // like Asia/Kolkata (+05:30). One correction step covers DST days (midnight exists).
  const wall = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const offset = (t: number) => {
    const p = Object.fromEntries(wall.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - t;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t).toISOString();
}

export interface ReportSchedule {
  frequency: "daily" | "weekly";
  weekday: number | null;
  hour: number;
  lastSentPeriod: string | null;
}

/** The period (local date) to send now, or null when nothing is due. */
export function dueReportPeriod(r: ReportSchedule, timeZone: string, now: number): string | null {
  const p = localParts(now, timeZone);
  if (p.hour < r.hour) return null;
  if (r.frequency === "weekly" && p.weekday !== r.weekday) return null;
  return r.lastSentPeriod === p.date ? null : p.date;
}

/** Days covered by a report: today + tomorrow (daily) or seven days (weekly). */
export function reportWindow(frequency: "daily" | "weekly", period: string, timeZone: string) {
  const count = frequency === "daily" ? 2 : 7;
  const days = Array.from({ length: count }, (_, i) => addDays(period, i));
  return {
    timeMin: zonedMidnightUtc(period, timeZone),
    timeMax: zonedMidnightUtc(addDays(period, count), timeZone),
    days,
  };
}
