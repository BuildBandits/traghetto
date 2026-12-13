import {
  type CalendarEvent,
  type CopyEvent,
  type CopyOptions,
  privateCopiesOn,
  canonicalSubject,
  changedSinceBaseline,
  type EventTime,
  initialSeriesBaseline,
  isUnsupported,
  mergeSeries,
  occurrenceKey,
  type OccurrenceRow,
  planOccurrences,
  ProviderError,
  ruleKey,
  type SeriesBaseline,
  type SeriesConflict,
  type SeriesSide,
  seenKey,
  type Side,
  type SideEvent,
  sideFields,
  syncedFields,
  toCopy,
  type TwoWayMapping,
} from "@traghetto/core";
import { sha256Hex } from "@traghetto/security";
import type { DestAdapter, SeriesMaster, SourceAdapter } from "./adapters";
import type { Budget } from "./engine";
import { syncSeries } from "./series";

/** Two-way recurring series: I/O around the pure planning in core (docs/architecture/two-way-series.md). */

export interface SideIO {
  read: SourceAdapter;
  write: DestAdapter;
}

export interface SeriesContext {
  env: Env;
  profileId: string;
  userId: string;
  options: CopyOptions;
  window: { timeMin: string; timeMax: string };
  a: SideIO;
  b: SideIO;
  budget: Budget;
  now: () => number;
}

export interface SeriesPair {
  aId: string;
  bId: string;
  origin: Side;
  kind: "series" | "series_unsupported";
  baseline: SeriesBaseline | null;
  hash: string;
}

export interface SeriesPlan {
  singlesA: SideEvent[];
  singlesB: SideEvent[];
  /** Instance ids handled by the series path: their per-event mappings stay out of planTwoWay. */
  seriesInstanceIds: Set<string>;
  sync: { pair: SeriesPair; aInst: SideEvent[]; bInst: SideEvent[] }[];
  /** Rows left by one-way mode (no baseline): baselined from the original, origin a. */
  adopt: { pair: SeriesPair; aInst: SideEvent[]; bInst: SideEvent[] }[];
  create: { from: Side; series: SeriesMaster; instances: SideEvent[]; replaces: TwoWayMapping[] }[];
  /** Pairs with one side absent from the scan (that side's list is empty). */
  missing: { pair: SeriesPair; aInst: SideEvent[]; bInst: SideEvent[] }[];
  unsupported: { from: Side; masterId: string; reason: string }[];
  obsolete: SeriesPair[];
  pending: number;
}

export type MissingDecision =
  | { kind: "drop"; pair: SeriesPair }
  | { kind: "delete"; pair: SeriesPair; side: Side; id: string }
  | { kind: "recreate"; pair: SeriesPair; survivor: Side; series: SeriesMaster };

export type ConflictWriter = (
  aId: string,
  bId: string,
  origin: Side,
  c: SeriesConflict,
) => Promise<void>;

/** Row key of a series first seen on B whose rule cannot be converted (no A master exists). */
const unsupportedBKey = (bMasterId: string) => `unsupported:b:${bMasterId}`;
/** Calls createPair needs to start: create (or restore) + list + getSeries + list + margin. */
const CREATE_MIN = 8;
/** Budget reserved per planned create: one createPair plus a margin. */
const CREATE_COST = CREATE_MIN + 1;
/** Calls syncPair needs to start: 2 master reads, up to 2 writes, 2 re-reads, 2 lists. */
const SYNC_MIN = 8;
const other = (s: Side): Side => (s === "a" ? "b" : "a");
const io = (ctx: SeriesContext, s: Side) => (s === "a" ? ctx.a : ctx.b);

const toSide = (s: SeriesMaster): SeriesSide => ({
  master: s.master,
  rule: s.rule,
  ...(s.timeZone && { timeZone: s.timeZone }),
  protectedMeeting: s.master.protectedMeeting === true,
});

const asSideEvent = (e: CalendarEvent): SideEvent => ({
  event: e,
  protectedMeeting: e.protectedMeeting === true,
  isCopy: e.copyOf !== undefined,
});

async function fingerprint(instances: SideEvent[], options: CopyOptions): Promise<string> {
  const rows = instances
    .map((e) => [occurrenceKey(e.event), syncedFields(e.event, options)] as const)
    .sort((x, y) => x[0].localeCompare(y[0]));
  return sha256Hex(JSON.stringify(rows));
}

function groupBySeries(events: SideEvent[]) {
  const groups = new Map<string, SideEvent[]>();
  const singles: SideEvent[] = [];
  for (const e of events) {
    const id = e.event.seriesId;
    if (id) groups.set(id, [...(groups.get(id) ?? []), e]);
    else singles.push(e);
  }
  return { groups, singles };
}

export async function loadSeriesPairs(env: Env, profileId: string): Promise<SeriesPair[]> {
  const { results } = await env.DB.prepare(
    `SELECT source_event_id, dest_event_id, origin, baseline, content_hash, kind FROM event_mappings
      WHERE profile_id = ? AND status = 'active' AND kind IN ('series', 'series_unsupported')`,
  )
    .bind(profileId)
    .all<{
      source_event_id: string;
      dest_event_id: string;
      origin: Side | null;
      baseline: string | null;
      content_hash: string;
      kind: "series" | "series_unsupported";
    }>();
  return results.map((r) => ({
    aId: r.source_event_id,
    bId: r.dest_event_id,
    origin: r.origin ?? "a",
    kind: r.kind,
    baseline: r.baseline ? (JSON.parse(r.baseline) as SeriesBaseline) : null,
    hash: r.content_hash,
  }));
}

async function savePair(ctx: SeriesContext, p: SeriesPair) {
  await ctx.env.DB.prepare(
    `INSERT INTO event_mappings (profile_id, source_event_id, dest_event_id, content_hash, source_start,
       status, origin, baseline, kind, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, '', 'active', ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT (profile_id, source_event_id) DO UPDATE SET dest_event_id = excluded.dest_event_id,
       content_hash = excluded.content_hash, origin = excluded.origin, baseline = excluded.baseline,
       kind = excluded.kind, status = 'active', updated_at = excluded.updated_at`,
  )
    .bind(
      ctx.profileId,
      p.aId,
      p.bId,
      p.hash,
      p.origin,
      p.baseline ? JSON.stringify(p.baseline) : null,
      p.kind,
      ctx.now(),
    )
    .run();
}

async function dropPair(ctx: SeriesContext, aId: string) {
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(
      "DELETE FROM event_mappings WHERE profile_id = ? AND source_event_id = ?",
    ).bind(ctx.profileId, aId),
    ctx.env.DB.prepare(
      "DELETE FROM series_occurrences WHERE profile_id = ? AND a_master_id = ?",
    ).bind(ctx.profileId, aId),
  ]);
}

async function loadOccurrences(ctx: SeriesContext, aMasterId: string): Promise<OccurrenceRow[]> {
  const { results } = await ctx.env.DB.prepare(
    `SELECT original_start, a_event_id, b_event_id, baseline, cancelled FROM series_occurrences
      WHERE profile_id = ? AND a_master_id = ?`,
  )
    .bind(ctx.profileId, aMasterId)
    .all<{
      original_start: string;
      a_event_id: string | null;
      b_event_id: string | null;
      baseline: string;
      cancelled: number;
    }>();
  return results.map((r) => ({
    originalStart: r.original_start,
    aId: r.a_event_id,
    bId: r.b_event_id,
    baseline: JSON.parse(r.baseline),
    cancelled: r.cancelled === 1,
  }));
}

async function saveOccurrences(ctx: SeriesContext, aMasterId: string, rows: OccurrenceRow[]) {
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(
      "DELETE FROM series_occurrences WHERE profile_id = ? AND a_master_id = ?",
    ).bind(ctx.profileId, aMasterId),
    ...rows.map((r) =>
      ctx.env.DB.prepare(
        `INSERT INTO series_occurrences (profile_id, a_master_id, original_start, a_event_id, b_event_id, baseline, cancelled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        ctx.profileId,
        aMasterId,
        r.originalStart,
        r.aId,
        r.bId,
        JSON.stringify(r.baseline),
        r.cancelled ? 1 : 0,
        ctx.now(),
      ),
    ),
  ]);
}

/** Read-only: which series to sync, create, check or dissolve. Reads masters of unpaired series. */
export async function planSeries(
  ctx: SeriesContext,
  aEvents: SideEvent[],
  bEvents: SideEvent[],
  pairs: SeriesPair[],
  eventMappings: TwoWayMapping[],
  seriesMode: boolean,
  forPreview = false,
): Promise<SeriesPlan> {
  const plan: SeriesPlan = {
    singlesA: [],
    singlesB: [],
    seriesInstanceIds: new Set(),
    sync: [],
    adopt: [],
    create: [],
    missing: [],
    unsupported: [],
    obsolete: [],
    pending: 0,
  };
  if (!seriesMode) {
    // Occurrences mode: dissolve series pairs; skip their copies' instances in this run.
    plan.obsolete = pairs.filter((p) => p.kind === "series");
    const copyMasters = new Set(plan.obsolete.map((p) => (p.origin === "a" ? p.bId : p.aId)));
    const keep = (e: SideEvent) => !e.event.seriesId || !copyMasters.has(e.event.seriesId);
    plan.singlesA = aEvents.filter(keep);
    plan.singlesB = bEvents.filter(keep);
    return plan;
  }

  const gA = groupBySeries(aEvents);
  const gB = groupBySeries(bEvents);
  const series = pairs.filter((p) => p.kind === "series");
  const pairedA = new Set(series.map((p) => p.aId));
  const pairedB = new Set(series.map((p) => p.bId));
  const unsupportedA = new Set(
    pairs.filter((p) => p.kind === "series_unsupported").map((p) => p.aId),
  );
  const unsupportedB = new Set(
    pairs
      .filter((p) => p.kind === "series_unsupported" && p.aId.startsWith("unsupported:b:"))
      .map((p) => p.bId),
  );
  plan.singlesA = [...gA.singles];
  plan.singlesB = [...gB.singles];
  const claim = (list: SideEvent[]) => list.forEach((e) => plan.seriesInstanceIds.add(e.event.id));

  for (const p of series) {
    const aInst = gA.groups.get(p.aId);
    const bInst = gB.groups.get(p.bId);
    if (aInst) claim(aInst);
    if (bInst) claim(bInst);
    if (!aInst && !bInst) continue; // out of the window on both sides: nothing to look at
    if (!aInst || !bInst) {
      plan.missing.push({ pair: p, aInst: aInst ?? [], bInst: bInst ?? [] });
      continue;
    }
    if (!p.baseline) {
      plan.adopt.push({ pair: p, aInst, bInst });
      continue;
    }
    const hash = `${await fingerprint(aInst, ctx.options)}|${await fingerprint(bInst, ctx.options)}`;
    if (hash !== p.hash) plan.sync.push({ pair: p, aInst, bInst });
  }

  for (const [from, groups, paired, unsupported, singles] of [
    ["a", gA.groups, pairedA, unsupportedA, plan.singlesA],
    ["b", gB.groups, pairedB, unsupportedB, plan.singlesB],
  ] as const) {
    for (const [masterId, instances] of groups) {
      if (paired.has(masterId)) continue;
      if (unsupported.has(masterId)) {
        singles.push(...instances);
        continue;
      }
      claim(instances);
      // Reserve budget for creating what was already read, or reads starve every create. The
      // preview only reads, up to its budget.
      const reserve = forPreview ? 1 : 6 + CREATE_COST * (plan.create.length + 1);
      if (ctx.budget.left < reserve) {
        plan.pending++;
        continue;
      }
      const s = await io(ctx, from).read.getSeries(masterId);
      if (!s || s.master.copyOf !== undefined) continue; // gone, or a copy (ours or another profile's)
      if (isUnsupported(s.rule)) {
        plan.unsupported.push({ from, masterId, reason: s.rule.unsupported });
        instances.forEach((e) => plan.seriesInstanceIds.delete(e.event.id));
        singles.push(...instances);
        continue;
      }
      const ids = new Set(instances.map((e) => e.event.id));
      plan.create.push({
        from,
        series: s,
        instances,
        replaces: eventMappings.filter((m) => ids.has(from === "a" ? m.aId : m.bId)),
      });
    }
  }
  return plan;
}

/** Reads the masters of pairs missing from a scan and decides what happens to them. */
export async function decideMissing(
  ctx: SeriesContext,
  plan: SeriesPlan,
): Promise<{ decisions: MissingDecision[]; pending: number }> {
  const decisions: MissingDecision[] = [];
  let pending = 0;
  for (const item of plan.missing) {
    const { pair } = item;
    if (ctx.budget.left < 4) {
      pending++;
      continue;
    }
    const sA = await ctx.a.read.getSeries(pair.aId);
    const sB = await ctx.b.read.getSeries(pair.bId);
    if (!sA && !sB) {
      decisions.push({ kind: "drop", pair });
      continue;
    }
    if (sA && sB) {
      // Out of the window on one side ("end series", a split): a series-level change still syncs.
      if (!pair.baseline) continue;
      const d = mergeSeries(pair.origin, pair.baseline, toSide(sA), toSide(sB), ctx.options);
      const w = d.kind === "merge" ? [d.writeA, d.writeB] : [];
      if (d.kind === "unsupported" || w.some((x) => x.master || x.rule)) plan.sync.push(item);
      continue;
    }
    const survivor: Side = sA ? "a" : "b";
    const s = (sA ?? sB)!;
    // A Google birthday the profile no longer copies: forget the pair instead of recreating the
    // copy (a birthday itself is never deleted).
    if (s.master.birthday && !("copy" in toCopy({ ...s.master, kind: "single" }, ctx.options))) {
      decisions.push({ kind: "drop", pair });
      continue;
    }
    if (!pair.baseline) {
      // Left by one-way mode: original kept, copy gone -> recreate; original gone -> delete the copy.
      decisions.push(
        survivor === "a"
          ? { kind: "recreate", pair, survivor, series: s }
          : { kind: "delete", pair, side: survivor, id: s.master.id },
      );
      continue;
    }
    const base = pair.baseline;
    const mapping: TwoWayMapping = {
      aId: pair.aId,
      bId: pair.bId,
      origin: pair.origin,
      baseline: base.master,
    };
    const ruleChanged = !isUnsupported(s.rule) && ruleKey(s.rule) !== base.seen[survivor];
    if (
      s.master.protectedMeeting ||
      ruleChanged ||
      changedSinceBaseline(mapping, survivor, s.master, ctx.options)
    ) {
      decisions.push({ kind: "recreate", pair, survivor, series: s });
    } else {
      decisions.push({ kind: "delete", pair, side: survivor, id: s.master.id });
    }
  }
  return { decisions, pending };
}

/** Deletions this run would make through the series path, for the bulk-delete guard. */
export function seriesDeleteCount(plan: SeriesPlan, decisions: MissingDecision[]): number {
  return (
    plan.obsolete.length +
    decisions.filter((d) => d.kind === "delete").length +
    plan.create.reduce((n, c) => n + c.replaces.length, 0)
  );
}

function inZone(t: EventTime, zone: string | undefined): EventTime {
  return t.kind === "dateTime" && zone ? { ...t, timeZone: zone } : t;
}

/** Master fields for one side; start/end only when they change or a rule is written. */
function masterFields(
  base: SeriesBaseline,
  side: Side,
  origin: Side,
  current: CalendarEvent,
  originMaster: CalendarEvent,
  withRule: boolean,
  options: CopyOptions,
): Partial<CopyEvent> {
  const f = sideFields(base.master, side, origin, originMaster, options);
  const cur = syncedFields(current, options);
  const zone = base.timeZone ?? options.timeZone;
  const out: Partial<CopyEvent> = {
    subject: f.subject!,
    free: f.free!,
    ...(f.location !== undefined && { location: f.location }),
    ...(f.private && { private: true }),
  };
  if (withRule || cur.start !== base.master.start || cur.end !== base.master.end) {
    out.start = inZone(f.start!, zone);
    out.end = inZone(f.end!, zone);
  }
  if (withRule) out.recurrence = base.rule;
  return out;
}

/** A real rejection of the write (not a transient or auth error): the series cannot be written. */
const rejected = (e: ProviderError) =>
  e.category === "unexpected_error" &&
  (e.status === undefined ||
    (e.status >= 400 && e.status < 500 && e.status !== 404 && e.status !== 409));

/** Turns a pair into series_unsupported: removes the copy series; instances go per occurrence. */
async function markUnsupported(ctx: SeriesContext, pair: SeriesPair, reason: string) {
  const copySide = other(pair.origin);
  await io(ctx, copySide).write.delete(copySide === "a" ? pair.aId : pair.bId);
  await dropPair(ctx, pair.aId);
  const originId = pair.origin === "a" ? pair.aId : pair.bId;
  await savePair(ctx, {
    aId: pair.origin === "a" ? originId : unsupportedBKey(originId),
    bId: pair.origin === "a" ? "" : originId,
    origin: pair.origin,
    kind: "series_unsupported",
    baseline: null,
    hash: "",
  });
  console.log(JSON.stringify({ event: "series_unsupported", reason }));
}

async function syncPair(
  ctx: SeriesContext,
  item: SeriesPlan["sync"][number],
  recordConflict: ConflictWriter,
): Promise<{ status: "done" | "pending" | "skip"; updated: number; deleted: number }> {
  const none = { updated: 0, deleted: 0 };
  if (ctx.budget.left < SYNC_MIN) return { status: "pending", ...none };
  const { pair } = item;
  const sA = await ctx.a.read.getSeries(pair.aId);
  const sB = await ctx.b.read.getSeries(pair.bId);
  if (!sA || !sB) return { status: "skip", ...none }; // the next run's missing check decides
  const d = mergeSeries(pair.origin, pair.baseline!, toSide(sA), toSide(sB), ctx.options);
  if (d.kind === "unsupported") {
    await markUnsupported(ctx, pair, d.reason);
    return { status: "done", ...none };
  }
  const originMaster = pair.origin === "a" ? sA.master : sB.master;
  let updated = 0;
  // A master start or rule written: occurrence keys may shift, so nothing counts as cancelled.
  let shifted = false;
  for (const [side, w, current] of [
    ["a", d.writeA, sA.master],
    ["b", d.writeB, sB.master],
  ] as const) {
    if (!w.master && !w.rule) continue;
    const id = side === "a" ? pair.aId : pair.bId;
    const fields = masterFields(
      d.baseline,
      side,
      pair.origin,
      current,
      originMaster,
      w.rule,
      ctx.options,
    );
    if (fields.start) shifted = true;
    let r: Awaited<ReturnType<DestAdapter["patchFields"]>>;
    try {
      r = await io(ctx, side).write.patchFields(id, fields);
    } catch (err) {
      if (!(err instanceof ProviderError) || !rejected(err)) throw err;
      await markUnsupported(ctx, pair, `master write rejected: ${err.message}`);
      return { status: "done", ...none };
    }
    // Deleted since the scan: the next run's missing check decides.
    if (r.status === "dest_deleted") return { status: "skip", updated, deleted: 0 };
    if (w.rule) {
      // An unsupported read-back is remembered as such, so it is not re-applied every run.
      const fresh = await io(ctx, side).read.getSeries(id);
      if (fresh) d.baseline.seen[side] = seenKey(fresh.rule);
    }
    updated = 1;
  }
  for (const c of d.conflicts) await recordConflict(pair.aId, pair.bId, pair.origin, c);
  // The new master baseline is stored now, so an interrupted run never re-merges the rule.
  await savePair(ctx, { ...pair, baseline: d.baseline });

  const relist = async (side: Side, id: string, scanned: SideEvent[], written: boolean) =>
    written
      ? (await io(ctx, side).write.listInstances(id, ctx.window)).map((e) => asSideEvent(e))
      : scanned;
  const aInst = await relist("a", pair.aId, item.aInst, d.writeA.master || d.writeA.rule);
  const bInst = await relist("b", pair.bId, item.bInst, d.writeB.master || d.writeB.rule);
  // A side that had instances and now lists none was most likely deleted meanwhile: wait.
  if ((!aInst.length && item.aInst.length) || (!bInst.length && item.bInst.length)) {
    return { status: "skip", updated, deleted: 0 };
  }
  const rows = await loadOccurrences(ctx, pair.aId);
  const plan = (keep: Set<string>) =>
    planOccurrences(
      pair.origin,
      rows.filter((r) => !keep.has(r.originalStart)),
      aInst,
      bInst,
      ctx.options,
      originMaster.protectedMeeting === true,
      shifted,
    );
  let occ = plan(new Set());
  const cancels = occ.actions.flatMap((x) =>
    (x.kind === "cancel" || x.kind === "settle") && x.verifyId ? [x] : [],
  );
  const writes = occ.actions.filter((x) => x.kind === "patch" || x.kind === "cancel").length;
  if (ctx.budget.left < writes + cancels.length + 1) {
    return { status: "pending", updated, deleted: 0 };
  }
  // Scans filter by actual start: an occurrence counts as cancelled only once verified gone.
  const kept: OccurrenceRow[] = [];
  for (const c of cancels) {
    const e = await io(ctx, c.verifySide).read.get(c.verifyId!);
    if (!e || e.cancelled) continue;
    const row = rows.find((r) => (c.verifySide === "a" ? r.aId : r.bId) === c.verifyId);
    if (row) kept.push(row); // moved out of the window: keep the row as it was, write nothing
  }
  if (kept.length) {
    occ = plan(new Set(kept.map((r) => r.originalStart)));
    occ.rows.push(...kept);
  }
  let deleted = 0;
  for (const act of occ.actions) {
    if (act.kind === "patch") {
      await io(ctx, act.side).write.patchFields(
        act.id,
        sideFields(act.merged, act.side, pair.origin, act.originEvent, ctx.options),
      );
      updated = 1;
    } else if (act.kind === "cancel") {
      await io(ctx, act.side).write.delete(act.id);
      deleted++;
    } else {
      await recordConflict(act.aId, act.bId, pair.origin, act.conflict);
    }
  }
  await saveOccurrences(ctx, pair.aId, occ.rows);
  // After occurrence writes the fingerprints are stale: leave the hash empty, the next run stores it.
  const hash = occ.actions.some((x) => x.kind === "patch" || x.kind === "cancel")
    ? ""
    : `${await fingerprint(aInst, ctx.options)}|${await fingerprint(bInst, ctx.options)}`;
  await savePair(ctx, { ...pair, baseline: d.baseline, hash });
  return { status: "done", updated, deleted };
}

/** Rows left by one-way mode have no baseline: start from the original (a) as it is now. */
async function adoptPair(
  ctx: SeriesContext,
  item: SeriesPlan["adopt"][number],
): Promise<{ status: "done" | "pending" | "skip"; updated: number }> {
  if (ctx.budget.left < 4) return { status: "pending", updated: 0 };
  const { pair, aInst, bInst } = item;
  const sA = await ctx.a.read.getSeries(pair.aId);
  const sB = await ctx.b.read.getSeries(pair.bId);
  if (!sA || !sB) return { status: "skip", updated: 0 }; // the next run's missing check decides
  if (isUnsupported(sA.rule)) {
    await markUnsupported(ctx, { ...pair, origin: "a" }, sA.rule.unsupported);
    return { status: "done", updated: 0 };
  }
  const baseline = initialSeriesBaseline("a", toSide(sA), toSide(sB), ctx.options);
  const occ = planOccurrences(
    "a",
    [],
    aInst,
    bInst,
    ctx.options,
    sA.master.protectedMeeting === true,
  );
  const writes = occ.actions.filter((x) => x.kind === "patch").length;
  if (ctx.budget.left < writes + 1) return { status: "pending", updated: 0 };
  // The origin is the truth for rows nobody has agreed on yet, so patches only write the copy side.
  for (const act of occ.actions) {
    if (act.kind !== "patch") continue;
    await io(ctx, act.side).write.patchFields(
      act.id,
      sideFields(act.merged, act.side, "a", act.originEvent, ctx.options),
    );
  }
  await saveOccurrences(ctx, pair.aId, occ.rows);
  await savePair(ctx, { ...pair, origin: "a", baseline, hash: "" });
  return { status: "done", updated: writes > 0 ? 1 : 0 };
}

/**
 * Creates the copy series on the other side, then baselines the pair and its occurrences.
 * `origin` differs from `from` when the survivor is our copy: the rebuilt side is the pair's
 * origin again, so it gets the canonical subject (no prefix) and the pair keeps its view.
 * `recreateOf`: the deleted copy's id, brought back (or replaced) instead of creating anew.
 */
async function createPair(
  ctx: SeriesContext,
  from: Side,
  series: SeriesMaster,
  instances: SideEvent[],
  origin: Side = from,
  fallbackSubject?: string,
  recreateOf?: string,
  saved?: { aId?: string },
): Promise<"created" | "skipped" | "pending"> {
  if (ctx.budget.left < CREATE_MIN) return "pending";
  const src = io(ctx, from);
  const dst = io(ctx, other(from));
  const plain = origin !== from;
  // Rebuilding an origin from our own copy: the copy is the source here, so its marker goes.
  const canon = (e: CalendarEvent): CalendarEvent => {
    if (!plain) return e;
    const out = {
      ...e,
      subject: canonicalSubject(e.subject, ctx.options) ?? fallbackSubject ?? e.subject,
    };
    delete out.copyOf;
    return out;
  };
  // Rebuilding the origin from our copy: no prefix, and no placeholder flowing back as a subject.
  // syncSeries writes as a one-way destination ("b"); a rebuilt origin is never marked private.
  const writeOptions: CopyOptions = {
    ...(plain
      ? {
          ...ctx.options,
          subjectPrefix: "",
          subjectSuffix: "",
          privateEvents: "copy_subject",
          birthdays: "copy_subject",
        }
      : ctx.options),
    privateCopiesB: !plain && privateCopiesOn(ctx.options, other(from)),
  };
  const canonSeries: SeriesMaster = { ...series, master: canon(series.master) };
  const copySeries = (oldId: string | undefined) =>
    syncSeries(
      { masterId: series.master.id, instances: instances.map((e) => canon(e.event)), hash: "" },
      undefined,
      { ...src.read, getSeries: async () => canonSeries },
      dst.write,
      ctx.window,
      writeOptions,
      ctx.budget,
      { ...(oldId && { oldId }), attempt: oldId ?? String(ctx.now()) },
    );
  let out = await copySeries(recreateOf);
  if (out.kind === "pending") return "pending";
  if (out.kind !== "series") {
    if (out.kind === "series_unsupported") {
      await savePair(ctx, {
        aId: from === "a" ? series.master.id : unsupportedBKey(series.master.id),
        bId: from === "a" ? "" : series.master.id,
        origin: from,
        kind: "series_unsupported",
        baseline: null,
        hash: "",
      });
    }
    return "skipped";
  }
  if (ctx.budget.left < 4) return "pending";
  let copy = await dst.read.getSeries(out.destId);
  if (!copy && (await dst.write.status(out.destId)) !== "active") {
    // The create landed on a deleted copy (deduplicated): bring it back.
    if (ctx.budget.left < CREATE_MIN) return "pending";
    out = await copySeries(out.destId);
    if (out.kind !== "series") return out.kind === "pending" ? "pending" : "skipped";
    copy = await dst.read.getSeries(out.destId);
  }
  if (!copy) return "skipped";
  const copyInst = (await dst.write.listInstances(out.destId, ctx.window)).map((e) =>
    asSideEvent(e),
  );
  const [aS, bS] = from === "a" ? [series, copy] : [copy, series];
  const [aInst, bInst] = from === "a" ? [instances, copyInst] : [copyInst, instances];
  const baseline = initialSeriesBaseline(origin, toSide(aS), toSide(bS), ctx.options);
  const occ = planOccurrences(
    origin,
    [],
    aInst,
    bInst,
    ctx.options,
    (origin === from ? series : copy).master.protectedMeeting === true,
  );
  // Differences the copy still has (fields syncSeries does not write): the origin is the truth.
  const patches = occ.actions.flatMap((x) => (x.kind === "patch" ? [x] : []));
  if (ctx.budget.left < patches.length) return "pending";
  for (const act of patches) {
    await io(ctx, act.side).write.patchFields(
      act.id,
      sideFields(act.merged, act.side, origin, act.originEvent, ctx.options),
    );
  }
  const pair: SeriesPair = {
    aId: aS.master.id,
    bId: bS.master.id,
    origin,
    kind: "series",
    baseline,
    hash: "",
  };
  await savePair(ctx, {
    ...pair,
    hash: patches.length
      ? ""
      : `${await fingerprint(aInst, ctx.options)}|${await fingerprint(bInst, ctx.options)}`,
  });
  await saveOccurrences(ctx, pair.aId, occ.rows);
  if (saved) saved.aId = pair.aId;
  return "created";
}

/** Executes the series part of a run, after the bulk-delete guard passed. */
export async function applySeries(
  ctx: SeriesContext,
  plan: SeriesPlan,
  decisions: MissingDecision[],
  recordConflict: ConflictWriter,
): Promise<{ created: number; updated: number; deleted: number; pending: number }> {
  const r = { created: 0, updated: 0, deleted: 0, pending: plan.pending };
  for (const p of plan.obsolete) {
    if (ctx.budget.left < 3) {
      r.pending++;
      continue;
    }
    const copySide = other(p.origin);
    await io(ctx, copySide).write.delete(copySide === "a" ? p.aId : p.bId);
    await dropPair(ctx, p.aId);
    r.deleted++;
  }
  for (const d of decisions) {
    if (ctx.budget.left < CREATE_MIN) {
      r.pending++;
      continue;
    }
    if (d.kind === "drop") {
      await dropPair(ctx, d.pair.aId);
    } else if (d.kind === "delete") {
      await io(ctx, d.side).write.delete(d.id);
      await dropPair(ctx, d.pair.aId);
      r.deleted++;
    } else {
      // Edit beats delete (whole series): rebuild the deleted side from the survivor.
      if (ctx.budget.left < 1 + CREATE_MIN) {
        r.pending++; // 1 list + createPair; the pair stays untouched
        continue;
      }
      const instances = (
        await io(ctx, d.survivor).write.listInstances(d.series.master.id, ctx.window)
      ).map((e) => asSideEvent(e));
      const saved: { aId?: string } = {};
      const made = await createPair(
        ctx,
        d.survivor,
        d.series,
        instances,
        d.pair.origin,
        d.pair.baseline?.master.subject,
        d.survivor === "a" ? d.pair.bId : d.pair.aId,
        saved,
      );
      if (made === "pending") r.pending++;
      else if (made === "created") {
        r.created++;
        // The rebuilt pair is saved already: drop the old row only when its key changed.
        if (saved.aId && saved.aId !== d.pair.aId) await dropPair(ctx, d.pair.aId);
      }
    }
  }
  for (const item of plan.adopt) {
    const s = await adoptPair(ctx, item);
    if (s.status === "pending") r.pending++;
    r.updated += s.updated;
  }
  for (const item of plan.sync) {
    const s = await syncPair(ctx, item, recordConflict);
    if (s.status === "pending") r.pending++;
    r.updated += s.updated;
    r.deleted += s.deleted;
  }
  for (const c of plan.create) {
    if (ctx.budget.left < CREATE_MIN + c.replaces.length) {
      r.pending++;
      continue;
    }
    // Switching from occurrences: the per-occurrence copies are replaced by the series.
    for (const m of c.replaces) {
      await io(ctx, other(c.from)).write.delete(c.from === "a" ? m.bId : m.aId);
      await ctx.env.DB.prepare(
        "DELETE FROM event_mappings WHERE profile_id = ? AND source_event_id = ?",
      )
        .bind(ctx.profileId, m.aId)
        .run();
      r.deleted++;
    }
    const made = await createPair(ctx, c.from, c.series, c.instances);
    if (made === "pending") r.pending++;
    else if (made === "created") r.created++;
  }
  for (const u of plan.unsupported) {
    await savePair(ctx, {
      aId: u.from === "a" ? u.masterId : unsupportedBKey(u.masterId),
      bId: u.from === "a" ? "" : u.masterId,
      origin: u.from,
      kind: "series_unsupported",
      baseline: null,
      hash: "",
    });
    console.log(JSON.stringify({ event: "series_unsupported", reason: u.reason }));
  }
  return r;
}
