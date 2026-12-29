import { type CalendarEvent, type CopyOptions, isUnsupported, toCopy } from "@traghetto/core";
import type { IcsFeed } from "@traghetto/provider-ics";
import type { DestAdapter } from "../sync/adapters";
import { occurrenceKey, type SeriesMapping } from "../sync/series";

/** The part of a mapping needed to remove its copy. destId is empty when there is no copy. */
export interface Replaced {
  sourceId: string;
  destId: string;
}

/**
 * Copies in the wrong shape for what the feed says now (ADR 0015). A single event and a series
 * have the same id in a feed, the UID, so one can turn into the other; and a series can become one
 * that is not copied (cancelled, or private with private events skipped). These copies are removed
 * before anything new is written.
 */
export function replacedCopies(
  feed: IcsFeed,
  singles: Replaced[],
  series: SeriesMapping[],
  options: CopyOptions,
): Replaced[] {
  const isSeries = (e: CalendarEvent | "unreadable" | null) =>
    e !== null && e !== "unreadable" && e.kind === "series_master";
  const out = singles.filter((m) => isSeries(feed.find(m.sourceId)));
  for (const m of series) {
    const found = feed.find(m.sourceId);
    if (!found || found === "unreadable") continue;
    const s = feed.series(m.sourceId);
    const copied =
      !s || m.kind === "series_unsupported" || isUnsupported(s.rule)
        ? isSeries(found)
        : "copy" in toCopy({ ...s.master, kind: "single" }, options);
    if (!copied) out.push(m);
  }
  return out;
}

/** The destination as one changed series of a feed needs it. */
export function feedSeriesDest(
  dest: DestAdapter,
  existing: SeriesMapping | undefined,
  instances: CalendarEvent[],
  now: number,
): DestAdapter {
  // Not the id a single event with the same UID would get: a deleted copy keeps its shape.
  const key = (uid: string) => `${uid}#series`;
  const listed = new Set(instances.map(occurrenceKey));
  let keepPast = existing?.kind === "series";
  return {
    ...dest,
    async create(uid, copy) {
      keepPast = false;
      const r = await dest.create(key(uid), copy);
      // The id of a copy deleted earlier: the series is back in the feed, bring the copy back.
      if (r.status !== "exists" || (await dest.status(r.id)) === "active") return r;
      return {
        status: "written",
        id: await dest.recreate(r.id, key(uid), copy, String(now)),
      };
    },
    // A feed may stop listing what is past: hide those occurrences, or they would be cancelled.
    async listInstances(id, window) {
      const all = await dest.listInstances(id, window);
      if (!keepPast) return all;
      return all.filter((e) => {
        const at = e.originalStart ?? e.start;
        const start = Date.parse(at.kind === "date" ? at.date : at.dateTime);
        return start > now || listed.has(occurrenceKey(e));
      });
    },
  };
}
