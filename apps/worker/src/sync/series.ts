import {
  type CalendarEvent,
  type CopyEvent,
  type CopyOptions,
  type EventTime,
  isUnsupported,
  toCopy,
} from "@traghetto/core";
import { sha256Hex } from "@traghetto/security";
import type { DestAdapter, SourceAdapter } from "./adapters";

/**
 * Series handling for one-way profiles in "series" mode (ADR 0010).
 *
 * Source instances in the window are grouped by series. A fingerprint of each group decides
 * whether anything changed; only then the master is read and the copy and its occurrences are
 * reconciled. Occurrences are matched by their original start, never by provider instance ids.
 */

export interface SeriesMapping {
  sourceId: string;
  destId: string;
  hash: string;
  kind: "series" | "series_unsupported";
}

export interface SeriesGroup {
  masterId: string;
  instances: CalendarEvent[];
  hash: string;
}

const timeKey = (t: EventTime) =>
  t.kind === "date" ? `d:${t.date}` : `t:${Date.parse(t.dateTime)}`;
/** Identifies an occurrence by its original start. */
export const occurrenceKey = (e: CalendarEvent) => timeKey(e.originalStart ?? e.start);

/** Fingerprint of a group: what would be written for each occurrence, by original start. */
async function fingerprint(instances: CalendarEvent[], options: CopyOptions): Promise<string> {
  const rows = instances
    .map((e) => {
      const r = toCopy(e, options);
      return [occurrenceKey(e), "copy" in r ? r.copy : r.skip] as const;
    })
    .sort((x, y) => x[0].localeCompare(y[0]));
  return sha256Hex(JSON.stringify(rows));
}

export async function groupSeries(
  events: CalendarEvent[],
  options: CopyOptions,
): Promise<{ groups: SeriesGroup[]; singles: CalendarEvent[] }> {
  const byMaster = new Map<string, CalendarEvent[]>();
  const singles: CalendarEvent[] = [];
  for (const e of events) {
    if (e.seriesId) byMaster.set(e.seriesId, [...(byMaster.get(e.seriesId) ?? []), e]);
    else singles.push(e);
  }
  const groups: SeriesGroup[] = [];
  for (const [masterId, instances] of byMaster) {
    groups.push({ masterId, instances, hash: await fingerprint(instances, options) });
  }
  return { groups, singles };
}

export type SeriesOutcome =
  | { kind: "series"; destId: string }
  | { kind: "series_unsupported"; reason: string }
  | { kind: "gone" }
  | { kind: "pending" };

/** Same fields as the occurrence copy would have. */
function differs(dest: CalendarEvent, want: CopyEvent): boolean {
  return (
    dest.subject !== want.subject ||
    timeKey(dest.start) !== timeKey(want.start) ||
    timeKey(dest.end) !== timeKey(want.end) ||
    (dest.availability === "free") !== want.free ||
    (dest.visibility === "private" || dest.visibility === "confidential") !==
      (want.private === true)
  );
}

/**
 * Creates or updates the destination series for a changed group and reconciles its occurrences
 * in the window. Returns what the mapping should become. `recreate` (two-way only): bring back a
 * deleted copy, `oldId` directly, or when a create lands on a deleted copy's id.
 */
export async function syncSeries(
  group: SeriesGroup,
  existing: SeriesMapping | undefined,
  source: SourceAdapter,
  dest: DestAdapter,
  window: { timeMin: string; timeMax: string },
  options: CopyOptions,
  budget?: { left: number },
  recreate?: { oldId?: string; attempt: string },
): Promise<SeriesOutcome> {
  const series = await source.getSeries(group.masterId);
  if (!series) return { kind: "gone" };
  // Another profile's copy is not an original: nothing to copy (no loops between profiles).
  if (series.master.copyOf !== undefined) return { kind: "gone" };
  if (isUnsupported(series.rule))
    return { kind: "series_unsupported", reason: series.rule.unsupported };
  const master = toCopy({ ...series.master, kind: "single" }, options);
  if (!("copy" in master))
    return { kind: "series_unsupported", reason: `master skipped: ${master.skip}` };

  // DST: the copy repeats in the series' own zone, so 09:00 stays 09:00 across clock changes.
  const zone = series.timeZone ?? options.timeZone;
  const inZone = (t: EventTime): EventTime =>
    t.kind === "dateTime" && zone ? { ...t, timeZone: zone } : t;
  const copy: CopyEvent = {
    ...master.copy,
    start: inZone(master.copy.start),
    end: inZone(master.copy.end),
    recurrence: series.rule,
  };

  let destId: string;
  if (existing?.kind === "series") {
    const r = await dest.patch(existing.destId, copy);
    if (r.status === "dest_deleted") {
      const created = await dest.create(group.masterId, copy);
      if (created.status === "dest_deleted") return { kind: "gone" };
      destId = created.id;
    } else destId = existing.destId;
  } else if (recreate?.oldId) {
    destId = await dest.recreate(recreate.oldId, group.masterId, copy, recreate.attempt);
  } else {
    const created = await dest.create(group.masterId, copy);
    if (created.status === "dest_deleted") return { kind: "gone" };
    destId = created.id;
    if (recreate && created.status === "exists" && (await dest.status(destId)) !== "active") {
      destId = await dest.recreate(destId, group.masterId, copy, recreate.attempt);
    }
  }

  // Occurrences: patch the ones that differ, cancel the ones the source no longer has.
  const wanted = new Map<string, CopyEvent>();
  for (const e of group.instances) {
    const r = toCopy(e, options);
    if ("copy" in r)
      wanted.set(occurrenceKey(e), {
        ...r.copy,
        start: inZone(r.copy.start),
        end: inZone(r.copy.end),
      });
  }
  for (const inst of await dest.listInstances(destId, window)) {
    const want = wanted.get(occurrenceKey(inst));
    if (budget && budget.left < 2 && (!want || differs(inst, want))) return { kind: "pending" };
    if (!want) {
      await dest.delete(inst.id);
    } else if (differs(inst, want)) {
      await dest.patchFields(inst.id, {
        subject: want.subject,
        start: want.start,
        end: want.end,
        free: want.free,
        private: want.private === true,
      });
    }
  }
  return { kind: "series", destId };
}
