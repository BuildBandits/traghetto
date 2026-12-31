/**
 * Provider-independent calendar model.
 * Provider adapters convert to and from these types; the sync engine only sees these.
 */

export type ProviderId = "microsoft" | "google";
/** Where events can be read from: an account, or a published calendar link (read-only). */
export type SourceId = ProviderId | "ics";

export interface Calendar {
  provider: SourceId;
  /** Provider calendar identifier, opaque. */
  id: string;
  name: string;
  isPrimary: boolean;
  /** True when the signed-in account can create and modify events in this calendar. */
  canWrite: boolean;
  /** IANA time zone when the provider reports one. */
  timeZone?: string;
}

/**
 * A point in time for an event boundary. All-day events use `date` only (YYYY-MM-DD) and an
 * exclusive end date; timed events use a local `dateTime` plus the IANA zone it was defined in.
 * All-day events are never converted to midnight UTC.
 */
export type EventTime =
  { kind: "date"; date: string } | { kind: "dateTime"; dateTime: string; timeZone: string };

export type Availability = "free" | "busy" | "tentative" | "out_of_office" | "working_elsewhere";
export type Visibility = "default" | "public" | "private" | "confidential";
export type EventKind = "single" | "series_master" | "occurrence" | "exception";

export interface RecurrenceRule {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  /** Weekdays as two-letter codes (MO, TU, ...), with an optional ordinal for monthly rules. */
  byWeekday?: { day: "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"; ordinal?: number }[];
  byMonthDay?: number[];
  byMonth?: number[];
  /** Inclusive end date (YYYY-MM-DD), or an occurrence count, or neither for no end. */
  until?: string;
  count?: number;
}

export interface Person {
  name?: string;
  email?: string;
}

export interface CalendarEvent {
  provider: SourceId;
  calendarId: string;
  /** Provider event identifier, opaque. */
  id: string;
  /** iCalendar UID when available. Not unique per occurrence; never the only identity. */
  iCalUid?: string;
  kind: EventKind;
  /** For occurrences and exceptions: provider id of the series master. */
  seriesId?: string;
  /** For occurrences and exceptions: start of the occurrence in the original series. */
  originalStart?: EventTime;
  subject: string;
  description?: string;
  location?: string;
  /** Join link of an online meeting (Teams, Meet), https only. Read-only: never copied. */
  onlineMeetingUrl?: string;
  start: EventTime;
  end: EventTime;
  availability: Availability;
  visibility: Visibility;
  recurrence?: RecurrenceRule;
  cancelled: boolean;
  /** The calendar owner's own response when the event is a meeting they were invited to. */
  myResponse?: "accepted" | "declined" | "tentative" | "none";
  /** A meeting organized by someone else, with attendees, or a Google birthday: never written. */
  protectedMeeting?: boolean;
  /**
   * A Google birthday (eventType "birthday"), from Google Contacts or added by hand. Google always
   * marks these private, so their visibility says nothing about the user's intent: copies and the
   * e-mail report follow their own birthday option instead.
   */
  birthday?: boolean;
  /** Profile id from the Traghetto copy marker, when the event is one of our copies. */
  copyOf?: string;
  organizer?: Person;
  attendees?: (Person & { response?: "accepted" | "declined" | "tentative" | "none" })[];
  categories?: string[];
  /** Minutes before start, empty for none, undefined when the provider default applies. */
  reminders?: number[];
  createdAt?: string;
  modifiedAt?: string;
  /** Provider revision (ETag / changeKey) for conditional updates. */
  revision?: string;
}

export type CalendarEventPatch = Partial<
  Omit<CalendarEvent, "provider" | "calendarId" | "id" | "kind" | "seriesId" | "revision">
>;
