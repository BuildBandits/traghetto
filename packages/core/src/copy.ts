import type { CalendarEvent, EventTime } from "./model";
import type { RuleWithWeekStart } from "./recurrence";

/** The fields Traghetto writes to a destination copy. Everything else is never written. */
export interface CopyEvent {
  subject: string;
  start: EventTime;
  end: EventTime;
  /** true = shows as free (Google "transparent"). */
  free: boolean;
  description?: string;
  location?: string;
  /** Set on a series master copy (ADR 0010). */
  recurrence?: RuleWithWeekStart;
  /** true = written as private (Graph sensitivity, Google visibility); otherwise normal. */
  private?: boolean;
}

/** Field mapping, privacy and filter options for a one-way profile (ADR 0008). */
export interface CopyOptions {
  copyDescription: boolean;
  copyLocation: boolean;
  /** How private or confidential source events appear in the copy. */
  privateEvents: "busy_placeholder" | "copy_subject" | "skip";
  privatePlaceholder: string;
  /**
   * How Google birthdays appear in the copy. Google marks every birthday private, so they do not
   * follow privateEvents; "busy_placeholder" uses privatePlaceholder as subject.
   */
  birthdays: "skip" | "busy_placeholder" | "copy_subject";
  skipDeclined: boolean;
  skipFree: boolean;
  skipAllDay: boolean;
  subjectPrefix: string;
  subjectSuffix: string;
  propagateDeletes: boolean;
  /** One-way profiles: copy recurring events as real series or as single occurrences (ADR 0010). */
  recurrence: "series" | "occurrences";
  /** Copies written on side A or B are marked private (one-way profiles write only to B). */
  privateCopiesA: boolean;
  privateCopiesB: boolean;
  /** IANA zone written on timed copies (instants are unchanged). Defaults to the source zone. */
  timeZone?: string;
}

/** Conservative defaults for corporate-to-personal sync. */
export const DEFAULT_COPY_OPTIONS: CopyOptions = {
  copyDescription: false,
  copyLocation: false,
  privateEvents: "busy_placeholder",
  privatePlaceholder: "Busy",
  // Off unless the user turns it on: existing profiles stop copying birthdays too.
  birthdays: "skip",
  skipDeclined: true,
  skipFree: false,
  skipAllDay: false,
  subjectPrefix: "",
  subjectSuffix: "",
  propagateDeletes: true,
  privateCopiesA: false,
  privateCopiesB: false,
  // Existing profiles keep occurrences; new profiles are created with "series" (ADR 0010).
  recurrence: "occurrences",
};

export type SkipReason =
  | "cancelled"
  | "declined"
  | "free"
  | "all_day"
  | "private"
  | "birthday"
  | "series_master"
  | "copy"
  /** Calendar links only: repeats in a way, or in a zone, that cannot be read (ADR 0015). */
  | "unsupported_recurrence"
  | "unknown_zone";

/** Applies filters and privacy rules. Returns the copy to write, or why the event is skipped. */
export function toCopy(
  event: CalendarEvent,
  options: CopyOptions,
  dest: "a" | "b" = "b",
): { copy: CopyEvent } | { skip: SkipReason } {
  // Occurrences mode: the series master is represented by its occurrences.
  if (event.kind === "series_master") return { skip: "series_master" };
  // A copy made by any profile is never copied again: two profiles in opposite directions (or a
  // cycle through three calendars) would otherwise copy each other's copies without end.
  if (event.copyOf !== undefined) return { skip: "copy" };
  if (event.cancelled) return { skip: "cancelled" };
  if (options.skipDeclined && event.myResponse === "declined") return { skip: "declined" };
  if (options.skipFree && event.availability === "free") return { skip: "free" };
  if (options.skipAllDay && event.start.kind === "date") return { skip: "all_day" };

  let hide: boolean;
  if (event.birthday) {
    if (options.birthdays === "skip") return { skip: "birthday" };
    hide = options.birthdays === "busy_placeholder";
  } else {
    const isPrivate = event.visibility === "private" || event.visibility === "confidential";
    if (isPrivate && options.privateEvents === "skip") return { skip: "private" };
    hide = isPrivate && options.privateEvents === "busy_placeholder";
  }

  const subject = hide ? options.privatePlaceholder : event.subject;
  return {
    copy: {
      subject: `${options.subjectPrefix}${subject}${options.subjectSuffix}`,
      start: inZone(event.start, options.timeZone),
      end: inZone(event.end, options.timeZone),
      free: event.availability === "free",
      ...(!hide &&
        options.copyDescription &&
        event.description && { description: event.description }),
      ...(!hide && options.copyLocation && event.location && { location: event.location }),
      ...(privateCopiesOn(options, dest) && { private: true }),
    },
  };
}

/** True when copies written on this side are marked private. */
export function privateCopiesOn(options: CopyOptions, side: "a" | "b"): boolean {
  return side === "a" ? options.privateCopiesA : options.privateCopiesB;
}

/** Labels a timed boundary with the display zone; the instant itself does not change. */
function inZone(t: EventTime, timeZone: string | undefined): EventTime {
  return t.kind === "dateTime" && timeZone ? { ...t, timeZone } : t;
}

/** Stable SHA-256 over the copy: identical copies produce identical hashes. */
export async function copyHash(copy: CopyEvent): Promise<string> {
  const canonical = JSON.stringify([
    copy.subject,
    copy.start,
    copy.end,
    copy.free,
    copy.description ?? null,
    copy.location ?? null,
    // Only when set, so copies written before the option existed keep their hash.
    ...(copy.private ? [true] : []),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Outcome of writing a copy to a destination provider. */
export type CopyWriteResult =
  | {
      status: "written";
      id: string;
      /** iCalendar UID the provider gave to a new copy, when it is not derived from the id. */
      iCalUid?: string;
    }
  /** The destination copy was deleted by the user; do not recreate it. */
  | { status: "dest_deleted" }
  /** The id already exists (lost mapping after an earlier create). */
  | { status: "exists"; id: string };
