import type { MappingState } from "@traghetto/core";
import type { IcsFeed } from "@traghetto/provider-ics";

/**
 * What to do with the copy of an event that the window scan of a feed did not return (ADR 0015).
 * A feed drops old events as time passes, so only an event that has not started yet was deleted.
 * All-day events count from midnight UTC, like everywhere in the window logic.
 */
export function missingFromFeed(
  m: MappingState,
  feed: IcsFeed,
  now: number,
): "delete" | "stop_tracking" | "keep" {
  const found = feed.find(m.sourceEventId);
  if (found === "unreadable") return "keep";
  // Still in the feed: it moved out of the window.
  if (found) return "stop_tracking";
  return Date.parse(m.sourceStart) > now ? "delete" : "stop_tracking";
}
