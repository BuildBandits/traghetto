import {
  type AccessLevel,
  type Calendar,
  type CalendarEvent,
  type CopyEvent,
  type CopyWriteResult,
  type Converted,
  type EventTime,
  fromRRule,
  type RuleWithWeekStart,
  toRRule,
  checkIdTokenClaims,
  type OAuthAdapter,
  type ProviderContext,
  ProviderError,
  providerErrorFromResponse,
  requestToken,
} from "@traghetto/core";
import { decodeJwtPayload } from "@traghetto/security";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

const SCOPE = "https://www.googleapis.com/auth/";
const BASE_SCOPES = ["openid", "email", "profile", `${SCOPE}calendar.calendarlist.readonly`];
const EVENT_SCOPE: Record<AccessLevel, string> = {
  read: `${SCOPE}calendar.events.readonly`,
  // Narrowest write scope: events on calendars the user owns.
  readwrite: `${SCOPE}calendar.events.owned`,
};

export const googleOAuth: OAuthAdapter = {
  id: "google",

  scopesFor(access) {
    return [...BASE_SCOPES, EVENT_SCOPE[access]];
  },

  authorizationUrl(req) {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: req.client.clientId,
      response_type: "code",
      redirect_uri: req.redirectUri,
      scope: this.scopesFor(req.access).join(" "),
      state: req.state,
      nonce: req.nonce,
      code_challenge: req.codeChallenge,
      code_challenge_method: "S256",
      access_type: "offline",
      // Forces a refresh token on reconnect and shows the account chooser.
      prompt: "consent select_account",
    }).toString();
    return url.toString();
  },

  exchangeCode(fetchFn, client, code, codeVerifier, redirectUri) {
    return requestToken(
      fetchFn,
      TOKEN_URL,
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

  refresh(fetchFn, client, refreshToken) {
    return requestToken(
      fetchFn,
      TOKEN_URL,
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
    checkIdTokenClaims(claims, clientId, nonce, now, (iss) => ISSUERS.has(iss));
    return {
      subject: claims.sub as string,
      ...(typeof claims.email === "string" && { email: claims.email }),
      ...(typeof claims.name === "string" && { displayName: claims.name }),
    };
  },
};

/** Best-effort token revocation when a connection is removed. */
export async function revokeGoogleToken(fetchFn: typeof fetch, token: string): Promise<boolean> {
  const res = await fetchFn(REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  return res.ok;
}

interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole: "freeBusyReader" | "reader" | "writer" | "owner";
  timeZone?: string;
}

/** Lists calendars in the user's calendar list, following nextPageToken. */
export async function listGoogleCalendars(ctx: ProviderContext): Promise<Calendar[]> {
  const calendars: Calendar[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${CALENDAR_API}/users/me/calendarList`);
    url.searchParams.set("maxResults", "250");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
    if (!res.ok) throw await googleError(res, "Google calendar list");
    const body = (await res.json()) as {
      items?: GoogleCalendarListEntry[];
      nextPageToken?: string;
    };
    for (const c of body.items ?? []) {
      calendars.push({
        provider: "google",
        id: c.id,
        name: c.summaryOverride ?? c.summary,
        isPrimary: c.primary === true,
        // calendar.events.owned only allows writes to calendars the user owns.
        canWrite: c.accessRole === "owner",
        ...(c.timeZone && { timeZone: c.timeZone }),
      });
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return calendars;
}

/** Google reports rate limiting as 403 with a reason; map it to rate_limited. */
async function googleError(res: Response, what: string): Promise<ProviderError> {
  if (res.status === 403) {
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as {
      error?: { errors?: { reason?: string }[] };
    };
    const reason = body.error?.errors?.[0]?.reason;
    if (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded") {
      return new ProviderError("rate_limited", `${what} rate limited`, 403);
    }
  }
  return providerErrorFromResponse(res, what);
}

/** Private extended property keys that mark Traghetto copies. */
// Historical keys from the old name (CalendarBridge): existing copies carry them, never rename.
export const COPY_MARKER = { profile: "calendarbridgeProfile", source: "calendarbridgeSource" };

/**
 * Deterministic Google event id for a copy (base32hex alphabet a-v0-9, as Google requires).
 * Re-creating the same copy after a lost write yields 409 instead of a duplicate.
 */
export async function googleCopyId(profileId: string, sourceEventId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${profileId}\n${sourceEventId}`),
    ),
  );
  const alphabet = "0123456789abcdefghijklmnopqrstuv";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return `cb${out}`;
}

function googleTime(t: EventTime) {
  return t.kind === "date" ? { date: t.date } : { dateTime: t.dateTime, timeZone: t.timeZone };
}

/** Body for insert and patch. Never includes attendees, conferencing or organizer fields. */
function copyBody(copy: CopyEvent) {
  return {
    summary: copy.subject,
    start: googleTime(copy.start),
    end: googleTime(copy.end),
    transparency: copy.free ? "transparent" : "opaque",
    visibility: copy.private ? "private" : "default",
    description: copy.description ?? "",
    location: copy.location ?? "",
    // No reminders on copies: the source calendar already notifies its owner.
    reminders: { useDefault: false, overrides: [] },
    ...(copy.recurrence && { recurrence: toRRule(copy.recurrence, copy.start.kind === "date") }),
  };
}

const eventsUrl = (calendarId: string, eventId?: string) => {
  const url = new URL(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}`,
  );
  // Copies have no attendees; this also guarantees no notification e-mails are sent.
  url.searchParams.set("sendUpdates", "none");
  return url;
};

export async function createGoogleCopy(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
  copy: CopyEvent,
  marker: { profileId: string; sourceEventId: string },
): Promise<CopyWriteResult> {
  const res = await ctx.fetch(eventsUrl(calendarId), {
    method: "POST",
    headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      id,
      ...copyBody(copy),
      extendedProperties: {
        private: {
          [COPY_MARKER.profile]: marker.profileId,
          [COPY_MARKER.source]: marker.sourceEventId,
        },
      },
    }),
  });
  if (res.status === 409) return { status: "exists", id };
  if (!res.ok) throw await googleError(res, "Google event create");
  return { status: "written", id };
}

export async function patchGoogleCopy(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
  copy: CopyEvent,
  options: { restore?: boolean } = {},
): Promise<CopyWriteResult> {
  const res = await ctx.fetch(eventsUrl(calendarId, id), {
    method: "PATCH",
    headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
    // restore: a deleted event stays "cancelled" and comes back when confirmed again.
    body: JSON.stringify({ ...copyBody(copy), ...(options.restore && { status: "confirmed" }) }),
  });
  if (res.status === 404 || res.status === 410) return { status: "dest_deleted" };
  if (!res.ok) throw await googleError(res, "Google event update");
  const body = (await res.json()) as { status?: string };
  // Patching an event the user deleted leaves it cancelled; treat it as deleted.
  return body.status === "cancelled" ? { status: "dest_deleted" } : { status: "written", id };
}

/** Deletes a copy. Already-deleted events count as deleted. */
export async function deleteGoogleCopy(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
): Promise<void> {
  const res = await ctx.fetch(eventsUrl(calendarId, id), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });
  if (res.ok || res.status === 404 || res.status === 410) return;
  throw await googleError(res, "Google event delete");
}

/** Reads a copy's status: 'active', 'cancelled' (deleted by the user) or 'missing'. */
export async function googleCopyStatus(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
): Promise<"active" | "cancelled" | "missing"> {
  const res = await ctx.fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  );
  if (res.status === 404 || res.status === 410) return "missing";
  if (!res.ok) throw await googleError(res, "Google event lookup");
  const body = (await res.json()) as { status?: string };
  return body.status === "cancelled" ? "cancelled" : "active";
}

/** A destination event as needed for duplicate detection. */
export interface GoogleEventSummary {
  id: string;
  subject: string;
  start: EventTime;
  end: EventTime;
  /** Set when the event carries Traghetto's private marker. */
  copyOfProfile?: string;
  recurring: boolean;
}

interface GoogleEventResource {
  id: string;
  status?: string;
  summary?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  recurringEventId?: string;
  extendedProperties?: { private?: Record<string, string> };
  transparency?: "opaque" | "transparent";
  visibility?: "default" | "public" | "private" | "confidential";
  location?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  eventType?: string;
  iCalUID?: string;
  updated?: string;
  etag?: string;
  attendees?: { self?: boolean; responseStatus?: string }[];
  organizer?: { self?: boolean };
  originalStartTime?: { date?: string; dateTime?: string; timeZone?: string };
  recurrence?: string[];
}

// Exactly the fields of GoogleEventResource: smaller responses, less JSON to parse (Free plan CPU).
const EVENT_FIELDS =
  "id,status,summary,start,end,recurringEventId,extendedProperties/private,transparency,visibility," +
  "location,eventType,iCalUID,updated,etag,attendees(self,responseStatus),organizer/self," +
  "originalStartTime,recurrence,hangoutLink,conferenceData/entryPoints(entryPointType,uri)";
const EVENT_LIST_FIELDS = `items(${EVENT_FIELDS}),nextPageToken`;

function fromGoogleTime(t: GoogleEventResource["start"]): EventTime | null {
  if (t?.date) return { kind: "date", date: t.date };
  if (t?.dateTime) return { kind: "dateTime", dateTime: t.dateTime, timeZone: t.timeZone ?? "UTC" };
  return null;
}

/** "2026-12-01T10:00:00+01:00" -> "2026-12-01T09:00:00Z" */
function toUtcInstant(t: EventTime): EventTime {
  return t.kind === "date"
    ? t
    : {
        kind: "dateTime",
        dateTime: new Date(t.dateTime).toISOString().replace(".000Z", "Z"),
        timeZone: "UTC",
      };
}

/**
 * Converts a Google event (expanded instance) to the canonical model, or null for entries that
 * are not calendar appointments (working location, cancelled instances, malformed times).
 */
export function fromGoogleEvent(calendarId: string, e: GoogleEventResource): CalendarEvent | null {
  const start = fromGoogleTime(e.start);
  const end = fromGoogleTime(e.end);
  if (!start || !end || e.eventType === "workingLocation") return null;
  const self = e.attendees?.find((a) => a.self)?.responseStatus;
  return {
    provider: "google",
    calendarId,
    id: e.id,
    ...(e.iCalUID && { iCalUid: e.iCalUID }),
    kind: e.recurringEventId ? "occurrence" : "single",
    ...(e.recurringEventId && { seriesId: e.recurringEventId }),
    ...(e.originalStartTime &&
      fromGoogleTime(e.originalStartTime) && {
        originalStart: toUtcInstant(fromGoogleTime(e.originalStartTime)!),
      }),
    subject: e.summary ?? "",
    ...(e.location && { location: e.location }),
    ...(() => {
      const url =
        e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ??
        e.hangoutLink;
      return url?.startsWith("https://") ? { onlineMeetingUrl: url } : {};
    })(),
    start: toUtcInstant(start),
    end: toUtcInstant(end),
    availability:
      e.eventType === "outOfOffice"
        ? "out_of_office"
        : e.transparency === "transparent"
          ? "free"
          : self === "tentative"
            ? "tentative"
            : "busy",
    visibility:
      e.visibility === "private" || e.visibility === "confidential" ? e.visibility : "default",
    cancelled: e.status === "cancelled",
    ...(self && {
      myResponse:
        self === "declined"
          ? "declined"
          : self === "accepted"
            ? "accepted"
            : self === "tentative"
              ? "tentative"
              : "none",
    }),
    ...((e.attendees?.length ?? 0) > 0 && e.organizer?.self !== true && { protectedMeeting: true }),
    // Google limits which fields of a birthday can change (timing not at all when it comes from a
    // contact), so Traghetto never writes one: edits on a copy do not flow back.
    ...(e.eventType === "birthday" && { birthday: true, protectedMeeting: true }),
    ...(e.extendedProperties?.private?.[COPY_MARKER.profile] && {
      copyOf: e.extendedProperties.private[COPY_MARKER.profile],
    }),
    ...(e.updated && { modifiedAt: e.updated }),
    ...(e.etag && { revision: e.etag }),
  };
}

/** Lists a source window as canonical events (one page). Cancelled instances are omitted. */
export async function listGoogleSourcePage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageToken?: string,
): Promise<{ events: CalendarEvent[]; nextPageToken?: string }> {
  const body = await fetchEventsPage(ctx, calendarId, window, pageToken);
  const events = (body.items ?? [])
    .filter((e) => e.status !== "cancelled")
    .map((e) => fromGoogleEvent(calendarId, e))
    .filter((e): e is CalendarEvent => e !== null);
  return { events, ...(body.nextPageToken && { nextPageToken: body.nextPageToken }) };
}

/** Fetches one source event. Deleted or cancelled events return null. */
export async function getGoogleSourceEvent(
  ctx: ProviderContext,
  calendarId: string,
  eventId: string,
): Promise<CalendarEvent | null> {
  const res = await ctx.fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?fields=${encodeURIComponent(EVENT_FIELDS)}`,
    { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  );
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw await googleError(res, "Google event lookup");
  const e = (await res.json()) as GoogleEventResource;
  return e.status === "cancelled" ? null : fromGoogleEvent(calendarId, e);
}

async function fetchEventsPage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageToken?: string,
): Promise<{ items?: GoogleEventResource[]; nextPageToken?: string }> {
  const url = new URL(`${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`);
  url.searchParams.set("timeMin", window.timeMin);
  url.searchParams.set("timeMax", window.timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("maxResults", "250");
  url.searchParams.set("fields", EVENT_LIST_FIELDS);
  if (pageToken) url.searchParams.set("pageToken", pageToken);
  const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
  if (!res.ok) throw await googleError(res, "Google event list");
  return (await res.json()) as { items?: GoogleEventResource[]; nextPageToken?: string };
}

/** Lists expanded, non-cancelled events of a calendar in a window (one page). */
export async function listGoogleEventsPage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageToken?: string,
): Promise<{ events: GoogleEventSummary[]; nextPageToken?: string }> {
  const body = await fetchEventsPage(ctx, calendarId, window, pageToken);
  const events: GoogleEventSummary[] = [];
  for (const e of body.items ?? []) {
    const start = fromGoogleTime(e.start);
    const end = fromGoogleTime(e.end);
    if (e.status === "cancelled" || !start || !end) continue;
    const profile = e.extendedProperties?.private?.[COPY_MARKER.profile];
    events.push({
      id: e.id,
      subject: e.summary ?? "",
      start,
      end,
      ...(profile && { copyOfProfile: profile }),
      recurring: e.recurringEventId !== undefined,
    });
  }
  return { events, ...(body.nextPageToken && { nextPageToken: body.nextPageToken }) };
}

/** Ids of non-cancelled events in a window (one page). Minimal payload via `fields`. */
export async function listGoogleEventIdsPage(
  ctx: ProviderContext,
  calendarId: string,
  window: { timeMin: string; timeMax: string },
  pageToken?: string,
): Promise<{ ids: string[]; nextPageToken?: string }> {
  const url = new URL(`${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`);
  url.searchParams.set("timeMin", window.timeMin);
  url.searchParams.set("timeMax", window.timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("maxResults", "2500");
  url.searchParams.set("fields", "items(id,status),nextPageToken");
  if (pageToken) url.searchParams.set("pageToken", pageToken);
  const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
  if (!res.ok) throw await googleError(res, "Google event id list");
  const body = (await res.json()) as {
    items?: { id: string; status?: string }[];
    nextPageToken?: string;
  };
  return {
    ids: (body.items ?? []).filter((e) => e.status !== "cancelled").map((e) => e.id),
    ...(body.nextPageToken && { nextPageToken: body.nextPageToken }),
  };
}

/**
 * Updates only the given synchronized fields of an event (two-way writes to originals).
 * Never touches description, attendees, reminders or anything else.
 */
export async function patchGoogleFields(
  ctx: ProviderContext,
  calendarId: string,
  id: string,
  fields: Partial<CopyEvent>,
): Promise<CopyWriteResult> {
  if (fields.recurrence && !fields.start) {
    throw new ProviderError("unexpected_error", "A series rule needs the master's start");
  }
  const body: Record<string, unknown> = {};
  if (fields.subject !== undefined) body.summary = fields.subject;
  if (fields.start) body.start = googleTime(fields.start);
  if (fields.end) body.end = googleTime(fields.end);
  if (fields.free !== undefined) body.transparency = fields.free ? "transparent" : "opaque";
  if (fields.location !== undefined) body.location = fields.location;
  if (fields.private !== undefined) body.visibility = fields.private ? "private" : "default";
  if (fields.recurrence) {
    body.recurrence = toRRule(fields.recurrence, fields.start!.kind === "date");
  }
  const res = await ctx.fetch(eventsUrl(calendarId, id), {
    method: "PATCH",
    headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 404 || res.status === 410) return { status: "dest_deleted" };
  if (!res.ok) throw await googleError(res, "Google event update");
  const r = (await res.json()) as { status?: string };
  return r.status === "cancelled" ? { status: "dest_deleted" } : { status: "written", id };
}

export interface GoogleSeriesMaster {
  master: CalendarEvent;
  rule: Converted<RuleWithWeekStart>;
  /** IANA zone of the series' start, when given. */
  timeZone?: string;
}

/** Reads a recurring event (series master) with its rule. Null when it no longer exists. */
export async function getGoogleSeries(
  ctx: ProviderContext,
  calendarId: string,
  seriesId: string,
): Promise<GoogleSeriesMaster | null> {
  const res = await ctx.fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(seriesId)}`,
    { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  );
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw await googleError(res, "Google series lookup");
  const e = (await res.json()) as GoogleEventResource;
  const master = e.status === "cancelled" ? null : fromGoogleEvent(calendarId, e);
  if (!master) return null;
  const parsed = e.recurrence ? fromRRule(e.recurrence) : { unsupported: "not a series" };
  // EXDATEs become missing instances, which the instance diff already handles.
  const rule = "unsupported" in parsed ? parsed : parsed.rule;
  return { master, rule, ...(e.start?.timeZone && { timeZone: e.start.timeZone }) };
}

/** Non-cancelled instances of a recurring event in a window, following pages. */
export async function listGoogleInstances(
  ctx: ProviderContext,
  calendarId: string,
  seriesId: string,
  window: { timeMin: string; timeMax: string },
): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(
      `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(seriesId)}/instances`,
    );
    url.searchParams.set("timeMin", window.timeMin);
    url.searchParams.set("timeMax", window.timeMax);
    url.searchParams.set("maxResults", "250");
    url.searchParams.set("fields", EVENT_LIST_FIELDS);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
    if (res.status === 404 || res.status === 410) return out;
    if (!res.ok) throw await googleError(res, "Google instance list");
    const body = (await res.json()) as { items?: GoogleEventResource[]; nextPageToken?: string };
    for (const e of body.items ?? []) {
      if (e.status === "cancelled") continue;
      const ev = fromGoogleEvent(calendarId, e);
      if (ev) out.push(ev);
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return out;
}
