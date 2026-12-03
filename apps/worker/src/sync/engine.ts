import {
  type CalendarEvent,
  type CopyOptions,
  DEFAULT_COPY_OPTIONS,
  exceedsDeleteThreshold,
  type MappingState,
  planOneWay,
  type ProviderContext,
  ProviderError,
  type ProviderId,
  startKey,
  type SyncPlan,
} from "@calendarbridge/core";
import type { SyncJobMessage, SyncPreview } from "@calendarbridge/shared";
import { getAccessToken } from "../connections";
import { type Deps, randomId } from "../context";
import { type DestAdapter, destAdapter, type SourceAdapter, sourceAdapter } from "./adapters";
import { groupSeries, type SeriesGroup, type SeriesMapping, syncSeries } from "./series";

/** External calls allowed per run; the Free plan allows 50 per invocation (ADR 0003). */
export const CALL_BUDGET = 40;
export const MAX_SCAN_PAGES = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ProfileRow {
  id: string;
  user_id: string;
  name: string;
  direction: "a_to_b" | "b_to_a" | "bidirectional";
  a_connection_id: string;
  a_calendar_id: string;
  b_connection_id: string;
  b_calendar_id: string;
  window_past_days: number;
  window_future_days: number;
  sync_interval_minutes: number;
  options: string;
  enabled: number;
  previewed_at: number | null;
  health_status: string;
  health_reason: string | null;
  /** Set while the profile's copies are being removed before deleting it (ADR 0012). */
  removing_at: number | null;
}

export function parseOptions(json: string): CopyOptions {
  return { ...DEFAULT_COPY_OPTIONS, ...(JSON.parse(json) as Partial<CopyOptions>) };
}

/** Window boundaries at UTC midnight, so the window only moves once a day. */
export function syncWindow(now: number, pastDays: number, futureDays: number) {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return {
    timeMin: new Date(today - pastDays * DAY_MS).toISOString().replace(".000Z", "Z"),
    timeMax: new Date(today + (futureDays + 1) * DAY_MS).toISOString().replace(".000Z", "Z"),
  };
}

export function inWindow(start: string, window: { timeMin: string; timeMax: string }): boolean {
  // Date-only starts compare as midnight UTC; good enough for a day-granular window.
  const t = Date.parse(start.length === 10 ? `${start}T00:00:00Z` : start);
  return t >= Date.parse(window.timeMin) && t < Date.parse(window.timeMax);
}

export class Budget {
  used = 0;
  constructor(readonly max: number) {}
  get left() {
    return this.max - this.used;
  }
}

/** Wraps fetch so every outbound call (including token refreshes) counts against the budget. */
export function countingFetch(deps: Deps, budget: Budget): typeof fetch {
  return (input, init) => {
    budget.used++;
    return deps.fetch(input, init);
  };
}

interface Loaded {
  profile: ProfileRow;
  options: CopyOptions;
  window: { timeMin: string; timeMax: string };
  source: SourceAdapter;
  dest: DestAdapter;
  events: CalendarEvent[];
  mappings: MappingState[];
  plan: SyncPlan;
  series: {
    /** Groups whose instances changed since the last run (or new): reconcile them. */
    changed: { group: SeriesGroup; existing: SeriesMapping | undefined }[];
    /** Series copies whose source series is not in the window: check before deleting. */
    missing: SeriesMapping[];
    /** Series copies left over after switching to occurrences mode: remove. */
    obsolete: SeriesMapping[];
  };
}

async function loadAndPlan(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
  budget: Budget,
): Promise<Loaded> {
  const tz = await env.DB.prepare("SELECT time_zone FROM user_settings WHERE user_id = ?")
    .bind(profile.user_id)
    .first<string | null>("time_zone");
  const options = { ...parseOptions(profile.options), ...(tz && { timeZone: tz }) };
  const window = syncWindow(deps.now(), profile.window_past_days, profile.window_future_days);
  const fetchFn = countingFetch(deps, budget);
  const counted = { ...deps, fetch: fetchFn };
  const { results: conns } = await env.DB.prepare(
    "SELECT id, provider FROM connections WHERE id IN (?, ?)",
  )
    .bind(profile.a_connection_id, profile.b_connection_id)
    .all<{ id: string; provider: ProviderId }>();
  const providerOf = (id: string) => {
    const conn = conns.find((c) => c.id === id);
    if (!conn) throw new ProviderError("authentication_required", "Connection removed");
    return conn.provider;
  };
  const aProvider = providerOf(profile.a_connection_id);
  const bProvider = providerOf(profile.b_connection_id);
  const sourceCtx: ProviderContext = {
    accessToken: await getAccessToken(env, counted, profile.a_connection_id, aProvider),
    fetch: fetchFn,
  };
  const destCtx: ProviderContext = {
    accessToken: await getAccessToken(env, counted, profile.b_connection_id, bProvider),
    fetch: fetchFn,
  };
  const source = sourceAdapter(aProvider, sourceCtx, profile.a_calendar_id);
  const dest = destAdapter(bProvider, destCtx, profile.b_calendar_id, profile.id, options.timeZone);

  const events: CalendarEvent[] = [];
  let pageUrl: string | undefined;
  let pages = 0;
  do {
    if (++pages > MAX_SCAN_PAGES) {
      throw new ProviderError(
        "unexpected_error",
        "Source window too large to scan in one run; shorten the window",
      );
    }
    const page = await source.list(window, pageUrl);
    events.push(...page.events);
    pageUrl = page.next;
  } while (pageUrl);

  const { results } = await env.DB.prepare(
    `SELECT source_event_id, dest_event_id, content_hash, source_start, status, kind
       FROM event_mappings WHERE profile_id = ?`,
  )
    .bind(profile.id)
    .all<{
      source_event_id: string;
      dest_event_id: string;
      content_hash: string;
      source_start: string;
      status: MappingState["status"];
      kind: "event" | "series" | "series_unsupported";
    }>();
  const seriesRows: SeriesMapping[] = results
    .filter((r) => r.kind !== "event")
    .map((r) => ({
      sourceId: r.source_event_id,
      destId: r.dest_event_id,
      hash: r.content_hash,
      kind: r.kind as SeriesMapping["kind"],
    }));
  const allEventMappings = results
    .filter((r) => r.kind === "event")
    .map((r) => ({
      sourceEventId: r.source_event_id,
      destEventId: r.dest_event_id,
      contentHash: r.content_hash,
      sourceStart: r.source_start,
      status: r.status,
    }));
  const mappings: MappingState[] = allEventMappings;
  // Destination check (ADR 0008 amendment): copies the user deleted are missing from the
  // destination window; mark them so the planner recreates them. Only on a complete listing.
  const present = new Set<string>();
  let destPage: string | undefined;
  let destPages = 0;
  let destComplete = true;
  do {
    if (++destPages > MAX_SCAN_PAGES) {
      destComplete = false;
      break;
    }
    const page = await dest.listIds(window, destPage);
    for (const id of page.ids) present.add(id);
    destPage = page.next;
  } while (destPage);
  if (destComplete) {
    for (const m of mappings) {
      if (m.status === "active" && inWindow(m.sourceStart, window) && !present.has(m.destEventId)) {
        m.status = "dest_deleted";
      }
    }
  }
  // Series mode (ADR 0010): instances of convertible series are handled as series; instances of
  // series known to be unsupported stay single occurrences.
  const seriesMode = options.recurrence === "series";
  const bySource = new Map(seriesRows.map((m) => [m.sourceId, m]));
  const series: Loaded["series"] = { changed: [], missing: [], obsolete: [] };
  let singles = events;
  let mappingsForPlan = mappings;
  const occurrenceCopiesToRemove: MappingState[] = [];
  if (seriesMode) {
    const grouped = await groupSeries(events, options);
    const handled = grouped.groups.filter(
      (g) => bySource.get(g.masterId)?.kind !== "series_unsupported",
    );
    singles = [
      ...grouped.singles,
      ...grouped.groups.filter((g) => !handled.includes(g)).flatMap((g) => g.instances),
    ];
    for (const g of grouped.groups) {
      const existing = bySource.get(g.masterId);
      if (!existing || existing.hash !== g.hash) series.changed.push({ group: g, existing });
    }
    const inGroups = new Set(grouped.groups.map((g) => g.masterId));
    series.missing = seriesRows.filter((m) => !inGroups.has(m.sourceId));
    // Copies made per occurrence before switching to series mode are replaced by the series.
    const handledInstances = new Set(handled.flatMap((g) => g.instances.map((e) => e.id)));
    mappingsForPlan = mappings.filter((m) => {
      if (!handledInstances.has(m.sourceEventId)) return true;
      // Remove every occurrence copy row; deleting a copy that is already gone is harmless.
      occurrenceCopiesToRemove.push(m);
      return false;
    });
  } else {
    series.obsolete = seriesRows.filter((m) => m.kind === "series");
  }
  const plan = await planOneWay(singles, mappingsForPlan, options);
  for (const m of occurrenceCopiesToRemove)
    plan.removals.push({ mapping: m, reason: "series_master" });
  return { profile, options, window, source, dest, events, mappings, plan, series };
}

/** Same plan as a run, without writing anything. Marks the profile as previewed. */
export async function previewProfile(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
): Promise<SyncPreview> {
  const budget = new Budget(Number.MAX_SAFE_INTEGER);
  const { plan, window, mappings, options, series } = await loadAndPlan(env, deps, profile, budget);
  await env.DB.prepare("UPDATE sync_profiles SET previewed_at = ?, updated_at = ? WHERE id = ?")
    .bind(deps.now(), deps.now(), profile.id)
    .run();
  const active = mappings.filter((m) => m.status === "active").length;
  const possibleDeletes =
    plan.removals.length + (options.propagateDeletes ? plan.missing.length : 0);
  return {
    window,
    creates: plan.creates.length + plan.recreates.length,
    updates: plan.updates.length,
    removals: plan.removals.length,
    toVerify: plan.missing.length,
    unchanged: plan.unchanged,
    skipped: plan.skipped as Record<string, number>,
    sample: plan.creates
      .slice()
      .sort((a, b) => a.sourceStart.localeCompare(b.sourceStart))
      .slice(0, 50)
      .map((c) => ({
        subject: c.copy.subject,
        start: c.sourceStart,
        allDay: c.copy.start.kind === "date",
      })),
    bulkDeleteGuard: exceedsDeleteThreshold(possibleDeletes, active),
    series: {
      create: series.changed.filter((c) => !c.existing).length,
      update: series.changed.filter((c) => c.existing).length,
    },
  };
}

export interface RunResult {
  outcome: "succeeded" | "partial" | "failed" | "paused";
  created: number;
  updated: number;
  deleted: number;
  skipped: number;
  calls: number;
  errorCategory?: string;
  /** Sanitized: provider errors never carry tokens or response bodies. */
  errorMessage?: string;
  /** Work is left for a continuation (sent by the job runner once the lease is released). */
  more?: boolean;
}

/** One bounded slice of a one-way run (ADR 0008). Idempotent: a rerun continues the work. */
export async function runProfile(env: Env, deps: Deps, profile: ProfileRow): Promise<RunResult> {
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
  const loaded = await loadAndPlan(env, deps, profile, budget);
  const { plan, options, window, source, dest } = loaded;
  result.skipped = Object.values(plan.skipped).reduce((a, b) => a + (b ?? 0), 0);

  const mappingSql = {
    setStatus: (sourceId: string, status: MappingState["status"]) =>
      env.DB.prepare(
        "UPDATE event_mappings SET status = ?, updated_at = ? WHERE profile_id = ? AND source_event_id = ?",
      )
        .bind(status, now(), profile.id, sourceId)
        .run(),
    remove: (sourceId: string) =>
      env.DB.prepare("DELETE FROM event_mappings WHERE profile_id = ? AND source_event_id = ?")
        .bind(profile.id, sourceId)
        .run(),
    upsert: (
      sourceId: string,
      destId: string,
      hash: string,
      start: string,
      status: MappingState["status"],
    ) =>
      env.DB.prepare(
        `INSERT INTO event_mappings
           (profile_id, source_event_id, dest_event_id, content_hash, source_start, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT (profile_id, source_event_id) DO UPDATE SET
           dest_event_id = excluded.dest_event_id, content_hash = excluded.content_hash,
           source_start = excluded.source_start, status = excluded.status, updated_at = excluded.updated_at`,
      )
        .bind(profile.id, sourceId, destId, hash, start, status, now())
        .run(),
  };

  // 1. Missing sources: deleted, moved out of the window, or unknown. Never guess.
  const deletions: MappingState[] = [];
  let unresolved = 0;
  // Not looked up for lack of budget: they may all be deletions. The guard counts them, or a large
  // calendar emptied at once would be deleted step by step without ever reaching the threshold.
  let unchecked = 0;
  for (const m of plan.missing) {
    if (budget.left < 2) {
      unresolved++;
      unchecked++;
      continue;
    }
    const found = await source.get(m.sourceEventId);
    if (!found) deletions.push(m);
    else if (!inWindow(startKey(found.start), window)) {
      await mappingSql.setStatus(m.sourceEventId, "out_of_window");
    } else {
      // Exists inside the window but was not in the scan: inconsistent read, retry next run.
      unresolved++;
    }
  }

  // 2. Bulk-delete guard, unless the user confirmed this once.
  const toDelete = [
    ...plan.removals.map((r) => r.mapping),
    ...(options.propagateDeletes ? deletions : []),
  ];
  const active = loaded.mappings.filter((m) => m.status === "active").length;
  const possible = toDelete.length + (options.propagateDeletes ? unchecked : 0);
  if (exceedsDeleteThreshold(possible, active)) {
    if (profile.health_reason !== "bulk_delete_confirmed") {
      await env.DB.prepare(
        `UPDATE sync_profiles SET health_status = 'paused', health_reason = 'bulk_delete_confirmation',
           updated_at = ? WHERE id = ?`,
      )
        .bind(now(), profile.id)
        .run();
      return { ...result, outcome: "paused", calls: budget.used };
    }
  }
  if (!options.propagateDeletes) {
    // Keep the copies; stop tracking sources that are gone.
    for (const m of deletions) await mappingSql.remove(m.sourceEventId);
  }

  // 3. Writes, until the budget is spent. Each write is recorded immediately.
  let pending = 0;
  for (const m of toDelete) {
    if (budget.left < 1) {
      pending++;
      continue;
    }
    await dest.delete(m.destEventId);
    await mappingSql.remove(m.sourceEventId);
    result.deleted++;
  }
  for (const u of plan.updates) {
    if (budget.left < 1) {
      pending++;
      continue;
    }
    const r = await dest.patch(u.mapping.destEventId, u.copy);
    if (r.status === "dest_deleted")
      await mappingSql.setStatus(u.mapping.sourceEventId, "dest_deleted");
    else
      await mappingSql.upsert(
        u.mapping.sourceEventId,
        u.mapping.destEventId,
        u.hash,
        u.sourceStart,
        "active",
      );
    result.updated++;
  }
  for (const r of plan.recreates) {
    if (budget.left < 3) {
      pending++;
      continue;
    }
    const id = await dest.recreate(
      r.mapping.destEventId,
      r.mapping.sourceEventId,
      r.copy,
      String(now()),
    );
    await mappingSql.upsert(r.mapping.sourceEventId, id, r.hash, r.sourceStart, "active");
    result.created++;
  }
  for (const c of plan.creates) {
    if (budget.left < 3) {
      pending++;
      continue;
    }
    const r = await dest.create(c.sourceEventId, c.copy);
    if (r.status === "dest_deleted") continue;
    if (r.status === "exists") {
      // A previous run created it but did not record the mapping. Adopt it unless the user deleted it.
      if ((await dest.status(r.id)) !== "active") {
        await mappingSql.upsert(c.sourceEventId, r.id, c.hash, c.sourceStart, "dest_deleted");
        continue;
      }
      await dest.patch(r.id, c.copy);
    }
    await mappingSql.upsert(c.sourceEventId, r.id, c.hash, c.sourceStart, "active");
    result.created++;
  }

  // Series (ADR 0010).
  const saveSeries = (
    sourceId: string,
    destId: string,
    hash: string,
    kind: SeriesMapping["kind"],
  ) =>
    env.DB.prepare(
      `INSERT INTO event_mappings
         (profile_id, source_event_id, dest_event_id, content_hash, source_start, status, kind,
          created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, '', 'active', ?5, ?6, ?6)
       ON CONFLICT (profile_id, source_event_id) DO UPDATE SET dest_event_id = excluded.dest_event_id,
         content_hash = excluded.content_hash, kind = excluded.kind, status = 'active',
         updated_at = excluded.updated_at`,
    )
      .bind(profile.id, sourceId, destId, hash, kind, now())
      .run();
  for (const { group, existing } of loaded.series.changed) {
    if (budget.left < 8) {
      pending++;
      continue;
    }
    const out = await syncSeries(group, existing, source, dest, window, options);
    if (out.kind === "series") {
      await saveSeries(group.masterId, out.destId, group.hash, "series");
      if (existing?.kind === "series") result.updated++;
      else result.created++;
    } else if (out.kind === "series_unsupported") {
      // Copied as occurrences from the next run on; the reason goes to the logs.
      await saveSeries(group.masterId, "", group.hash, "series_unsupported");
      console.log(JSON.stringify({ event: "series_unsupported", reason: out.reason }));
      pending++;
    }
  }
  for (const m of [...loaded.series.missing, ...loaded.series.obsolete]) {
    if (budget.left < 3) {
      pending++;
      continue;
    }
    // Missing from the window: delete the copy only if the source series is really gone.
    const obsolete = loaded.series.obsolete.includes(m);
    if (!obsolete && (await source.getSeries(m.sourceId))) continue;
    if (m.kind === "series") await dest.delete(m.destId);
    await mappingSql.remove(m.sourceId);
    if (m.kind === "series") result.deleted++;
  }

  result.calls = budget.used;
  result.outcome = pending > 0 || unresolved > 0 ? "partial" : "succeeded";

  const done = now();
  await env.DB.prepare(
    `UPDATE sync_profiles SET last_run_at = ?1,
       last_success_at = CASE WHEN ?2 THEN ?1 ELSE last_success_at END,
       health_status = 'healthy',
       health_reason = NULL,
       updated_at = ?1
     WHERE id = ?3`,
  )
    .bind(done, result.outcome === "succeeded" ? 1 : 0, profile.id)
    .run();

  if (pending > 0) result.more = true;
  return result;
}

export async function recordRun(
  env: Env,
  profile: ProfileRow,
  trigger: SyncJobMessage["trigger"],
  startedAt: number,
  finishedAt: number,
  r: RunResult,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sync_runs (id, profile_id, user_id, trigger, started_at, finished_at, outcome,
       created, updated, deleted, skipped, provider_calls, error_category, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      randomId(),
      profile.id,
      profile.user_id,
      trigger,
      startedAt,
      finishedAt,
      r.outcome,
      r.created,
      r.updated,
      r.deleted,
      r.skipped,
      r.calls,
      r.errorCategory ?? null,
      r.errorMessage?.slice(0, 300) ?? null,
    )
    .run();
}
