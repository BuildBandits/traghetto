import type { ProviderContext, SourceId } from "@traghetto/core";
import { readFeed } from "@traghetto/provider-ics";
import { getAccessToken } from "../connections";
import type { Deps } from "../context";
import { fetchIcs } from "../ics/fetch";
import { openIcsUrl } from "../ics/link";
import { type SourceAdapter, sourceAdapter } from "./adapters";

/** Opens a calendar for reading: an account's calendar, or a calendar link (ADR 0015). */
export async function openSource(
  env: Env,
  deps: Deps,
  at: {
    userId: string;
    connection: { id: string; provider: SourceId };
    calendarId: string;
    /** The user's zone, for feed times without one. */
    timeZone?: string | undefined;
  },
  window: { timeMin: string; timeMax: string },
): Promise<SourceAdapter> {
  const { id, provider } = at.connection;
  if (provider !== "ics") {
    const ctx: ProviderContext = {
      accessToken: await getAccessToken(env, deps, id, provider),
      fetch: deps.fetch,
    };
    return sourceAdapter(provider, ctx, at.calendarId);
  }
  const text = await fetchIcs(deps.fetch, await openIcsUrl(env, id));
  const feed = readFeed(text, window, {
    calendarId: at.calendarId,
    copyUids: await copyUids(env, at.userId),
    ...(at.timeZone && { timeZone: at.timeZone }),
  });
  return {
    feed,
    list: async () => ({ events: feed.events }),
    get: async (eventId) => {
      const found = feed.find(eventId);
      return found === "unreadable" ? null : found;
    },
    getSeries: async (uid) => feed.series(uid),
  };
}

/** UIDs of the user's copies as they appear in a feed: feeds do not carry the copy marker. */
async function copyUids(env: Env, userId: string): Promise<Set<string>> {
  const [google, microsoft] = await env.DB.batch<{ uid: string }>([
    // Google builds the UID from the event id. Ids of Microsoft copies are here too, harmless.
    env.DB.prepare(
      `SELECT CASE WHEN m.origin = 'b' THEN m.source_event_id ELSE m.dest_event_id END
          || '@google.com' AS uid
         FROM event_mappings m JOIN sync_profiles p ON p.id = m.profile_id WHERE p.user_id = ?`,
    ).bind(userId),
    env.DB.prepare(
      `SELECT u.ical_uid AS uid FROM copy_ical_uids u
         JOIN sync_profiles p ON p.id = u.profile_id WHERE p.user_id = ?`,
    ).bind(userId),
  ]);
  return new Set([...google!.results, ...microsoft!.results].map((r) => r.uid));
}

/** Remembers the UID Microsoft gave to a copy, for copyUids. */
export function copyUidRecorder(env: Env, profileId: string) {
  return async (uid: string): Promise<void> => {
    await env.DB.prepare(
      "INSERT INTO copy_ical_uids (profile_id, ical_uid) VALUES (?, ?) ON CONFLICT DO NOTHING",
    )
      .bind(profileId, uid)
      .run();
  };
}
