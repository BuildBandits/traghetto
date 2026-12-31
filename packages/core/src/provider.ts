import type { Calendar, CalendarEvent, CalendarEventPatch, ProviderId } from "./model";

/** Everything a provider call needs. Token acquisition and refresh happen outside the adapter. */
export interface ProviderContext {
  accessToken: string;
  fetch: typeof fetch;
}

export interface ProviderCapabilities {
  /** Provider can return only changes since an opaque cursor. */
  incrementalChanges: boolean;
  /** Provider accepts a client-supplied id or transaction id for idempotent creation. */
  idempotentCreate: boolean;
  /** Provider supports If-Match style conditional updates. */
  conditionalUpdate: boolean;
}

export interface Page<T> {
  items: T[];
  /** Opaque continuation, absent on the last page. */
  nextPageToken?: string;
}

export interface ListEventsOptions {
  timeMin: string;
  timeMax: string;
  pageToken?: string;
}

export interface ChangeQueryOptions extends ListEventsOptions {
  /** Opaque cursor from a previous change page. Absent for the initial inventory. */
  cursor?: string;
}

export interface ChangePage extends Page<CalendarEvent> {
  /** Ids of events deleted since the cursor (tombstones). */
  deletedIds: string[];
  /** Cursor for the next incremental query; present only on the last page. */
  nextCursor?: string;
}

export interface MutationOptions {
  /** Idempotency key for creation (provider transaction id or client event id). */
  idempotencyKey?: string;
  /** Expected revision for conditional updates and deletes. */
  ifRevision?: string;
}

/**
 * Provider adapter contract. Implementations live in provider-* packages.
 * Event methods arrive with milestone 0.3.0; 0.2.0 implements calendar discovery.
 */
export interface CalendarProvider {
  readonly id: ProviderId;
  getCapabilities(): ProviderCapabilities;
  listCalendars(ctx: ProviderContext): Promise<Calendar[]>;
  getEvent(
    ctx: ProviderContext,
    calendarId: string,
    eventId: string,
  ): Promise<CalendarEvent | null>;
  listEvents(
    ctx: ProviderContext,
    calendarId: string,
    options: ListEventsOptions,
  ): Promise<Page<CalendarEvent>>;
  getChanges(
    ctx: ProviderContext,
    calendarId: string,
    options: ChangeQueryOptions,
  ): Promise<ChangePage>;
  createEvent(
    ctx: ProviderContext,
    calendarId: string,
    event: CalendarEvent,
    options: MutationOptions,
  ): Promise<CalendarEvent>;
  updateEvent(
    ctx: ProviderContext,
    calendarId: string,
    eventId: string,
    patch: CalendarEventPatch,
    options: MutationOptions,
  ): Promise<CalendarEvent>;
  deleteEvent(
    ctx: ProviderContext,
    calendarId: string,
    eventId: string,
    options: MutationOptions,
  ): Promise<void>;
}

/** Thrown by adapters for errors the caller must classify (see ErrorCategory in shared). */
export class ProviderError extends Error {
  constructor(
    readonly category:
      | "authentication_required"
      | "authorization_denied"
      | "rate_limited"
      | "provider_unavailable"
      | "invalid_sync_cursor"
      /** ICS link: gone, refused or not a calendar any more / not readable as a calendar. */
      | "feed_unavailable"
      | "feed_invalid"
      | "unexpected_error",
    message: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Maps an HTTP status from a provider API to an error category. */
export function providerErrorFromResponse(res: Response, what: string): ProviderError {
  const retryAfter = Number(res.headers.get("Retry-After"));
  const category =
    res.status === 401
      ? "authentication_required"
      : res.status === 403
        ? "authorization_denied"
        : res.status === 410
          ? "invalid_sync_cursor"
          : res.status === 429
            ? "rate_limited"
            : res.status >= 500
              ? "provider_unavailable"
              : "unexpected_error";
  return new ProviderError(
    category,
    `${what} failed with HTTP ${res.status}`,
    res.status,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  );
}
