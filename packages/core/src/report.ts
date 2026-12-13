import type { CalendarEvent } from "./model";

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

/**
 * UTC instant where `date` begins in `timeZone`: local midnight, or the end of the DST jump on
 * days where the clocks skip 00:00 (for example 00:00 to 01:00).
 */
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
  if (localParts(t, timeZone).date !== date || localParts(t - 60_000, timeZone).date === date) {
    // Midnight does not exist that day: the first quarter hour already on `date` (offsets reach
    // ±14 hours, hence the range).
    // Transitions fall on quarter hours in every zone.
    for (let x = guess - 15 * 3_600_000; x <= guess + 15 * 3_600_000; x += 15 * 60_000) {
      if (localParts(x, timeZone).date === date) return new Date(x).toISOString();
    }
  }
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

const QUARTER_HOUR = 15 * 60_000;

/**
 * First quarter-hour from `now` at which the report is due: the local hour it starts, unless it
 * is due already (then the next tick sends it). Null if nothing is due within eight days.
 * Quarter hours cover zones with :30 and :45 offsets.
 */
export function nextReportAt(r: ReportSchedule, timeZone: string, now: number): number | null {
  if (dueReportPeriod(r, timeZone, now)) return now;
  const start = Math.ceil(now / QUARTER_HOUR) * QUARTER_HOUR;
  for (let t = start; t < now + 8 * 86_400_000; t += QUARTER_HOUR) {
    if (dueReportPeriod(r, timeZone, t)) return t;
  }
  return null;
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

export interface ReportEvent {
  event: CalendarEvent;
  calendarName: string;
}

export interface ReportStatus {
  profileIssues: { name: string; reason: "error" | "reauth_required" | "paused" }[];
  unreadableCalendars: string[];
  /** Read only in part: more events than the report reads per calendar. */
  incompleteCalendars?: string[];
  newConflicts: number;
}

const TEXT = {
  en: {
    subjectDaily: "Traghetto: your appointments for today and tomorrow",
    subjectWeekly: "Traghetto: your appointments for the week",
    allDay: "All day",
    busy: "Busy",
    none: "No appointments.",
    status: "Sync status",
    allGood: "All profiles are running.",
    issue: { error: "has errors", reauth_required: "needs a reconnect", paused: "is paused" },
    unreadable: "Not included (could not be read):",
    incomplete: "Possibly incomplete (too many events to read):",
    conflicts: (n: number) => `${n} new conflict${n === 1 ? "" : "s"} since the last report.`,
    open: "Open Traghetto",
    headDaily: "Your appointments for today and tomorrow",
    headWeekly: "Your appointments for the week",
    footer: [
      "You get this e-mail because you turned the report on. Turn it off on the ",
      "Report",
      " page.",
    ],
    locale: "en-GB",
  },
  it: {
    subjectDaily: "Traghetto: i tuoi appuntamenti di oggi e domani",
    subjectWeekly: "Traghetto: i tuoi appuntamenti della settimana",
    allDay: "Tutto il giorno",
    busy: "Occupato",
    none: "Nessun appuntamento.",
    status: "Stato della sincronizzazione",
    allGood: "Tutti i profili funzionano.",
    issue: { error: "ha errori", reauth_required: "va ricollegato", paused: "è in pausa" },
    unreadable: "Non inclusi (non leggibili):",
    incomplete: "Forse incompleti (troppi eventi da leggere):",
    conflicts: (n: number) =>
      `${n} ${n === 1 ? "nuovo conflitto" : "nuovi conflitti"} dall'ultimo report.`,
    open: "Apri Traghetto",
    headDaily: "I tuoi appuntamenti di oggi e domani",
    headWeekly: "I tuoi appuntamenti della settimana",
    footer: [
      "Ricevi questa e-mail perché hai attivato il report. Lo disattivi nella pagina ",
      "Report",
      ".",
    ],
    locale: "it-IT",
  },
} as const;

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

interface Line {
  day: string;
  sort: string;
  time: string;
  title: string;
  location?: string;
  link?: string;
  calendar: string;
}

export function composeReport(input: {
  frequency: "daily" | "weekly";
  period: string;
  timeZone: string;
  language: "en" | "it";
  appUrl: string;
  events: ReportEvent[];
  status: ReportStatus;
}): { subject: string; text: string; html: string } {
  const t = TEXT[input.language];
  const { days } = reportWindow(input.frequency, input.period, input.timeZone);
  // Local midnights of every window day plus the day after: the bounds of each day.
  const starts = [...days, addDays(days.at(-1)!, 1)].map((d) =>
    zonedMidnightUtc(d, input.timeZone),
  );
  const hm = (iso: string) =>
    new Intl.DateTimeFormat(t.locale, {
      timeZone: input.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));

  const lines: Line[] = [];
  for (const { event: e, calendarName } of input.events) {
    if (e.cancelled || e.copyOf !== undefined) continue;
    // Google marks every birthday private: the report includes them only when asked, with the title.
    const hidden = !e.birthday && (e.visibility === "private" || e.visibility === "confidential");
    const common = {
      title: hidden ? t.busy : e.subject || "—",
      ...(!hidden && e.location && { location: e.location }),
      ...(!hidden && e.onlineMeetingUrl && { link: e.onlineMeetingUrl }),
      calendar: calendarName,
    };
    if (e.start.kind === "date" && e.end.kind === "date") {
      // Exclusive end date: one line per covered day inside the window.
      for (const day of days) {
        if (day >= e.start.date && day < e.end.date) {
          lines.push({ day, sort: "", time: t.allDay, ...common });
        }
      }
    } else if (e.start.kind === "dateTime" && e.end.kind === "dateTime") {
      // One line per window day the event overlaps: it may start before the window or span
      // midnight. Continuation lines sort with the day's all-day events.
      const start = Date.parse(e.start.dateTime);
      const end = Date.parse(e.end.dateTime);
      for (const [i, day] of days.entries()) {
        const dayStart = Date.parse(starts[i]!);
        const dayEnd = Date.parse(starts[i + 1]!);
        if (!(start < dayEnd && (end > dayStart || (start === end && start >= dayStart)))) continue;
        const fromHere = start >= dayStart;
        const endsHere = end <= dayEnd;
        lines.push({
          day,
          sort: fromHere ? e.start.dateTime : "",
          time: fromHere
            ? endsHere
              ? `${hm(e.start.dateTime)}–${hm(e.end.dateTime)}`
              : `${hm(e.start.dateTime)} →`
            : endsHere
              ? `→ ${hm(e.end.dateTime)}`
              : t.allDay,
          ...common,
        });
      }
    }
  }
  // Instants, not strings: Google keeps the zone offset, Microsoft sends UTC. All-day lines first.
  const instant = (l: Line) => (l.sort ? Date.parse(l.sort) : Number.MIN_SAFE_INTEGER);
  lines.sort((a, b) => a.day.localeCompare(b.day) || instant(a) - instant(b));

  const dayTitle = (day: string) =>
    new Intl.DateTimeFormat(t.locale, {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(new Date(`${day}T12:00:00Z`));

  const statusLines: string[] = [
    ...input.status.profileIssues.map((p) => `${p.name} ${t.issue[p.reason]}`),
    ...(input.status.unreadableCalendars.length
      ? [`${t.unreadable} ${input.status.unreadableCalendars.join(", ")}`]
      : []),
    ...(input.status.incompleteCalendars?.length
      ? [`${t.incomplete} ${input.status.incompleteCalendars.join(", ")}`]
      : []),
    ...(input.status.newConflicts ? [t.conflicts(input.status.newConflicts)] : []),
  ];
  if (statusLines.length === 0) statusLines.push(t.allGood);

  const BLUE = "#064bc5";
  // A loop, not /\/+$/: that regex is quadratic on long runs of "/" (CodeQL js/polynomial-redos).
  let app = input.appUrl;
  while (app.endsWith("/")) app = app.slice(0, -1);
  const [footStart, footLink, footEnd] = t.footer;
  const text: string[] = [];
  const html: string[] = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;max-width:640px">',
    '<table width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #e3e8f0"><tr>',
    '<td style="padding:4px 0 12px">' +
      // Remote image: mail clients may hold it until the reader allows images; the name still shows.
      (app
        ? `<img src="${escapeHtml(app)}/icon-192.png" width="32" height="32" alt="" style="vertical-align:middle;border-radius:7px"> `
        : "") +
      `<span style="vertical-align:middle;color:${BLUE};font-size:19px;font-weight:bold">Traghetto</span></td>`,
    `<td align="right" style="padding:4px 0 12px;color:#666;font-size:13px">${escapeHtml(
      input.frequency === "daily" ? t.headDaily : t.headWeekly,
    )}</td></tr></table>`,
  ];
  if (lines.length === 0) {
    text.push(t.none, "");
    html.push(`<p style="margin:18px 0 0">${escapeHtml(t.none)}</p>`);
  }
  for (const day of days) {
    const ofDay = lines.filter((l) => l.day === day);
    if (ofDay.length === 0) continue;
    text.push(dayTitle(day));
    html.push(
      `<div style="margin:18px 0 0;border-left:3px solid ${BLUE};padding-left:12px">`,
      `<div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${BLUE};font-weight:bold">${escapeHtml(dayTitle(day))}</div>`,
    );
    for (const l of ofDay) {
      text.push(
        `  ${l.time}  ${[l.title, l.location, l.calendar].filter(Boolean).join(" · ")}`,
        ...(l.link ? [`    ${l.link}`] : []),
      );
      html.push(
        '<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px"><tr>' +
          `<td width="110" style="vertical-align:top;color:#555;font-size:13px;white-space:nowrap">${escapeHtml(l.time)}</td>` +
          `<td style="vertical-align:top"><div style="font-weight:bold">${escapeHtml(l.title)}</div>` +
          `<div style="color:#666;font-size:12px">${escapeHtml([l.location, l.calendar].filter(Boolean).join(" · "))}</div>` +
          (l.link
            ? `<div style="font-size:12px"><a href="${escapeHtml(l.link)}">${escapeHtml(l.link)}</a></div>`
            : "") +
          "</td></tr></table>",
      );
    }
    text.push("");
    html.push("</div>");
  }
  const allGood = statusLines.length === 1 && statusLines[0] === t.allGood;
  text.push(t.status, ...statusLines.map((s) => `- ${s}`), "");
  if (app) text.push(`${t.open}: ${app}`, "");
  text.push(`${footStart}${footLink}${footEnd}` + (app ? ` ${app}/report` : ""));
  html.push(
    `<div style="margin-top:24px;font-weight:bold">${escapeHtml(t.status)}</div>`,
    `<div style="margin-top:6px;padding:10px 12px;border-radius:8px;background:${allGood ? "#e7f6ec;color:#17663a" : "#fff4e0;color:#8a5300"}">` +
      statusLines.map((s) => escapeHtml(s)).join("<br>") +
      "</div>",
    ...(app
      ? [
          `<p style="margin:20px 0"><a href="${escapeHtml(app)}" style="display:inline-block;background:${BLUE};color:#fff;text-decoration:none;font-weight:bold;padding:9px 16px;border-radius:8px">${escapeHtml(t.open)}</a></p>`,
        ]
      : []),
    `<p style="color:#888;font-size:12px">${escapeHtml(footStart)}` +
      (app
        ? `<a href="${escapeHtml(app)}/report" style="color:#888">${escapeHtml(footLink)}</a>`
        : escapeHtml(footLink)) +
      `${escapeHtml(footEnd)}</p></div>`,
  );
  return {
    subject: input.frequency === "daily" ? t.subjectDaily : t.subjectWeekly,
    text: text.join("\n"),
    html: html.join("\n"),
  };
}
