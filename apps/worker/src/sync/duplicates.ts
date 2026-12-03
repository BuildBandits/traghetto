import type { EventTime, ProviderContext } from "@calendarbridge/core";
import {
  deleteGoogleCopy,
  type GoogleEventSummary,
  listGoogleEventsPage,
} from "@calendarbridge/provider-google";
import type { DuplicatePair, DuplicateScan } from "@calendarbridge/shared";
import { getAccessToken } from "../connections";
import type { Deps } from "../context";
import { type ProfileRow, syncWindow } from "./engine";

const MAX_PAGES = 20;
/**
 * Adoptions per request: one delete each. With the fresh scan (up to MAX_PAGES) and a token
 * refresh, this stays within the 50-subrequest limit of a request.
 */
export const MAX_ADOPT_PER_REQUEST = 25;

function instant(t: EventTime): string {
  return t.kind === "date" ? `d:${t.date}` : `t:${Date.parse(t.dateTime)}`;
}

/** Same subject (trimmed, case-insensitive) and same start and end instants. */
function matchKey(e: GoogleEventSummary): string {
  return `${e.subject.trim().toLowerCase()}|${instant(e.start)}|${instant(e.end)}`;
}

async function destContext(env: Env, deps: Deps, profile: ProfileRow): Promise<ProviderContext> {
  return {
    accessToken: await getAccessToken(env, deps, profile.b_connection_id, "google"),
    fetch: deps.fetch,
  };
}

/**
 * Pairs each CalendarBridge copy with at most one pre-existing destination event that looks
 * identical (spec section 23). Read-only. Copies of other profiles are never candidates.
 */
export async function scanDuplicates(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
): Promise<DuplicateScan> {
  const ctx = await destContext(env, deps, profile);
  const window = syncWindow(deps.now(), profile.window_past_days, profile.window_future_days);
  const events: GoogleEventSummary[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await listGoogleEventsPage(ctx, profile.b_calendar_id, window, pageToken);
    events.push(...page.events);
    pageToken = page.nextPageToken;
    if (!pageToken) break;
  }

  const { results } = await env.DB.prepare(
    "SELECT source_event_id, dest_event_id FROM event_mappings WHERE profile_id = ? AND status = 'active'",
  )
    .bind(profile.id)
    .all<{ source_event_id: string; dest_event_id: string }>();
  const sourceByDest = new Map(results.map((r) => [r.dest_event_id, r.source_event_id]));

  const candidates = new Map<string, GoogleEventSummary[]>();
  for (const e of events) {
    if (sourceByDest.has(e.id) || e.copyOfProfile) continue;
    const key = matchKey(e);
    candidates.set(key, [...(candidates.get(key) ?? []), e]);
  }

  const pairs: DuplicatePair[] = [];
  let unmatchedCopies = 0;
  for (const copy of events) {
    const sourceEventId = sourceByDest.get(copy.id);
    if (!sourceEventId) continue;
    const match = candidates.get(matchKey(copy))?.shift();
    if (!match) {
      unmatchedCopies++;
      continue;
    }
    pairs.push({
      sourceEventId,
      copyId: copy.id,
      existingId: match.id,
      subject: copy.subject,
      start: copy.start.kind === "date" ? copy.start.date : copy.start.dateTime,
      allDay: copy.start.kind === "date",
      existingRecurring: match.recurring,
    });
  }
  return { pairs, unmatchedCopies };
}

/**
 * Adopts confirmed pairs: deletes the CalendarBridge copy and points the mapping at the existing
 * event. Only pairs found again by a fresh scan are accepted. The stored content hash is kept, so
 * the adopted event is rewritten only when its source changes.
 */
export async function adoptDuplicates(
  env: Env,
  deps: Deps,
  profile: ProfileRow,
  requested: { sourceEventId: string; existingId: string }[],
): Promise<{ adopted: number; rejected: number }> {
  const scan = await scanDuplicates(env, deps, profile);
  const valid = new Map(scan.pairs.map((p) => [`${p.sourceEventId}\n${p.existingId}`, p]));
  const ctx = await destContext(env, deps, profile);
  let adopted = 0;
  for (const r of requested.slice(0, MAX_ADOPT_PER_REQUEST)) {
    const pair = valid.get(`${r.sourceEventId}\n${r.existingId}`);
    if (!pair) continue;
    await deleteGoogleCopy(ctx, profile.b_calendar_id, pair.copyId);
    await env.DB.prepare(
      `UPDATE event_mappings SET dest_event_id = ?, updated_at = ?
        WHERE profile_id = ? AND source_event_id = ? AND dest_event_id = ?`,
    )
      .bind(pair.existingId, deps.now(), profile.id, pair.sourceEventId, pair.copyId)
      .run();
    adopted++;
  }
  return { adopted, rejected: requested.length - adopted };
}
