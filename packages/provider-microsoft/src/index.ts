import {
  type AccessLevel,
  type Calendar,
  type CalendarEvent,
  type CopyEvent,
  type CopyWriteResult,
  type EventTime,
  fromGraphRecurrence,
  type GraphRecurrence,
  type RuleWithWeekStart,
  toGraphRecurrence,
  type Converted,
  checkIdTokenClaims,
  type OAuthAdapter,
  type ProviderContext,
  ProviderError,
  providerErrorFromResponse,
  requestToken,
} from "@traghetto/core";
import { decodeJwtPayload, sha256Hex } from "@traghetto/security";
import { ianaTimeZone, windowsTimeZone } from "@traghetto/core";

export { ianaTimeZone, windowsTimeZone } from "@traghetto/core";

// Default: multi-tenant endpoint (work and school accounts plus personal Microsoft accounts).
// With a tenant ID, the single-tenant endpoint is used and only that directory can sign in.
const authority = (tenantId?: string) =>
  `https://login.microsoftonline.com/${tenantId ?? "common"}/oauth2/v2.0`;
const GRAPH = "https://graph.microsoft.com/v1.0";
const ISSUER = /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/;

const BASE_SCOPES = ["openid", "profile", "offline_access"];
const CALENDAR_SCOPE: Record<AccessLevel, string> = {
  read: "https://graph.microsoft.com/Calendars.Read",
  readwrite: "https://graph.microsoft.com/Calendars.ReadWrite",
};

export const microsoftOAuth: OAuthAdapter = {
  id: "microsoft",

  scopesFor(access) {
    return [...BASE_SCOPES, CALENDAR_SCOPE[access]];
  },

  authorizationUrl(req) {
    const url = new URL(`${authority(req.client.tenantId)}/authorize`);
    url.search = new URLSearchParams({
      client_id: req.client.clientId,
      response_type: "code",
      response_mode: "query",
      redirect_uri: req.redirectUri,
      scope: this.scopesFor(req.access).join(" "),
      state: req.state,
      nonce: req.nonce,
      code_challenge: req.codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return url.toString();
  },

  exchangeCode(fetchFn, client, code, codeVerifier, redirectUri) {
    return requestToken(
      fetchFn,
      `${authority(client.tenantId)}/token`,
      {
        grant_type: "authorization_code",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      },
      Date.now(),
    );
  },

  // Microsoft rotates refresh tokens: the caller must persist the returned one.
  refresh(fetchFn, client, refreshToken) {
    return requestToken(
      fetchFn,
      `${authority(client.tenantId)}/token`,
      {
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: refreshToken,
      },
      Date.now(),
    );
  },

  identityFromIdToken(idToken, clientId, nonce, now) {
    const claims = decodeJwtPayload(idToken);
    // The v2.0 issuer embeds the tenant id, which must match the token's tid claim.
    checkIdTokenClaims(claims, clientId, nonce, now, (iss, c) => {
      const m = ISSUER.exec(iss);
      return m !== null && m[1] === c.tid;
    });
    if (typeof claims.oid !== "string" || typeof claims.tid !== "string") {
      throw new ProviderError("authorization_denied", "ID token lacks tenant or object id");
    }
    const email =
      typeof claims.email === "string"
        ? claims.email
        : typeof claims.preferred_username === "string"
          ? claims.preferred_username
          : undefined;
    return {
      subject: `${claims.tid}:${claims.oid}`,
      ...(email && { email }),
      ...(typeof claims.name === "string" && { displayName: claims.name }),
    };
  },
};

interface GraphCalendar {
  id: string;
  name: string;
  canEdit?: boolean;
  isDefaultCalendar?: boolean;
}

/** Lists the signed-in user's calendars, following @odata.nextLink pages. */
export async function listMicrosoftCalendars(ctx: ProviderContext): Promise<Calendar[]> {
  const calendars: Calendar[] = [];
  let url: string | undefined =
    `${GRAPH}/me/calendars?$select=id,name,canEdit,isDefaultCalendar&$top=100`;
  while (url) {
    // Only follow continuation links that stay on the Graph host (SSRF guard).
    if (!url.startsWith(`${GRAPH}/`)) {
      throw new ProviderError("unexpected_error", "Unexpected Graph continuation URL");
    }
    const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
    if (!res.ok) throw providerErrorFromResponse(res, "Microsoft calendar list");
    const body = (await res.json()) as { value: GraphCalendar[]; "@odata.nextLink"?: string };
    for (const c of body.value) {
      calendars.push({
        provider: "microsoft",
        id: c.id,
        name: c.name,
        isPrimary: c.isDefaultCalendar === true,
        canWrite: c.canEdit === true,
      });
    }
    url = body["@odata.nextLink"];
  }
  return calendars;
}

interface GraphDateTime {
  dateTime: string;
  timeZone: string;
}

interface GraphEvent {
  id: string;
  subject?: string | null;
  start: GraphDateTime;
  end: GraphDateTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: "free" | "tentative" | "busy" | "oof" | "workingElsewhere" | "unknown";
  sensitivity?: "normal" | "personal" | "private" | "confidential";
  type?: "singleInstance" | "occurrence" | "exception" | "seriesMaster";
  seriesMasterId?: string | null;
  location?: { displayName?: string };
  onlineMeeting?: { joinUrl?: string } | null;
  isOrganizer?: boolean;
  originalStart?: string;
  singleValueExtendedProperties?: { id: string; value: string }[];
  iCalUId?: string;
  lastModifiedDateTime?: string;
  changeKey?: string;
  responseStatus?: {
    response?:
      "none" | "organizer" | "tentativelyAccepted" | "accepted" | "declined" | "notResponded";
  };
}

const EVENT_FIELDS =
  "id,subject,start,end,isAllDay,isCancelled,showAs,sensitivity,type,seriesMasterId,iCalUId,lastModifiedDateTime,changeKey,responseStatus,location,isOrganizer,originalStart,onlineMeeting";

// Graph returns date-times without offset in the zone named by the Prefer header; we ask for UTC.
const UTC_HEADERS = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Prefer: 'outlook.timezone="UTC", odata.maxpagesize=100',
});

/** "2026-12-01T09:00:00.0000000" (UTC) -> "2026-12-01T09:00:00Z" */
function utcInstant(dt: string): string {
  return `${dt.replace(/\.\d+$/, "")}Z`;
}

/** Converts a Graph event to the canonical model. All-day events stay date-only. */
export function fromGraphEvent(calendarId: string, e: GraphEvent): CalendarEvent {
  const time = (t: GraphDateTime): EventTime =>
    e.isAllDay
      ? { kind: "date", date: t.dateTime.slice(0, 10) }
      : { kind: "dateTime", dateTime: utcInstant(t.dateTime), timeZone: "UTC" };
  const response = e.responseStatus?.response;
  return {
    provider: "microsoft",
    calendarId,
    id: e.id,
    ...(e.iCalUId && { iCalUid: e.iCalUId }),
    kind:
      e.type === "occurrence"
        ? "occurrence"
        : e.type === "exception"
          ? "exception"
          : e.type === "seriesMaster"
            ? "series_master"
            : "single",
    ...(e.seriesMasterId && { seriesId: e.seriesMasterId }),
    ...(e.originalStart && {
      // All-day: Graph sends local midnight as a UTC instant (Rome: 23:00Z the day before), and
      // originalStartTimeZone says "UTC". An unmoved occurrence's own start is its original date.
      // shortcut: a moved all-day exception rounds to the nearest midnight, wrong for zones at
      // UTC+13/+14 (e.g. New Zealand summer); upgrade by reading the master's recurrenceTimeZone.
      originalStart: e.isAllDay
        ? ({
            kind: "date",
            date:
              e.type === "occurrence"
                ? e.start.dateTime.slice(0, 10)
                : new Date(Date.parse(e.originalStart) + 12 * 3_600_000).toISOString().slice(0, 10),
          } as const)
        : ({
            kind: "dateTime",
            dateTime: new Date(e.originalStart).toISOString().replace(".000Z", "Z"),
            timeZone: "UTC",
          } as const),
    }),
    subject: e.subject ?? "",
    ...(e.location?.displayName && { location: e.location.displayName }),
    ...(e.onlineMeeting?.joinUrl?.startsWith("https://") && {
      onlineMeetingUrl: e.onlineMeeting.joinUrl,
    }),
    // Only meetings have another organizer, so isOrganizer alone avoids fetching attendee lists.
    ...(e.isOrganizer === false && { protectedMeeting: true }),
    ...(e.singleValueExtendedProperties?.[0]?.value && {
      copyOf: e.singleValueExtendedProperties[0].value.split(":")[0],
    }),
    start: time(e.start),
    end: time(e.end),
    availability:
      e.showAs === "free"
        ? "free"
        : e.showAs === "tentative"
          ? "tentative"
          : e.showAs === "oof"
            ? "out_of_office"
            : e.showAs === "workingElsewhere"
              ? "working_elsewhere"
              : "busy",
    visibility:
      e.sensitivity === "private" || e.sensitivity === "personal"
        ? "private"
        : e.sensitivity === "confidential"
          ? "confidential"
          : "default",
    cancelled: e.isCancelled === true,
    ...(response && {
      myResponse:
        response === "declined"
          ? "declined"
          : response === "tentativelyAccepted"
            ? "tentative"
            : response === "accepted" || response === "organizer"
              ? "accepted"
              : "none",
    }),
    ...(e.lastModifiedDateTime && { modifiedAt: e.lastModifiedDateTime }),
    ...(e.changeKey && { revision: e.changeKey }),
  };
}

/**
 * Lists expanded instances (single events, occurrences, exceptions) in a time window.
 * Returns one page; pass `pageUrl` from the previous result to continue.
 */
export async function listMicrosoftEventsPage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageUrl?: string,
): Promise<{ events: CalendarEvent[]; nextPageUrl?: string }> {
  let url = pageUrl;
  if (url === undefined) {
    const u = new URL(`${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView`);
    u.searchParams.set("startDateTime", window.timeMin);
    u.searchParams.set("endDateTime", window.timeMax);
    u.searchParams.set("$select", EVENT_FIELDS);
    u.searchParams.set("$expand", MARKER_EXPAND);
    url = u.toString();
  } else if (!url.startsWith(`${GRAPH}/`)) {
    throw new ProviderError("unexpected_error", "Unexpected Graph continuation URL");
  }
  const res = await ctx.fetch(url, { headers: UTC_HEADERS(ctx.accessToken) });
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event list");
  const body = (await res.json()) as { value: GraphEvent[]; "@odata.nextLink"?: string };
  return {
    events: body.value.map((e) => fromGraphEvent(calendarId, e)),
    ...(body["@odata.nextLink"] && { nextPageUrl: body["@odata.nextLink"] }),
  };
}

/** Fetches one event or occurrence by id. Returns null when it no longer exists. */
export async function getMicrosoftEvent(
  ctx: ProviderContext,
  calendarId: string,
  eventId: string,
): Promise<CalendarEvent | null> {
  const url = new URL(`${GRAPH}/me/events/${encodeURIComponent(eventId)}`);
  url.searchParams.set("$select", EVENT_FIELDS);
  url.searchParams.set("$expand", MARKER_EXPAND);
  const res = await ctx.fetch(url, { headers: UTC_HEADERS(ctx.accessToken) });
  if (res.status === 404) return null;
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event lookup");
  return fromGraphEvent(calendarId, (await res.json()) as GraphEvent);
}

/**
 * Named MAPI property (PS_PUBLIC_STRINGS) marking Traghetto copies with "<profile>:<source>".
 * Lets a retry find a copy whose mapping write was lost.
 */
// "CalendarBridgeSource" is the old project name: existing copies carry it, never rename.
const MARKER_PROPERTY = "String {00020329-0000-0000-C000-000000000046} Name CalendarBridgeSource";
const MARKER_EXPAND = `singleValueExtendedProperties($filter=id eq '${MARKER_PROPERTY}')`;

/** Wall-clock "YYYY-MM-DDTHH:mm:ss" of an instant in an IANA zone. */
export function wallClock(instant: string, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/**
 * Graph dateTimeTimeZone for a copy boundary. Graph documents Windows zone names, so the user's
 * IANA zone is mapped (CLDR); unmapped zones are written in UTC.
 */
function graphTime(t: EventTime, ianaZone: string | undefined) {
  const windows = windowsTimeZone(ianaZone);
  if (t.kind === "date") return { dateTime: `${t.date}T00:00:00`, timeZone: windows };
  const zone = windows === "UTC" ? "UTC" : (ianaZone as string);
  return { dateTime: wallClock(t.dateTime, zone), timeZone: windows };
}

/** Body for create and patch. Never includes attendees or online meeting fields. */
function graphCopyBody(copy: CopyEvent, ianaZone: string | undefined) {
  // All-day boundaries must be midnight in one zone; use the user's zone for both.
  const zone =
    ianaZone ?? (copy.start.kind === "dateTime" ? copy.start.timeZone : undefined) ?? "UTC";
  return {
    subject: copy.subject,
    start: graphTime(copy.start, zone),
    end: graphTime(copy.end, zone),
    isAllDay: copy.start.kind === "date",
    showAs: copy.free ? "free" : "busy",
    sensitivity: copy.private ? "private" : "normal",
    location: { displayName: copy.location ?? "" },
    body: { contentType: "text", content: copy.description ?? "" },
    // No reminders on copies: the source calendar already notifies its owner.
    isReminderOn: false,
    ...(copy.recurrence && { recurrence: graphSeriesRecurrence(copy, ianaZone) }),
  };
}

const calendarEventsUrl = (calendarId: string, eventId?: string) =>
  `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}`;

const jsonHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
});

/** Finds a copy by its marker, for recovery after a lost mapping. */
async function findMicrosoftCopy(
  ctx: ProviderContext,
  calendarId: string,
  marker: string,
): Promise<string | null> {
  const url = new URL(calendarEventsUrl(calendarId));
  url.searchParams.set(
    "$filter",
    `singleValueExtendedProperties/Any(ep: ep/id eq '${MARKER_PROPERTY}' and ep/value eq '${marker.replace(/'/g, "''")}')`,
  );
  url.searchParams.set("$select", "id");
  const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft copy lookup");
  const body = (await res.json()) as { value: { id: string }[] };
  return body.value[0]?.id ?? null;
}

export async function createMicrosoftCopy(
  ctx: ProviderContext,
  calendarId: string,
  copy: CopyEvent,
  ref: { profileId: string; sourceEventId: string; attempt?: string },
  ianaZone: string | undefined,
): Promise<CopyWriteResult> {
  const marker = `${ref.profileId}:${ref.sourceEventId}`;
  // A recreate must not be deduplicated against the deleted original.
  const transactionKey = ref.attempt ? `${marker}#${ref.attempt}` : marker;
  const res = await ctx.fetch(calendarEventsUrl(calendarId), {
    method: "POST",
    headers: jsonHeaders(ctx.accessToken),
    body: JSON.stringify({
      ...graphCopyBody(copy, ianaZone),
      // Lets Graph discard a duplicate POST when a retry follows a lost response.
      transactionId: (await sha256Hex(transactionKey)).slice(0, 32),
      singleValueExtendedProperties: [{ id: MARKER_PROPERTY, value: marker }],
    }),
  });
  if (res.ok) {
    const e = (await res.json()) as { id: string; iCalUId?: string };
    return { status: "written", id: e.id, ...(e.iCalUId && { iCalUid: e.iCalUId }) };
  }
  if (res.status === 409 || res.status === 400) {
    const existing = await findMicrosoftCopy(ctx, calendarId, marker);
    if (existing) return { status: "exists", id: existing };
  }
  throw providerErrorFromResponse(res, "Microsoft event create");
}

export async function patchMicrosoftCopy(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
  copy: CopyEvent,
  ianaZone: string | undefined,
): Promise<CopyWriteResult> {
  const res = await ctx.fetch(calendarEventsUrl(calendarId, id), {
    method: "PATCH",
    headers: jsonHeaders(ctx.accessToken),
    body: JSON.stringify(graphCopyBody(copy, ianaZone)),
  });
  // Calendar-scoped path: an event the user deleted (moved to Deleted Items) is not found.
  if (res.status === 404) return { status: "dest_deleted" };
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event update");
  return { status: "written", id };
}

export async function deleteMicrosoftCopy(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
): Promise<void> {
  const res = await ctx.fetch(calendarEventsUrl(calendarId, id), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });
  if (res.ok || res.status === 404) return;
  throw providerErrorFromResponse(res, "Microsoft event delete");
}

export async function microsoftCopyStatus(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
): Promise<"active" | "missing"> {
  const url = new URL(calendarEventsUrl(calendarId, id));
  url.searchParams.set("$select", "id");
  const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
  if (res.status === 404) return "missing";
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event lookup");
  return "active";
}

/** Ids of events in a calendar window (one page), for destination checks. */
export async function listMicrosoftEventIdsPage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageUrl?: string,
): Promise<{ ids: string[]; nextPageUrl?: string }> {
  let url = pageUrl;
  if (url === undefined) {
    const u = new URL(`${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView`);
    u.searchParams.set("startDateTime", window.timeMin);
    u.searchParams.set("endDateTime", window.timeMax);
    u.searchParams.set("$select", "id");
    url = u.toString();
  } else if (!url.startsWith(`${GRAPH}/`)) {
    throw new ProviderError("unexpected_error", "Unexpected Graph continuation URL");
  }
  const res = await ctx.fetch(url, {
    headers: { Authorization: `Bearer ${ctx.accessToken}`, Prefer: "odata.maxpagesize=500" },
  });
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event id list");
  const body = (await res.json()) as { value: { id: string }[]; "@odata.nextLink"?: string };
  return {
    ids: body.value.map((e) => e.id),
    ...(body["@odata.nextLink"] && { nextPageUrl: body["@odata.nextLink"] }),
  };
}

/**
 * Updates only the given synchronized fields of an event (two-way writes to originals).
 * Never touches body, attendees, reminders or anything else.
 */
export async function patchMicrosoftFields(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
  fields: Partial<CopyEvent>,
  ianaZone: string | undefined,
): Promise<CopyWriteResult> {
  if (fields.recurrence && !fields.start) {
    throw new ProviderError("unexpected_error", "A series rule needs the master's start");
  }
  const zone =
    ianaZone ?? (fields.start?.kind === "dateTime" ? fields.start.timeZone : undefined) ?? "UTC";
  const body: Record<string, unknown> = {};
  if (fields.subject !== undefined) body.subject = fields.subject;
  if (fields.start && fields.end) {
    body.start = graphTime(fields.start, zone);
    body.end = graphTime(fields.end, zone);
    body.isAllDay = fields.start.kind === "date";
  }
  if (fields.free !== undefined) body.showAs = fields.free ? "free" : "busy";
  if (fields.location !== undefined) body.location = { displayName: fields.location };
  if (fields.private !== undefined) body.sensitivity = fields.private ? "private" : "normal";
  if (fields.recurrence) body.recurrence = graphSeriesRecurrence(fields as CopyEvent, ianaZone);
  const res = await ctx.fetch(calendarEventsUrl(calendarId, id), {
    method: "PATCH",
    headers: jsonHeaders(ctx.accessToken),
    body: JSON.stringify(body),
  });
  if (res.status === 404) return { status: "dest_deleted" };
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft event update");
  return { status: "written", id };
}

/** Graph recurrence for a series master copy; its range starts on the first occurrence's local date. */
function graphSeriesRecurrence(copy: CopyEvent, ianaZone: string | undefined) {
  const zone =
    ianaZone ?? (copy.start.kind === "dateTime" ? copy.start.timeZone : undefined) ?? "UTC";
  const startDate =
    copy.start.kind === "date"
      ? copy.start.date
      : wallClock(copy.start.dateTime, windowsTimeZone(zone) === "UTC" ? "UTC" : zone).slice(0, 10);
  const r = toGraphRecurrence(copy.recurrence!, startDate, windowsTimeZone(zone));
  if ("unsupported" in r)
    throw new ProviderError("unexpected_error", `Unsupported recurrence: ${r.unsupported}`);
  return r;
}

export interface SeriesMaster {
  master: CalendarEvent;
  rule: Converted<RuleWithWeekStart>;
  /** IANA zone the series is defined in, when known. */
  timeZone?: string;
}

/** Reads a series master with its rule. Null when the series no longer exists. */
export async function getMicrosoftSeries(
  ctx: ProviderContext,
  calendarId: string,
  masterId: string,
): Promise<SeriesMaster | null> {
  const url = new URL(`${GRAPH}/me/events/${encodeURIComponent(masterId)}`);
  url.searchParams.set("$select", `${EVENT_FIELDS},recurrence,originalStartTimeZone`);
  const res = await ctx.fetch(url, { headers: UTC_HEADERS(ctx.accessToken) });
  if (res.status === 404) return null;
  if (!res.ok) throw providerErrorFromResponse(res, "Microsoft series lookup");
  const e = (await res.json()) as GraphEvent & {
    recurrence?: GraphRecurrence | null;
    originalStartTimeZone?: string;
  };
  const timeZone = ianaTimeZone(e.originalStartTimeZone);
  return {
    master: fromGraphEvent(calendarId, e),
    rule: e.recurrence ? fromGraphRecurrence(e.recurrence) : { unsupported: "not a series" },
    ...(timeZone && { timeZone }),
  };
}

/** Occurrences and exceptions of a series in a window, following pages. */
export async function listMicrosoftInstances(
  ctx: ProviderContext,
  calendarId: string,
  masterId: string,
  window: { timeMin: string; timeMax: string },
): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = [];
  const u = new URL(`${calendarEventsUrl(calendarId, masterId)}/instances`);
  u.searchParams.set("startDateTime", window.timeMin);
  u.searchParams.set("endDateTime", window.timeMax);
  u.searchParams.set("$select", EVENT_FIELDS);
  let url: string | undefined = u.toString();
  while (url) {
    if (!url.startsWith(`${GRAPH}/`)) {
      throw new ProviderError("unexpected_error", "Unexpected Graph continuation URL");
    }
    const res = await ctx.fetch(url, { headers: UTC_HEADERS(ctx.accessToken) });
    if (res.status === 404) return out;
    if (!res.ok) throw providerErrorFromResponse(res, "Microsoft instance list");
    const body = (await res.json()) as { value: GraphEvent[]; "@odata.nextLink"?: string };
    out.push(...body.value.map((e) => fromGraphEvent(calendarId, e)));
    url = body["@odata.nextLink"];
  }
  return out;
}
