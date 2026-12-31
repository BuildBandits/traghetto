import { type ProviderContext, ProviderError, type ProviderId } from "@traghetto/core";
import { getAccessToken } from "../connections";
import type { Deps } from "../context";
import { destAdapter, sourceAdapter } from "./adapters";
import { Budget, CALL_BUDGET, countingFetch, type ProfileRow } from "./engine";

/** Calls per copy: read it to check the marker, then delete it. */
const CALLS_PER_COPY = 2;

export interface CleanupResult {
  deleted: number;
  /** Mappings dropped without a delete: copy already gone, or not marked as this profile's. */
  kept: number;
  /** Copies left for a continuation. */
  remaining: number;
}

/**
 * One bounded slice of removing a profile's copies (ADR 0012). Only events that still carry this
 * profile's copy marker are deleted: an event adopted by Find duplicates, or an original, is never
 * touched. Deletes the profile once no mapping is left. Idempotent: a rerun continues the work.
 */
export async function runCleanup(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
): Promise<CleanupResult> {
  const result: CleanupResult = { deleted: 0, kept: 0, remaining: 0 };
  // Rows without a copy to look at go first, without provider calls.
  await env.DB.prepare(
    `DELETE FROM event_mappings WHERE profile_id = ?
       AND (status = 'dest_deleted' OR kind = 'series_unsupported')`,
  )
    .bind(profile.id)
    .run();

  const budget = new Budget(CALL_BUDGET);
  const fetchFn = countingFetch(deps, budget);
  const counted = { ...deps, fetch: fetchFn };
  const { results: conns } = await env.DB.prepare(
    "SELECT id, kind AS provider, access FROM connections WHERE id IN (?, ?)",
  )
    .bind(profile.a_connection_id, profile.b_connection_id)
    .all<{ id: string; provider: ProviderId; access: string }>();
  const sides = new Map<
    "a" | "b",
    { read: ReturnType<typeof sourceAdapter>; del: (id: string) => Promise<void> }
  >();
  const side = async (which: "a" | "b") => {
    const existing = sides.get(which);
    if (existing) return existing;
    const connId = which === "a" ? profile.a_connection_id : profile.b_connection_id;
    const calendarId = which === "a" ? profile.a_calendar_id : profile.b_calendar_id;
    const conn = conns.find((c) => c.id === connId);
    if (!conn) throw new ProviderError("authentication_required", "Connection removed");
    if (conn.access !== "readwrite") {
      throw new ProviderError("authorization_denied", "The account is read-only");
    }
    const ctx: ProviderContext = {
      accessToken: await getAccessToken(env, counted, connId, conn.provider),
      fetch: fetchFn,
    };
    const dest = destAdapter(conn.provider, ctx, calendarId, profile.id, undefined);
    const made = { read: sourceAdapter(conn.provider, ctx, calendarId), del: dest.delete };
    sides.set(which, made);
    return made;
  };

  const { results: rows } = await env.DB.prepare(
    `SELECT source_event_id, dest_event_id, origin FROM event_mappings
      WHERE profile_id = ? LIMIT ?`,
  )
    .bind(profile.id, Math.floor(CALL_BUDGET / CALLS_PER_COPY))
    .all<{ source_event_id: string; dest_event_id: string; origin: string | null }>();

  for (const row of rows) {
    // Token refreshes count too: stop while a whole copy still fits.
    if (budget.left < CALLS_PER_COPY + 2) break;
    // One-way copies and two-way copies born on A live on B; those born on B live on A.
    const where = profile.direction === "bidirectional" && row.origin === "b" ? "a" : "b";
    const copyId = where === "a" ? row.source_event_id : row.dest_event_id;
    if (copyId) {
      const s = await side(where);
      const event = await s.read.get(copyId);
      if (event?.copyOf === profile.id) {
        await s.del(copyId);
        result.deleted++;
      } else {
        result.kept++;
      }
    } else {
      result.kept++;
    }
    await env.DB.prepare("DELETE FROM event_mappings WHERE profile_id = ? AND source_event_id = ?")
      .bind(profile.id, row.source_event_id)
      .run();
  }

  result.remaining =
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM event_mappings WHERE profile_id = ?")
      .bind(profile.id)
      .first<number>("n")) ?? 0;
  if (result.remaining === 0) {
    await env.DB.prepare("DELETE FROM sync_profiles WHERE id = ?").bind(profile.id).run();
  }
  return result;
}
