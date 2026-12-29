import { DEFAULT_COPY_OPTIONS, ProviderError } from "@traghetto/core";
import {
  type ConflictPage,
  type ConflictSummary,
  DEFAULT_SYNC_INTERVAL,
  type ProfileSide,
  type SourceId,
  type SyncJobMessage,
  type SyncProfileSummary,
  type SyncRunDay,
  type SyncRunSummary,
} from "@traghetto/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireUser } from "../auth";
import { type AppContext, type AppEnv, apiError, parseBody, randomId } from "../context";
import { adoptDuplicates, MAX_ADOPT_PER_REQUEST, scanDuplicates } from "./duplicates";
import { type ProfileRow, parseOptions, previewProfile } from "./engine";
import { previewTwoWay } from "./twoway";
import { withProfileLease } from "./jobs";

const str = (min: number, max: number) =>
  z.string().check(z.trim(), z.minLength(min), z.maxLength(max));
const int = (min: number, max: number) => z.number().check(z.int(), z.minimum(min), z.maximum(max));
const interval = int(5, 1440);
/**
 * Each profile costs queue operations and D1 writes shared by everyone on the instance (Free
 * plan: 10,000 queue operations a day, about 860 per profile checked every 5 minutes).
 */
const MAX_PROFILES_PER_USER = 10;

const OptionsBody = z.partial(
  z.object({
    copyDescription: z.literal(false), // descriptions are not copied in 0.3.0
    copyLocation: z.boolean(),
    privateEvents: z.enum(["busy_placeholder", "copy_subject", "skip"]),
    privatePlaceholder: str(1, 100),
    birthdays: z.enum(["skip", "busy_placeholder", "copy_subject"]),
    skipDeclined: z.boolean(),
    skipFree: z.boolean(),
    skipAllDay: z.boolean(),
    subjectPrefix: z.string().check(z.maxLength(50)),
    subjectSuffix: z.string().check(z.maxLength(50)),
    propagateDeletes: z.boolean(),
    recurrence: z.enum(["series", "occurrences"]),
    privateCopiesA: z.boolean(),
    privateCopiesB: z.boolean(),
  }),
);

const Side = z.object({
  connectionId: str(1, 100),
  calendarId: str(1, 1024),
  calendarName: str(1, 256),
});

const CreateBody = z.object({
  name: str(1, 100),
  source: Side,
  destination: Side,
  windowPastDays: z.optional(int(0, 365)),
  windowFutureDays: z.optional(int(1, 365)),
  intervalMinutes: z.optional(interval),
  options: z.optional(OptionsBody),
});

const UpdateBody = z.object({
  direction: z.optional(z.enum(["a_to_b", "bidirectional"])),
  name: z.optional(str(1, 100)),
  windowPastDays: z.optional(int(0, 365)),
  windowFutureDays: z.optional(int(1, 365)),
  intervalMinutes: z.optional(interval),
  options: z.optional(OptionsBody),
});

const AdoptBody = z.object({
  pairs: z
    .array(z.object({ sourceEventId: str(1, 1024), existingId: str(1, 1024) }))
    .check(z.minLength(1), z.maxLength(MAX_ADOPT_PER_REQUEST)),
});

type Row = ProfileRow & {
  a_calendar_name: string;
  b_calendar_name: string;
  a_provider: SourceId;
  b_provider: SourceId;
  last_run_at: number | null;
  last_success_at: number | null;
  next_run_at: number | null;
  job_status: "queued" | "running" | "deferred" | null;
  job_since: number | null;
  typical_ms: number | null;
  removing_left: number | null;
};

// The active job (at most one per profile) and how long the last finished run took.
const ACTIVE_JOB = `FROM sync_jobs j WHERE j.profile_id = p.id AND j.status IN ('queued', 'running', 'deferred')`;
const SELECT_PROFILE = `SELECT p.*, a.kind AS a_provider, b.kind AS b_provider,
    (SELECT j.status ${ACTIVE_JOB}) AS job_status,
    (SELECT j.created_at ${ACTIVE_JOB}) AS job_since,
    (SELECT r.finished_at - r.started_at FROM sync_runs r
      WHERE r.profile_id = p.id AND r.finished_at IS NOT NULL
      ORDER BY r.started_at DESC LIMIT 1) AS typical_ms,
    CASE WHEN p.removing_at IS NOT NULL THEN
      (SELECT COUNT(*) FROM event_mappings m WHERE m.profile_id = p.id) END AS removing_left
  FROM sync_profiles p
  JOIN connections a ON a.id = p.a_connection_id
  JOIN connections b ON b.id = p.b_connection_id`;

const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

function summary(r: Row): SyncProfileSummary {
  const side = (which: "a" | "b"): ProfileSide => ({
    connectionId: which === "a" ? r.a_connection_id : r.b_connection_id,
    provider: which === "a" ? r.a_provider : r.b_provider,
    calendarId: which === "a" ? r.a_calendar_id : r.b_calendar_id,
    calendarName: which === "a" ? r.a_calendar_name : r.b_calendar_name,
  });
  return {
    id: r.id,
    name: r.name,
    source: side("a"),
    destination: side("b"),
    windowPastDays: r.window_past_days,
    windowFutureDays: r.window_future_days,
    intervalMinutes: r.sync_interval_minutes,
    options: parseOptions(r.options),
    direction: r.direction,
    enabled: r.enabled === 1,
    previewedAt: iso(r.previewed_at),
    lastRunAt: iso(r.last_run_at),
    lastSuccessAt: iso(r.last_success_at),
    nextRunAt: iso(r.next_run_at),
    health: r.health_status as SyncProfileSummary["health"],
    healthReason: r.health_reason,
    // A deferred job is a run continuing in its next slice: still running for the user.
    activeRun: r.job_status
      ? { status: r.job_status === "queued" ? "queued" : "running", since: iso(r.job_since)! }
      : null,
    typicalSeconds: r.typical_ms === null ? null : Math.max(1, Math.round(r.typical_ms / 1000)),
    removing: r.removing_left === null ? null : { remaining: r.removing_left },
  };
}

async function queueManualRun(c: AppContext, row: Row): Promise<void> {
  await c.env.SYNC_QUEUE.send({ profileId: row.id, trigger: "manual" } satisfies SyncJobMessage);
}

/** The caller's profile. One being removed (ADR 0012) counts as gone, except for deleting. */
async function ownedProfile(c: AppContext, { removing = false } = {}): Promise<Row | null> {
  const row = await c.env.DB.prepare(`${SELECT_PROFILE} WHERE p.id = ? AND p.user_id = ?`)
    .bind(c.req.param("id"), c.var.userId)
    .first<Row>();
  return row && (removing || row.removing_at === null) ? row : null;
}

export const profileRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(
      `${SELECT_PROFILE} WHERE p.user_id = ? ORDER BY p.created_at`,
    )
      .bind(c.var.userId)
      .all<Row>();
    return c.json(results.map(summary));
  })
  .post("/", async (c) => {
    const body = await parseBody(c, CreateBody);
    if (!body) return apiError(c, 400, "invalid_request", "Invalid profile");
    const conns = await c.env.DB.prepare(
      "SELECT id, kind AS provider, access, status FROM connections WHERE user_id = ? AND id IN (?, ?)",
    )
      .bind(c.var.userId, body.source.connectionId, body.destination.connectionId)
      .all<{ id: string; provider: string; access: string; status: string }>();
    const src = conns.results.find((x) => x.id === body.source.connectionId);
    const dst = conns.results.find((x) => x.id === body.destination.connectionId);
    if (!src || !dst) return apiError(c, 404, "not_found", "Connection not found");
    // One-way between the two providers (ADR 0008); bidirectional arrives in 0.4.0.
    if (src.provider === dst.provider) {
      return apiError(
        c,
        400,
        "invalid_request",
        "Source and destination must use different providers",
      );
    }
    if (src.provider === "ics" && body.source.calendarId !== src.id) {
      return apiError(c, 400, "invalid_request", "Unknown calendar");
    }
    if (dst.access !== "readwrite") {
      return apiError(
        c,
        400,
        "invalid_request",
        "The destination account must be connected with write access",
      );
    }
    const count = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sync_profiles WHERE user_id = ?",
    )
      .bind(c.var.userId)
      .first<number>("n");
    if ((count ?? 0) >= MAX_PROFILES_PER_USER) {
      return apiError(
        c,
        409,
        "invalid_request",
        `At most ${MAX_PROFILES_PER_USER} profiles per person`,
      );
    }
    // The same two calendars in the other direction: one two-way profile does that safely.
    const reverse = await c.env.DB.prepare(
      `SELECT 1 FROM sync_profiles WHERE user_id = ? AND a_connection_id = ? AND a_calendar_id = ?
         AND b_connection_id = ? AND b_calendar_id = ?`,
    )
      .bind(
        c.var.userId,
        body.destination.connectionId,
        body.destination.calendarId,
        body.source.connectionId,
        body.source.calendarId,
      )
      .first();
    if (reverse) {
      return apiError(
        c,
        409,
        "invalid_request",
        "A profile already copies these calendars the other way; turn on two-way there instead",
      );
    }
    const now = c.var.deps.now();
    const id = randomId();
    try {
      await c.env.DB.prepare(
        `INSERT INTO sync_profiles (id, user_id, name, direction, a_connection_id, a_calendar_id,
           a_calendar_name, b_connection_id, b_calendar_id, b_calendar_name, window_past_days,
           window_future_days, sync_interval_minutes, options, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'a_to_b', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
      )
        .bind(
          id,
          c.var.userId,
          body.name,
          body.source.connectionId,
          body.source.calendarId,
          body.source.calendarName,
          body.destination.connectionId,
          body.destination.calendarId,
          body.destination.calendarName,
          body.windowPastDays ?? 15,
          body.windowFutureDays ?? 90,
          body.intervalMinutes ?? DEFAULT_SYNC_INTERVAL,
          // New profiles copy recurring events as series (ADR 0010).
          JSON.stringify({ ...DEFAULT_COPY_OPTIONS, recurrence: "series", ...body.options }),
          now,
        )
        .run();
    } catch (err) {
      if (err instanceof Error && /UNIQUE/.test(err.message)) {
        return apiError(c, 409, "invalid_request", "A profile for these calendars already exists");
      }
      throw err;
    }
    const row = await c.env.DB.prepare(`${SELECT_PROFILE} WHERE p.id = ?`).bind(id).first<Row>();
    return c.json(summary(row!), 201);
  })
  .patch("/:id", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    const body = await parseBody(c, UpdateBody);
    if (!body) return apiError(c, 400, "invalid_request", "Invalid changes");
    const options = body.options
      ? JSON.stringify({ ...parseOptions(row.options), ...body.options })
      : row.options;
    const direction = body.direction ?? row.direction;
    if (direction === "bidirectional" && row.direction !== "bidirectional") {
      // Two-way writes to both calendars (ADR 0009).
      const { results } = await c.env.DB.prepare(
        "SELECT access FROM connections WHERE id IN (?, ?) AND user_id = ?",
      )
        .bind(row.a_connection_id, row.b_connection_id, c.var.userId)
        .all<{ access: string }>();
      if (results.length !== 2 || results.some((r) => r.access !== "readwrite")) {
        return apiError(
          c,
          400,
          "invalid_request",
          "Two-way sync needs both accounts connected with write access",
        );
      }
    }
    if (direction !== "bidirectional" && row.direction === "bidirectional") {
      // Pairs born on side B have the user's real event on B and our copy on A. One-way would
      // treat that real event as its own copy (rewrite it, delete it with the A copy), so forget
      // them: the B originals become unrelated events again, and the A copies are left alone.
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM event_mappings WHERE profile_id = ? AND origin = 'b'").bind(
          row.id,
        ),
        c.env.DB.prepare("DELETE FROM series_occurrences WHERE profile_id = ?").bind(row.id),
      ]);
    }
    // Changing what is copied, or the direction, requires a fresh preview before the next enable.
    const resetPreview =
      body.options !== undefined ||
      body.windowPastDays !== undefined ||
      direction !== row.direction;
    await c.env.DB.prepare(
      `UPDATE sync_profiles SET name = ?1, window_past_days = ?2, window_future_days = ?3,
         sync_interval_minutes = ?4, options = ?5, updated_at = ?6,
         previewed_at = CASE WHEN ?7 THEN NULL ELSE previewed_at END,
         enabled = CASE WHEN ?7 THEN 0 ELSE enabled END, direction = ?9
       WHERE id = ?8`,
    )
      .bind(
        body.name ?? row.name,
        body.windowPastDays ?? row.window_past_days,
        body.windowFutureDays ?? row.window_future_days,
        body.intervalMinutes ?? row.sync_interval_minutes,
        options,
        c.var.deps.now(),
        resetPreview ? 1 : 0,
        row.id,
        direction,
      )
      .run();
    return c.json(summary((await ownedProfile(c))!));
  })
  // Copies made by the profile: what "remove the copies too" would delete at most.
  .get("/:id/copies", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    const count = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM event_mappings WHERE profile_id = ?
         AND status <> 'dest_deleted' AND kind <> 'series_unsupported'`,
    )
      .bind(row.id)
      .first<number>("n");
    return c.json({ count: count ?? 0 });
  })
  // ?cleanup=1 removes the copies first, in the background (ADR 0012). Without it the copies
  // stay; it also ends a removal still in progress, leaving what is left.
  .delete("/:id", async (c) => {
    const row = await ownedProfile(c, { removing: true });
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    if (c.req.query("cleanup") !== "1") {
      await c.env.DB.prepare("DELETE FROM sync_profiles WHERE id = ?").bind(row.id).run();
      return c.body(null, 204);
    }
    const writers =
      row.direction === "bidirectional"
        ? [row.a_connection_id, row.b_connection_id]
        : [row.b_connection_id];
    const readOnly = await c.env.DB.prepare(
      `SELECT 1 FROM connections WHERE access <> 'readwrite'
         AND id IN (${writers.map(() => "?").join(", ")})`,
    )
      .bind(...writers)
      .first();
    if (readOnly) {
      return apiError(c, 400, "invalid_request", "Switch the account to read and write first");
    }
    const now = c.var.deps.now();
    await c.env.DB.prepare(
      `UPDATE sync_profiles SET removing_at = ?1, enabled = 0, health_status = 'unknown',
         health_reason = NULL, next_run_at = ?1, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, row.id)
      .run();
    await queueManualRun(c, row);
    return c.body(null, 202);
  })
  .post("/:id/preview", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    try {
      return c.json(
        row.direction === "bidirectional"
          ? await previewTwoWay(c.env, c.var.deps, row)
          : await previewProfile(c.env, c.var.deps, row),
      );
    } catch (err) {
      if (err instanceof ProviderError) {
        const status = err.category === "authentication_required" ? 409 : 502;
        return apiError(c, status, err.category, err.message);
      }
      throw err;
    }
  })
  .post("/:id/enable", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    if (!row.previewed_at) {
      return apiError(c, 409, "invalid_request", "Show the preview before enabling");
    }
    const writers =
      row.direction === "bidirectional"
        ? [row.a_connection_id, row.b_connection_id]
        : [row.b_connection_id];
    const readOnly = await c.env.DB.prepare(
      `SELECT 1 FROM connections WHERE user_id = ? AND access <> 'readwrite'
         AND id IN (${writers.map(() => "?").join(", ")})`,
    )
      .bind(c.var.userId, ...writers)
      .first();
    if (readOnly) {
      return apiError(c, 400, "invalid_request", "Reconnect the account with write access first");
    }
    await c.env.DB.prepare(
      `UPDATE sync_profiles SET enabled = 1, health_status = 'unknown', health_reason = NULL,
         next_run_at = ?1, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(c.var.deps.now(), row.id)
      .run();
    await queueManualRun(c, row);
    return c.json(summary((await ownedProfile(c))!));
  })
  .post("/:id/pause", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    await c.env.DB.prepare("UPDATE sync_profiles SET enabled = 0, updated_at = ? WHERE id = ?")
      .bind(c.var.deps.now(), row.id)
      .run();
    return c.json(summary((await ownedProfile(c))!));
  })
  .post("/:id/run", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    if (!row.enabled) return apiError(c, 409, "invalid_request", "Enable the profile first");
    // A run already queued or running covers this request: repeated clicks queue nothing.
    if (!row.job_status) await queueManualRun(c, row);
    return c.body(null, 202);
  })
  .post("/:id/duplicates", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    if (row.b_provider !== "google") {
      return apiError(
        c,
        400,
        "invalid_request",
        "Duplicate detection supports Google destinations",
      );
    }
    return c.json(await scanDuplicates(c.env, c.var.deps, row));
  })
  .post("/:id/adopt", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    if (row.b_provider !== "google") {
      return apiError(
        c,
        400,
        "invalid_request",
        "Duplicate detection supports Google destinations",
      );
    }
    const body = await parseBody(c, AdoptBody);
    if (!body) return apiError(c, 400, "invalid_request", "Invalid selection");
    const result = await withProfileLease(c.env, c.var.deps, row, () =>
      adoptDuplicates(c.env, c.var.deps, row, body.pairs),
    );
    if (!result) return apiError(c, 409, "invalid_request", "A sync is running; try again shortly");
    return c.json(result);
  })
  .post("/:id/confirm-deletes", async (c) => {
    const row = await ownedProfile(c);
    if (!row) return apiError(c, 404, "not_found", "Profile not found");
    const confirmed = {
      bulk_delete_confirmation: "bulk_delete_confirmed",
      empty_feed_confirmation: "empty_feed_confirmed",
    }[row.health_reason ?? ""];
    if (!confirmed) {
      return apiError(c, 409, "invalid_request", "Nothing to confirm");
    }
    // One-shot: the next run may exceed the bulk-delete threshold once.
    await c.env.DB.prepare(
      `UPDATE sync_profiles SET health_status = 'unknown', health_reason = ?3,
         updated_at = ?1 WHERE id = ?2`,
    )
      .bind(c.var.deps.now(), row.id, confirmed)
      .run();
    await queueManualRun(c, row);
    return c.json(summary((await ownedProfile(c))!));
  });

export const syncRunRoutes = new Hono<AppEnv>()
  .use(requireUser)
  // Per-day totals of every stored run (the retention period), for the summary above the table.
  // shortcut: days are UTC; group in the user's zone if people near midnight find it confusing.
  .get("/summary", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT date(started_at / 1000, 'unixepoch') AS day, COUNT(*) AS runs,
          SUM(outcome IN ('succeeded', 'partial')) AS ok, SUM(outcome = 'failed') AS failed,
          SUM(outcome = 'paused') AS paused, SUM(created) AS created, SUM(updated) AS updated,
          SUM(deleted) AS deleted
        FROM sync_runs WHERE user_id = ? GROUP BY day ORDER BY day`,
    )
      .bind(c.var.userId)
      .all<SyncRunDay>();
    return c.json<SyncRunDay[]>(results);
  })
  // Newest first, one page: ?page=1.. &size=1..100 (default 25). The total comes from /summary.
  .get("/", async (c) => {
    const size = Math.min(100, Math.max(1, Number(c.req.query("size")) || 25));
    const page = Math.max(1, Math.floor(Number(c.req.query("page")) || 1));
    const { results } = await c.env.DB.prepare(
      `SELECT r.*, p.name AS profile_name FROM sync_runs r JOIN sync_profiles p ON p.id = r.profile_id
      WHERE r.user_id = ? ORDER BY r.started_at DESC, r.id DESC LIMIT ? OFFSET ?`,
    )
      .bind(c.var.userId, size, (page - 1) * size)
      .all<{
        id: string;
        profile_id: string;
        profile_name: string;
        trigger: SyncRunSummary["trigger"];
        started_at: number;
        finished_at: number | null;
        outcome: SyncRunSummary["outcome"];
        created: number;
        updated: number;
        deleted: number;
        skipped: number;
        provider_calls: number;
        error_category: string | null;
        error_message: string | null;
      }>();
    return c.json<SyncRunSummary[]>(
      results.map((r) => ({
        id: r.id,
        profileId: r.profile_id,
        profileName: r.profile_name,
        trigger: r.trigger,
        startedAt: new Date(r.started_at).toISOString(),
        finishedAt: iso(r.finished_at),
        outcome: r.outcome,
        created: r.created,
        updated: r.updated,
        deleted: r.deleted,
        skipped: r.skipped,
        providerCalls: r.provider_calls,
        errorCategory: r.error_category,
        errorMessage: r.error_message,
      })),
    );
  });

// Newest first, one page: ?page=1.. &size=1..100 (default 25), with the total for the pager.
// shortcut: a start/end pair shown as one "Time" item can fall across a page boundary and show
// as two items; page by event if that confuses people.
export const conflictRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const size = Math.min(100, Math.max(1, Number(c.req.query("size")) || 25));
  const page = Math.max(1, Math.floor(Number(c.req.query("page")) || 1));
  const total = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM sync_conflicts WHERE user_id = ?")
    .bind(c.var.userId)
    .first<number>("n");
  const { results } = await c.env.DB.prepare(
    `SELECT k.id, k.a_event_id, k.field, k.origin_value, k.other_value, k.resolution, k.created_at,
            p.name AS profile_name
       FROM sync_conflicts k JOIN sync_profiles p ON p.id = k.profile_id
      WHERE k.user_id = ? ORDER BY k.created_at DESC, k.a_event_id LIMIT ? OFFSET ?`,
  )
    .bind(c.var.userId, size, (page - 1) * size)
    .all<{
      id: string;
      a_event_id: string;
      field: ConflictSummary["field"];
      origin_value: string | null;
      other_value: string | null;
      resolution: ConflictSummary["resolution"];
      created_at: number;
      profile_name: string;
    }>();
  const parse = (v: string | null): unknown => (v === null ? null : JSON.parse(v));
  return c.json<ConflictPage>({
    total: total ?? 0,
    items: results.map((r) => ({
      id: r.id,
      profileName: r.profile_name,
      eventKey: r.a_event_id,
      field: r.field,
      originValue: parse(r.origin_value),
      otherValue: parse(r.other_value),
      resolution: r.resolution,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  });
});
