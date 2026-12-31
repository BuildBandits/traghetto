import type { SyncProfileSummary } from "@traghetto/shared";

/** Minutes since the last run, measured from when the profile was enabled if it never ran. */
export function staleMinutes(p: SyncProfileSummary): number {
  const last = Date.parse(p.lastRunAt ?? p.nextRunAt ?? "");
  return Number.isFinite(last) ? Math.floor((Date.now() - last) / 60_000) : 0;
}

/** An enabled, unpaused profile with no run for 3 intervals (at least 15 minutes). */
export function isStale(p: SyncProfileSummary): boolean {
  if (!p.enabled || p.health === "paused" || p.health === "reauth_required") return false;
  return staleMinutes(p) > Math.max(15, p.intervalMinutes * 3);
}

export type ProfileState =
  "needs_preview" | "confirm_deletes" | "reconnect" | "problem" | "stale" | "paused" | "in_sync";

/** The run stopped and asks before deleting copies. */
export function awaitsConfirmation(p: SyncProfileSummary): boolean {
  return (
    p.healthReason === "bulk_delete_confirmation" || p.healthReason === "empty_feed_confirmation"
  );
}

/** What went wrong in the last run. An answer given to a question above is not a problem. */
export function problemReason(p: SyncProfileSummary): string | null {
  if (awaitsConfirmation(p) || p.healthReason?.endsWith("_confirmed")) return null;
  return p.healthReason;
}

/** One state per profile, the most urgent first: what the UI shows and asks for next. */
export function profileState(p: SyncProfileSummary): ProfileState {
  if (awaitsConfirmation(p)) return "confirm_deletes";
  if (p.health === "reauth_required") return "reconnect";
  if (!p.enabled) return p.previewedAt ? "paused" : "needs_preview";
  if (isStale(p)) return "stale";
  if (p.health === "degraded" || problemReason(p)) return "problem";
  return "in_sync";
}

export const stateTone: Record<ProfileState, "ok" | "warn" | "bad" | "idle"> = {
  needs_preview: "warn",
  confirm_deletes: "warn",
  reconnect: "bad",
  problem: "bad",
  stale: "warn",
  paused: "idle",
  in_sync: "ok",
};
