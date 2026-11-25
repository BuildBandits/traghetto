import { type CopyEvent, type CopyOptions, copyHash, type SkipReason, toCopy } from "./copy";
import type { CalendarEvent, EventTime } from "./model";

/** A stored link between a source event and the copy CalendarBridge created (ADR 0008). */
export interface MappingState {
  sourceEventId: string;
  destEventId: string;
  contentHash: string;
  sourceStart: string;
  status: "active" | "dest_deleted" | "out_of_window";
}

export interface PlannedCreate {
  sourceEventId: string;
  sourceStart: string;
  copy: CopyEvent;
  hash: string;
}

export interface PlannedUpdate {
  mapping: MappingState;
  sourceStart: string;
  copy: CopyEvent;
  hash: string;
}

/** Copies the user deleted in the destination; recreated (ADR 0008 amendment). */
export type PlannedRecreate = PlannedUpdate;

/** Copies to remove because their source is still there but no longer qualifies. */
export interface PlannedRemoval {
  mapping: MappingState;
  reason: SkipReason;
}

export interface SyncPlan {
  creates: PlannedCreate[];
  updates: PlannedUpdate[];
  recreates: PlannedRecreate[];
  removals: PlannedRemoval[];
  /** Active copies whose source was not in the scan: look each up before deciding. */
  missing: MappingState[];
  unchanged: number;
  skipped: Partial<Record<SkipReason, number>>;
}

export function startKey(t: EventTime): string {
  return t.kind === "date" ? t.date : t.dateTime;
}

/**
 * Plans a one-way run from a complete scan of the source window. Pure: no I/O.
 * Only mapped copies are ever updated or removed; unmapped destination events are invisible here.
 */
export async function planOneWay(
  sourceEvents: CalendarEvent[],
  mappings: MappingState[],
  options: CopyOptions,
): Promise<SyncPlan> {
  const bySource = new Map(mappings.map((m) => [m.sourceEventId, m]));
  const seen = new Set<string>();
  const plan: SyncPlan = {
    creates: [],
    updates: [],
    recreates: [],
    removals: [],
    missing: [],
    unchanged: 0,
    skipped: {},
  };
  const skip = (reason: SkipReason) => {
    plan.skipped[reason] = (plan.skipped[reason] ?? 0) + 1;
  };

  for (const event of sourceEvents) {
    seen.add(event.id);
    const mapping = bySource.get(event.id);
    const result = toCopy(event, options);
    const sourceStart = startKey(event.start);

    if ("skip" in result) {
      // A deleted copy of an event that no longer qualifies needs no removal, only forgetting.
      if (mapping && mapping.status !== "dest_deleted") {
        plan.removals.push({ mapping, reason: result.skip });
      } else skip(result.skip);
      continue;
    }
    const hash = await copyHash(result.copy);
    if (mapping?.status === "dest_deleted") {
      // The user deleted the copy; the source still qualifies, so it comes back.
      plan.recreates.push({ mapping, sourceStart, copy: result.copy, hash });
    } else if (!mapping) {
      plan.creates.push({ sourceEventId: event.id, sourceStart, copy: result.copy, hash });
    } else if (mapping.contentHash !== hash || mapping.status === "out_of_window") {
      plan.updates.push({ mapping, sourceStart, copy: result.copy, hash });
    } else {
      plan.unchanged++;
    }
  }

  for (const mapping of mappings) {
    if (mapping.status === "active" && !seen.has(mapping.sourceEventId)) {
      plan.missing.push(mapping);
    }
  }
  return plan;
}

/** Bulk-deletion guard: more than max(5, 20 % of active copies) pauses the profile. */
export function exceedsDeleteThreshold(deletes: number, activeCopies: number): boolean {
  return deletes > Math.max(5, Math.ceil(activeCopies * 0.2));
}
