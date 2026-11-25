import type { Calendar, CalendarEvent, ProviderId } from "./model";
import type {
  CalendarProvider,
  ChangePage,
  ChangeQueryOptions,
  ListEventsOptions,
  MutationOptions,
  Page,
  ProviderContext,
} from "./provider";
import { ProviderError } from "./provider";

interface StoredEvent {
  event: CalendarEvent;
  version: number;
  deleted: boolean;
}

/**
 * In-memory provider for tests of code that depends on CalendarProvider.
 * Cursors are change versions; revisions increase on every write.
 * Pagination uses `pageSize` so tests can exercise multi-page flows.
 */
export class MockCalendarProvider implements CalendarProvider {
  private version = 0;
  private readonly events = new Map<string, StoredEvent>();
  private readonly idempotency = new Map<string, string>();
  private nextId = 1;

  constructor(
    readonly id: ProviderId,
    private readonly calendars: Calendar[],
    private readonly pageSize = 50,
  ) {}

  getCapabilities() {
    return { incrementalChanges: true, idempotentCreate: true, conditionalUpdate: true };
  }

  async listCalendars(_ctx: ProviderContext): Promise<Calendar[]> {
    return this.calendars;
  }

  async getEvent(_ctx: ProviderContext, calendarId: string, eventId: string) {
    const stored = this.events.get(eventId);
    return stored && !stored.deleted && stored.event.calendarId === calendarId
      ? stored.event
      : null;
  }

  async listEvents(
    _ctx: ProviderContext,
    calendarId: string,
    options: ListEventsOptions,
  ): Promise<Page<CalendarEvent>> {
    const all = [...this.events.values()]
      .filter((s) => !s.deleted && s.event.calendarId === calendarId)
      .map((s) => s.event);
    return this.page(all, options.pageToken);
  }

  async getChanges(
    _ctx: ProviderContext,
    calendarId: string,
    options: ChangeQueryOptions,
  ): Promise<ChangePage> {
    const since = options.cursor === undefined ? 0 : Number(options.cursor);
    if (!Number.isInteger(since) || since > this.version) {
      throw new ProviderError("invalid_sync_cursor", "Unknown cursor", 410);
    }
    const changed = [...this.events.values()].filter(
      (s) => s.event.calendarId === calendarId && s.version > since,
    );
    const page = this.page(changed, options.pageToken);
    return {
      items: page.items.filter((s) => !s.deleted).map((s) => s.event),
      deletedIds: page.items.filter((s) => s.deleted).map((s) => s.event.id),
      ...(page.nextPageToken
        ? { nextPageToken: page.nextPageToken }
        : { nextCursor: String(this.version) }),
    };
  }

  async createEvent(
    _ctx: ProviderContext,
    calendarId: string,
    event: CalendarEvent,
    options: MutationOptions,
  ): Promise<CalendarEvent> {
    const key = options.idempotencyKey;
    const existing = key ? this.idempotency.get(key) : undefined;
    if (existing) return this.events.get(existing)!.event;
    const id = `${this.id}-evt-${this.nextId++}`;
    const created = { ...event, provider: this.id, calendarId, id, revision: "1" };
    this.events.set(id, { event: created, version: ++this.version, deleted: false });
    if (key) this.idempotency.set(key, id);
    return created;
  }

  async updateEvent(
    _ctx: ProviderContext,
    calendarId: string,
    eventId: string,
    patch: Partial<CalendarEvent>,
    options: MutationOptions,
  ): Promise<CalendarEvent> {
    const stored = this.mustGet(calendarId, eventId, options.ifRevision);
    const revision = String(Number(stored.event.revision ?? "0") + 1);
    stored.event = { ...stored.event, ...patch, revision };
    stored.version = ++this.version;
    return stored.event;
  }

  async deleteEvent(
    _ctx: ProviderContext,
    calendarId: string,
    eventId: string,
    options: MutationOptions,
  ): Promise<void> {
    const stored = this.mustGet(calendarId, eventId, options.ifRevision);
    stored.deleted = true;
    stored.version = ++this.version;
  }

  private mustGet(calendarId: string, eventId: string, ifRevision?: string): StoredEvent {
    const stored = this.events.get(eventId);
    if (!stored || stored.deleted || stored.event.calendarId !== calendarId) {
      throw new ProviderError("unexpected_error", "Event not found", 404);
    }
    if (ifRevision !== undefined && stored.event.revision !== ifRevision) {
      throw new ProviderError("unexpected_error", "Revision mismatch", 412);
    }
    return stored;
  }

  private page<T>(items: T[], pageToken?: string): Page<T> {
    const offset = pageToken ? Number(pageToken) : 0;
    const slice = items.slice(offset, offset + this.pageSize);
    const next = offset + this.pageSize;
    return next < items.length ? { items: slice, nextPageToken: String(next) } : { items: slice };
  }
}
