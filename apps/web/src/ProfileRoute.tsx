import type { SyncProfileSummary } from "@calendarbridge/shared";

/** "Work → Family" with provider color dots; ⇄ for two-way profiles. */
export function ProfileRoute({ profile: p }: { profile: SyncProfileSummary }) {
  const dot = (provider: string) => (
    <span
      aria-hidden="true"
      className={`size-2.5 shrink-0 rounded-[3px] ${provider === "microsoft" ? "bg-ms" : "bg-gg"}`}
    />
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-2 font-semibold">
      <span className="inline-flex items-center gap-1.5">
        {dot(p.source.provider)}
        {p.source.calendarName}
      </span>
      <span className="font-display text-muted">{p.direction === "bidirectional" ? "⇄" : "→"}</span>
      <span className="inline-flex items-center gap-1.5">
        {dot(p.destination.provider)}
        {p.destination.calendarName}
      </span>
    </span>
  );
}
