import {
  type CalendarEvent,
  type CopyEvent,
  canonicalFields,
  changedSinceBaseline,
  type CopyOptions,
  exceedsDeleteThreshold,
  planTwoWay,
  type ProviderContext,
  ProviderError,
  type ProviderId,
  type SideEvent,
  type SyncedFields,
  sideFields,
  syncedFields,
  toCopy,
  type TwoWayMapping,
} from "@traghetto/core";
import type { TwoWayPreview } from "@traghetto/shared";
import { getAccessToken } from "../connections";
import { type Deps, randomId } from "../context";
import { copyUidRecorder } from "./open";
import { destAdapter, sourceAdapter } from "./adapters";
import {
  Budget,
  CALL_BUDGET,
  countingFetch,
  inWindow,
  MAX_SCAN_PAGES,
  type ProfileRow,
  parseOptions,
  type RunResult,
  syncWindow,
} from "./engine";
import {
  applySeries,
  type ConflictWriter,
  decideMissing,
  loadSeriesPairs,
  planSeries,
  type SeriesContext,
  seriesDeleteCount,
  type SideIO,
} from "./twowaySeries";

interface Loaded {
  options: CopyOptions;
  window: { timeMin: string; timeMax: string };
  a: SideIO;
  b: SideIO;
  aEvents: SideEvent[];
  bEvents: SideEvent[];
  mappings: TwoWayMapping[];
  /** Rows converted from one-way whose baseline must be stored once. */
  converted: TwoWayMapping[];
}

async function sideIO(
  env: Env,
  deps: Deps,
  fetchFn: typeof fetch,
  connectionId: string,
  calendarId: string,
  profileId: string,
  timeZone: string | undefined,
): Promise<SideIO> {
  const conn = await env.DB.prepare("SELECT kind AS provider FROM connections WHERE id = ?")
    .bind(connectionId)
    .first<{ provider: ProviderId }>();
  if (!conn) throw new ProviderError("authentication_required", "Connection removed");
  const ctx: ProviderContext = {
    accessToken: await getAccessToken(
      env,
      { ...deps, fetch: fetchFn },
      connectionId,
      conn.provider,
    ),
    fetch: fetchFn,
  };
  return {
    read: sourceAdapter(conn.provider, ctx, calendarId),
    write: destAdapter(
      conn.provider,
      ctx,
      calendarId,
      profileId,
      timeZone,
      copyUidRecorder(env, profileId),
    ),
  };
}

async function scan(io: SideIO, window: Loaded["window"]): Promise<SideEvent[]> {
  const out: SideEvent[] = [];
  let page: string | undefined;
  let pages = 0;
  do {
    if (++pages > MAX_SCAN_PAGES) {
      throw new ProviderError("unexpected_error", "Window too large to scan in one run");
    }
    const r = await io.read.list(window, page);
    for (const event of r.events) {
      out.push({
        event,
        protectedMeeting: event.protectedMeeting === true,
        // Any profile's copy: never treated as a new original (no loops between profiles).
        isCopy: event.copyOf !== undefined,
      });
    }
    page = r.next;
  } while (page);
  return out;
}

async function load(env: Env, deps: Deps, profile: ProfileRow, budget: Budget): Promise<Loaded> {
  const tz = await env.DB.prepare("SELECT time_zone FROM user_settings WHERE user_id = ?")
    .bind(profile.user_id)
    .first<string | null>("time_zone");
  const options = { ...parseOptions(profile.options), ...(tz && { timeZone: tz }) };
  const window = syncWindow(deps.now(), profile.window_past_days, profile.window_future_days);
  const fetchFn = countingFetch(deps, budget);
  const a = await sideIO(
    env,
    deps,
    fetchFn,
    profile.a_connection_id,
    profile.a_calendar_id,
    profile.id,
    options.timeZone,
  );
  const b = await sideIO(
    env,
    deps,
    fetchFn,
    profile.b_connection_id,
    profile.b_calendar_id,
    profile.id,
    options.timeZone,
  );
  const aEvents = await scan(a, window);
  const bEvents = await scan(b, window);

  const { results } = await env.DB.prepare(
    `SELECT source_event_id, dest_event_id, origin, baseline FROM event_mappings
      WHERE profile_id = ? AND status = 'active' AND kind = 'event'`,
  )
    .bind(profile.id)
    .all<{
      source_event_id: string;
      dest_event_id: string;
      origin: "a" | "b" | null;
      baseline: string | null;
    }>();
  const aById = new Map(aEvents.map((e) => [e.event.id, e.event]));
  const bById = new Map(bEvents.map((e) => [e.event.id, e.event]));
  const mappings: TwoWayMapping[] = [];
  const converted: TwoWayMapping[] = [];
  for (const r of results) {
    const origin = r.origin ?? "a";
    // Rows converted from one-way have no baseline yet: start from the origin event as it is now.
    const originEvent = origin === "a" ? aById.get(r.source_event_id) : bById.get(r.dest_event_id);
    const baseline: SyncedFields | null = r.baseline
      ? (JSON.parse(r.baseline) as SyncedFields)
      : originEvent
        ? syncedFields(originEvent, options)
        : null;
    if (!baseline) continue; // origin out of the window and never synced two-way: leave it
    const m = { aId: r.source_event_id, bId: r.dest_event_id, origin, baseline };
    mappings.push(m);
    if (!r.baseline) converted.push(m);
  }
  return { options, window, a, b, aEvents, bEvents, mappings, converted };
}

function conflictWriter(env: Env, profile: ProfileRow, now: () => number): ConflictWriter {
  return (aId, bId, origin, c) =>
    env.DB.prepare(
      `INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field,
         origin_value, other_value, resolution, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'origin_wins', ?)`,
    )
      .bind(
        randomId(),
        profile.id,
        profile.user_id,
        aId,
        bId,
        origin,
        c.field,
        JSON.stringify(c.originValue),
        JSON.stringify(c.otherValue),
        now(),
      )
      .run()
      .then(() => undefined);
}

const sample = (events: CalendarEvent[]) =>
  events
    .slice()
    .sort((x, y) =>
      (x.start.kind === "date" ? x.start.date : x.start.dateTime).localeCompare(
        y.start.kind === "date" ? y.start.date : y.start.dateTime,
      ),
    )
    .slice(0, 50)
    .map((e) => ({
      subject: e.subject,
      start: e.start.kind === "date" ? e.start.date : e.start.dateTime,
      allDay: e.start.kind === "date",
    }));

export async function previewTwoWay(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
): Promise<TwoWayPreview> {
  // Same subrequest budget as a run: series masters beyond it are reported as unchecked.
  const budget = new Budget(CALL_BUDGET);
  const loaded = await load(env, deps, profile, budget);
  const ctx: SeriesContext = {
    env,
    profileId: profile.id,
    userId: profile.user_id,
    options: loaded.options,
    window: loaded.window,
    a: loaded.a,
    b: loaded.b,
    budget,
    now: () => deps.now(),
  };
  const sPlan = await planSeries(
    ctx,
    loaded.aEvents,
    loaded.bEvents,
    await loadSeriesPairs(env, profile.id),
    loaded.mappings,
    loaded.options.recurrence === "series",
    true,
  );
  const mappings = loaded.mappings.filter(
    (m) => !sPlan.seriesInstanceIds.has(m.aId) && !sPlan.seriesInstanceIds.has(m.bId),
  );
  const plan = planTwoWay(sPlan.singlesA, sPlan.singlesB, mappings, loaded.options);
  await env.DB.prepare("UPDATE sync_profiles SET previewed_at = ?, updated_at = ? WHERE id = ?")
    .bind(deps.now(), deps.now(), profile.id)
    .run();
  return {
    createOnA: plan.createOnA.length,
    createOnB: plan.createOnB.length,
    updates: plan.updates.length,
    conflicts: plan.updates.reduce((n, u) => n + u.conflicts.length, 0),
    toVerify: plan.missingA.length + plan.missingB.length,
    unchanged: plan.unchanged,
    sampleOnA: sample(plan.createOnA),
    sampleOnB: sample(plan.createOnB),
    ...(loaded.options.recurrence === "series" && {
      series: {
        create: sPlan.create.length,
        update: sPlan.sync.length,
        unchecked: sPlan.pending,
      },
    }),
  };
}

/** One bounded slice of a two-way run (ADR 0009). Idempotent: a rerun continues the work. */
export async function runTwoWay(env: Env, deps: Deps, profile: ProfileRow): Promise<RunResult> {
  const budget = new Budget(CALL_BUDGET);
  const now = () => deps.now();
  const result: RunResult = {
    outcome: "succeeded",
    created: 0,
    updated: 0,
    deleted: 0,
    skipped: 0,
    calls: 0,
  };
  const loaded = await load(env, deps, profile, budget);
  const { options, window, a, b } = loaded;
  const recordConflict = conflictWriter(env, profile, now);
  const ctx: SeriesContext = {
    env,
    profileId: profile.id,
    userId: profile.user_id,
    options,
    window,
    a,
    b,
    budget,
    now,
  };
  const pairs = await loadSeriesPairs(env, profile.id);
  const sPlan = await planSeries(
    ctx,
    loaded.aEvents,
    loaded.bEvents,
    pairs,
    loaded.mappings,
    options.recurrence === "series",
  );
  const mappings = loaded.mappings.filter(
    (m) => !sPlan.seriesInstanceIds.has(m.aId) && !sPlan.seriesInstanceIds.has(m.bId),
  );
  const plan = planTwoWay(sPlan.singlesA, sPlan.singlesB, mappings, options);
  const aById = new Map(sPlan.singlesA.map((e) => [e.event.id, e]));
  const bById = new Map(sPlan.singlesB.map((e) => [e.event.id, e]));

  const saveMapping = (
    aId: string,
    bId: string,
    origin: "a" | "b",
    baseline: SyncedFields,
    start: string,
  ) =>
    env.DB.prepare(
      `INSERT INTO event_mappings (profile_id, source_event_id, dest_event_id, content_hash, source_start,
         status, origin, baseline, created_at, updated_at)
       VALUES (?1, ?2, ?3, '', ?4, 'active', ?5, ?6, ?7, ?7)
       ON CONFLICT (profile_id, source_event_id) DO UPDATE SET dest_event_id = excluded.dest_event_id,
         source_start = excluded.source_start, status = 'active', origin = excluded.origin,
         baseline = excluded.baseline, updated_at = excluded.updated_at`,
    )
      .bind(profile.id, aId, bId, start, origin, JSON.stringify(baseline), now())
      .run();
  const dropMapping = (aId: string) =>
    env.DB.prepare("DELETE FROM event_mappings WHERE profile_id = ? AND source_event_id = ?")
      .bind(profile.id, aId)
      .run();

  // 1. Pairs with one side missing from the scan: deleted, moved out of the window, or unknown.
  type Decision =
    | { kind: "delete"; side: "a" | "b"; id: string; mapping: TwoWayMapping }
    | { kind: "recreate"; on: "a" | "b"; from: SideEvent; mapping: TwoWayMapping }
    | { kind: "drop"; mapping: TwoWayMapping };
  const decisions: Decision[] = [];
  let pending = 0;
  const seen = new Set<TwoWayMapping>();
  // Pairs not looked up for lack of budget may all be deletions: the guard counts them too.
  let unchecked = 0;
  for (const m of [...plan.missingA, ...plan.missingB]) {
    if (seen.has(m)) continue;
    seen.add(m);
    if (budget.left < 4) {
      pending++;
      unchecked++;
      continue;
    }
    const aEv = aById.get(m.aId)?.event ?? (await a.read.get(m.aId));
    const bEv = bById.get(m.bId)?.event ?? (await b.read.get(m.bId));
    if (!aEv && !bEv) {
      decisions.push({ kind: "drop", mapping: m });
      continue;
    }
    if (aEv && bEv) continue; // both exist: one moved out of the window; nothing to do now
    const survivorSide: "a" | "b" = aEv ? "a" : "b";
    const survivor = (aEv ?? bEv)!;
    // A Google birthday the profile no longer copies: its deleted copy stays deleted, and a
    // birthday is never deleted (Traghetto never writes one). Forget the pair.
    if (survivor.birthday && !("copy" in toCopy(survivor, options))) {
      decisions.push({ kind: "drop", mapping: m });
      continue;
    }
    const start = survivor.start.kind === "date" ? survivor.start.date : survivor.start.dateTime;
    if (!inWindow(start, window)) continue;
    // ADR 0009: a meeting organized by someone else is never deleted; an edit beats a delete.
    if (survivor.protectedMeeting || changedSinceBaseline(m, survivorSide, survivor, options)) {
      decisions.push({
        kind: "recreate",
        on: survivorSide === "a" ? "b" : "a",
        from: {
          event: survivor,
          protectedMeeting: survivor.protectedMeeting === true,
          isCopy: false,
        },
        mapping: m,
      });
    } else {
      decisions.push({ kind: "delete", side: survivorSide, id: survivor.id, mapping: m });
    }
  }

  const missing = await decideMissing(ctx, sPlan);
  pending += missing.pending;

  const deletes = decisions.filter((d) => d.kind === "delete");
  if (
    exceedsDeleteThreshold(
      deletes.length + unchecked + seriesDeleteCount(sPlan, missing.decisions),
      mappings.length + pairs.length,
    ) &&
    profile.health_reason !== "bulk_delete_confirmed"
  ) {
    await env.DB.prepare(
      `UPDATE sync_profiles SET health_status = 'paused', health_reason = 'bulk_delete_confirmation',
         updated_at = ? WHERE id = ?`,
    )
      .bind(now(), profile.id)
      .run();
    return { ...result, outcome: "paused", calls: budget.used };
  }

  for (const d of decisions) {
    if (budget.left < 3) {
      pending++;
      continue;
    }
    if (d.kind === "drop") {
      await dropMapping(d.mapping.aId);
    } else if (d.kind === "delete") {
      await (d.side === "a" ? a : b).write.delete(d.id);
      await dropMapping(d.mapping.aId);
      result.deleted++;
    } else {
      // Recreate the deleted side from the survivor, keeping the pair's origin and view.
      const survivorSide = d.on === "a" ? "b" : "a";
      const canonical = canonicalFields(d.mapping, survivorSide, d.from.event, options);
      const fields = sideFields(canonical, d.on, d.mapping.origin, d.from.event, options);
      // recreate() restores a cancelled Google event (its deterministic id stays taken) or creates anew.
      const deletedId = d.on === "a" ? d.mapping.aId : d.mapping.bId;
      const newId = await (d.on === "a" ? a : b).write.recreate(
        deletedId,
        d.from.event.id,
        fields as CopyEvent,
        String(now()),
      );
      const aId = d.on === "a" ? newId : d.mapping.aId;
      const bId = d.on === "b" ? newId : d.mapping.bId;
      await dropMapping(d.mapping.aId);
      await saveMapping(aId, bId, d.mapping.origin, canonical, "");
      result.created++;
    }
  }

  const s = await applySeries(ctx, sPlan, missing.decisions, recordConflict);
  result.created += s.created;
  result.updated += s.updated;
  result.deleted += s.deleted;
  pending += s.pending;

  // 2. Field updates (three-way merge already decided in the planner).
  for (const u of plan.updates) {
    if (budget.left < 3) {
      pending++;
      continue;
    }
    const originEvent = (
      u.mapping.origin === "a" ? aById.get(u.mapping.aId) : bById.get(u.mapping.bId)
    )!.event;
    if (u.writeA) {
      await a.write.patchFields(
        u.mapping.aId,
        sideFields(u.merged, "a", u.mapping.origin, originEvent, options),
      );
    }
    if (u.writeB) {
      await b.write.patchFields(
        u.mapping.bId,
        sideFields(u.merged, "b", u.mapping.origin, originEvent, options),
      );
    }
    for (const c of u.conflicts) {
      await recordConflict(u.mapping.aId, u.mapping.bId, u.mapping.origin, c);
    }
    await saveMapping(u.mapping.aId, u.mapping.bId, u.mapping.origin, u.merged, "");
    result.updated++;
  }

  // Store the baseline once for rows converted from one-way that needed no write.
  for (const m of loaded.converted) {
    await env.DB.prepare(
      "UPDATE event_mappings SET origin = COALESCE(origin, 'a'), baseline = COALESCE(baseline, ?) WHERE profile_id = ? AND source_event_id = ?",
    )
      .bind(JSON.stringify(m.baseline), profile.id, m.aId)
      .run();
  }

  // 3. New events on either side.
  for (const [events, target, on] of [
    [plan.createOnB, b, "b"],
    [plan.createOnA, a, "a"],
  ] as const) {
    for (const e of events) {
      if (budget.left < 3) {
        pending++;
        continue;
      }
      const copy = toCopy(e, options, on);
      if (!("copy" in copy)) continue;
      const r = await target.write.create(e.id, copy.copy);
      if (r.status === "dest_deleted") continue;
      const aId = on === "b" ? e.id : r.id;
      const bId = on === "b" ? r.id : e.id;
      await saveMapping(aId, bId, on === "b" ? "a" : "b", syncedFields(e, options), "");
      result.created++;
    }
  }

  result.calls = budget.used;
  result.outcome = pending > 0 ? "partial" : "succeeded";
  await env.DB.prepare(
    `UPDATE sync_profiles SET last_run_at = ?1,
       last_success_at = CASE WHEN ?2 THEN ?1 ELSE last_success_at END,
       health_status = 'healthy', health_reason = NULL, updated_at = ?1
     WHERE id = ?3`,
  )
    .bind(now(), result.outcome === "succeeded" ? 1 : 0, profile.id)
    .run();
  if (pending > 0) result.more = true;
  return result;
}
