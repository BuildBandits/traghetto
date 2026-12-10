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
 * UTC instant of local midnight of `date` in `timeZone`.
 * shortcut: assumes local midnight exists; zones whose DST change skips 00:00 can be off by the
 * jump, upgrade if users in such zones report wrong windows.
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

export interface ReportEvent {
  event: CalendarEvent;
  calendarName: string;
}

export interface ReportStatus {
  profileIssues: { name: string; reason: "error" | "reauth_required" | "paused" }[];
  unreadableCalendars: string[];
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
    conflicts: (n: number) => `${n} new conflict${n === 1 ? "" : "s"} since the last report.`,
    open: "Open Traghetto",
    footer: "You get this e-mail because you turned the report on. Turn it off in Settings.",
    locale: "en-GB",
  },
  it: {
    subjectDaily: "Traghetto: i tuoi appuntamenti di oggi e domani",
    subjectWeekly: "Traghetto: i tuoi appuntamenti della settimana",
    allDay: "Tutto il giorno",
    busy: "Occupato",
    none: "Nessun appuntamento.",
    status: "Stato della sync",
    allGood: "Tutti i profili funzionano.",
    issue: { error: "ha errori", reauth_required: "va ricollegato", paused: "è in pausa" },
    unreadable: "Non inclusi (non leggibili):",
    conflicts: (n: number) =>
      `${n} ${n === 1 ? "nuovo conflitto" : "nuovi conflitti"} dall'ultimo report.`,
    open: "Apri Traghetto",
    footer: "Ricevi questa e-mail perché hai attivato il report. Lo disattivi nelle Impostazioni.",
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

// shortcut: timed events are shown on their start day only; events that started before the window
// or span midnight are not shown on later days, upgrade if users ask.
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
    const hidden = e.visibility === "private" || e.visibility === "confidential";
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
      const day = localParts(Date.parse(e.start.dateTime), input.timeZone).date;
      if (!days.includes(day)) continue;
      lines.push({
        day,
        sort: e.start.dateTime,
        time: `${hm(e.start.dateTime)}–${hm(e.end.dateTime)}`,
        ...common,
      });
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
    ...(input.status.newConflicts ? [t.conflicts(input.status.newConflicts)] : []),
  ];
  if (statusLines.length === 0) statusLines.push(t.allGood);

  const text: string[] = [];
  const html: string[] = [
    '<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:640px">',
  ];
  if (lines.length === 0) {
    text.push(t.none, "");
    html.push(`<p>${escapeHtml(t.none)}</p>`);
  }
  for (const day of days) {
    const ofDay = lines.filter((l) => l.day === day);
    if (ofDay.length === 0) continue;
    text.push(dayTitle(day));
    html.push(`<h3 style="margin:16px 0 4px">${escapeHtml(dayTitle(day))}</h3>`);
    html.push('<table cellpadding="4" style="border-collapse:collapse">');
    for (const l of ofDay) {
      text.push(
        `  ${l.time}  ${[l.title, l.location, l.calendar].filter(Boolean).join(" · ")}`,
        ...(l.link ? [`    ${l.link}`] : []),
      );
      html.push(
        `<tr><td style="white-space:nowrap;vertical-align:top;color:#555">${escapeHtml(l.time)}</td>` +
          `<td><strong>${escapeHtml(l.title)}</strong>` +
          (l.location ? ` · ${escapeHtml(l.location)}` : "") +
          ` <span style="color:#555">· ${escapeHtml(l.calendar)}</span>` +
          (l.link ? `<br><a href="${escapeHtml(l.link)}">${escapeHtml(l.link)}</a>` : "") +
          "</td></tr>",
      );
    }
    text.push("");
    html.push("</table>");
  }
  text.push(t.status, ...statusLines.map((s) => `- ${s}`), "");
  if (input.appUrl) text.push(`${t.open}: ${input.appUrl}`, "");
  text.push(t.footer);
  html.push(
    `<h3 style="margin:24px 0 4px">${escapeHtml(t.status)}</h3><ul>`,
    ...statusLines.map((s) => `<li>${escapeHtml(s)}</li>`),
    "</ul>",
    ...(input.appUrl
      ? [`<p><a href="${escapeHtml(input.appUrl)}">${escapeHtml(t.open)}</a></p>`]
      : []),
    `<p style="color:#777;font-size:12px">${escapeHtml(t.footer)}</p></div>`,
  );
  return {
    subject: input.frequency === "daily" ? t.subjectDaily : t.subjectWeekly,
    text: text.join("\n"),
    html: html.join("\n"),
  };
}
