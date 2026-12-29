import type {
  CalendarEvent,
  Converted,
  RuleWithWeekStart,
  CopyEvent,
  CopyWriteResult,
  ProviderContext,
  ProviderId,
} from "@traghetto/core";
import type { IcsFeed } from "@traghetto/provider-ics";
import {
  createGoogleCopy,
  deleteGoogleCopy,
  getGoogleSeries,
  getGoogleSourceEvent,
  listGoogleInstances,
  googleCopyId,
  googleCopyStatus,
  listGoogleEventIdsPage,
  listGoogleSourcePage,
  patchGoogleCopy,
  patchGoogleFields,
} from "@traghetto/provider-google";
import {
  createMicrosoftCopy,
  deleteMicrosoftCopy,
  getMicrosoftEvent,
  getMicrosoftSeries,
  listMicrosoftInstances,
  listMicrosoftEventIdsPage,
  listMicrosoftEventsPage,
  microsoftCopyStatus,
  patchMicrosoftCopy,
  patchMicrosoftFields,
} from "@traghetto/provider-microsoft";

type Window = { timeMin: string; timeMax: string };

export interface SeriesMaster {
  master: CalendarEvent;
  rule: Converted<RuleWithWeekStart>;
  timeZone?: string;
}

/** Reads the source side of a profile. */
export interface SourceAdapter {
  /** The whole calendar, for a calendar link: its rules for missing events differ (ADR 0015). */
  feed?: IcsFeed;
  list(window: Window, page?: string): Promise<{ events: CalendarEvent[]; next?: string }>;
  /** Null when the event no longer exists. */
  get(id: string): Promise<CalendarEvent | null>;
  /** A series master with its converted rule; null when the series no longer exists. */
  getSeries(masterId: string): Promise<SeriesMaster | null>;
}

/** Writes copies on the destination side. Never touches events it is not given ids for. */
export interface DestAdapter {
  create(sourceEventId: string, copy: CopyEvent): Promise<CopyWriteResult>;
  patch(id: string, copy: CopyEvent): Promise<CopyWriteResult>;
  delete(id: string): Promise<void>;
  status(id: string): Promise<"active" | "cancelled" | "missing">;
  /** Occurrences of a copied series in a window. */
  listInstances(masterId: string, window: Window): Promise<CalendarEvent[]>;
  /** Updates only the given synchronized fields (two-way writes, also to originals). */
  patchFields(id: string, fields: Partial<CopyEvent>): Promise<CopyWriteResult>;
  /** Ids of the events currently present in the destination window (one page). */
  listIds(window: Window, page?: string): Promise<{ ids: string[]; next?: string }>;
  /** Brings back a copy the user deleted; returns its (possibly new) id. */
  recreate(oldId: string, sourceEventId: string, copy: CopyEvent, attempt: string): Promise<string>;
}

export function sourceAdapter(
  provider: ProviderId,
  ctx: ProviderContext,
  calendarId: string,
): SourceAdapter {
  if (provider === "microsoft") {
    return {
      async list(window, page) {
        const r = await listMicrosoftEventsPage(ctx, calendarId, window, page);
        return { events: r.events, ...(r.nextPageUrl && { next: r.nextPageUrl }) };
      },
      get: (id) => getMicrosoftEvent(ctx, calendarId, id),
      getSeries: (id) => getMicrosoftSeries(ctx, calendarId, id),
    };
  }
  return {
    async list(window, page) {
      const r = await listGoogleSourcePage(ctx, calendarId, window, page);
      return { events: r.events, ...(r.nextPageToken && { next: r.nextPageToken }) };
    },
    get: (id) => getGoogleSourceEvent(ctx, calendarId, id),
    getSeries: (id) => getGoogleSeries(ctx, calendarId, id),
  };
}

export function destAdapter(
  provider: ProviderId,
  ctx: ProviderContext,
  calendarId: string,
  profileId: string,
  timeZone: string | undefined,
  /** Told the iCalendar UID of each new Microsoft copy. */
  onCopyUid?: (uid: string) => Promise<void>,
): DestAdapter {
  if (provider === "google") {
    return {
      async create(sourceEventId, copy) {
        const id = await googleCopyId(profileId, sourceEventId);
        return createGoogleCopy(ctx, calendarId, id, copy, { profileId, sourceEventId });
      },
      patch: (id, copy) => patchGoogleCopy(ctx, calendarId, id, copy),
      patchFields: (id, fields) => patchGoogleFields(ctx, calendarId, id, fields),
      delete: (id) => deleteGoogleCopy(ctx, calendarId, id),
      status: (id) => googleCopyStatus(ctx, calendarId, id),
      listInstances: (id, window) => listGoogleInstances(ctx, calendarId, id, window),
      async listIds(window, page) {
        const r = await listGoogleEventIdsPage(ctx, calendarId, window, page);
        return { ids: r.ids, ...(r.nextPageToken && { next: r.nextPageToken }) };
      },
      async recreate(oldId, sourceEventId, copy, attempt) {
        const restored = await patchGoogleCopy(ctx, calendarId, oldId, copy, { restore: true });
        if (restored.status === "written") return oldId;
        // Purged for good: a fresh deterministic id for this attempt.
        const id = await googleCopyId(profileId, `${sourceEventId}#${attempt}`);
        const r = await createGoogleCopy(ctx, calendarId, id, copy, { profileId, sourceEventId });
        return r.status === "dest_deleted" ? id : r.id;
      },
    };
  }
  const createMicrosoft = async (
    copy: CopyEvent,
    ref: { profileId: string; sourceEventId: string; attempt?: string },
  ) => {
    const r = await createMicrosoftCopy(ctx, calendarId, copy, ref, timeZone);
    if (r.status === "written" && r.iCalUid) await onCopyUid?.(r.iCalUid);
    return r;
  };
  return {
    create: (sourceEventId, copy) => createMicrosoft(copy, { profileId, sourceEventId }),
    patch: (id, copy) => patchMicrosoftCopy(ctx, calendarId, id, copy, timeZone),
    patchFields: (id, fields) => patchMicrosoftFields(ctx, calendarId, id, fields, timeZone),
    delete: (id) => deleteMicrosoftCopy(ctx, calendarId, id),
    status: (id) => microsoftCopyStatus(ctx, calendarId, id),
    listInstances: (id, window) => listMicrosoftInstances(ctx, calendarId, id, window),
    async listIds(window, page) {
      const r = await listMicrosoftEventIdsPage(ctx, calendarId, window, page);
      return { ids: r.ids, ...(r.nextPageUrl && { next: r.nextPageUrl }) };
    },
    async recreate(oldId, sourceEventId, copy, attempt) {
      const patched = await patchMicrosoftCopy(ctx, calendarId, oldId, copy, timeZone);
      if (patched.status === "written") return oldId;
      const r = await createMicrosoft(copy, { profileId, sourceEventId, attempt });
      if (r.status === "dest_deleted") throw new Error("Unexpected create result");
      return r.id;
    },
  };
}
