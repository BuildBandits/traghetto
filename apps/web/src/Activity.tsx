import type { SyncRunDay, SyncRunSummary } from "@traghetto/shared";
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { formatWhen, useSettings } from "./userSettings";
import { language, section, strings } from "./strings";
import { Card, ErrorText, Pager, Pill, Stat } from "./ui";

const t = section("activity");
// Below sm each row becomes a two-column block; the column name comes from data-label.
const cell =
  "px-3 py-2 max-sm:py-1 max-sm:before:block max-sm:before:text-xs max-sm:before:text-muted max-sm:before:content-[attr(data-label)]";

export function Activity() {
  const settings = useSettings();
  const [runs, setRuns] = useState<SyncRunSummary[] | null>(null);
  const [days, setDays] = useState<SyncRunDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  useEffect(() => {
    api<SyncRunDay[]>("/sync-runs/summary")
      .then(setDays)
      .catch(() => setDays(null));
  }, []);
  useEffect(() => {
    api<SyncRunSummary[]>(`/sync-runs?page=${page}&size=${size}`)
      .then(setRuns)
      .catch((err: unknown) =>
        setError(
          err instanceof ApiRequestError
            ? `${t.loadFailed} (${err.status} ${err.category})`
            : t.loadFailed,
        ),
      );
  }, [page, size]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!runs) return <p>{strings.loading}</p>;
  if (runs.length === 0 && page === 1) return <p className="text-sm">{t.none}</p>;
  // The summary counts every stored run; without it, assume one more page while pages are full.
  const total = days
    ? days.reduce((a, d) => a + d.runs, 0)
    : (page - 1) * size + runs.length + (runs.length === size ? 1 : 0);

  return (
    <div className="space-y-4">
      {days && <Summary data={days} days={settings?.activityRetentionDays ?? 30} />}
      <Card className="overflow-x-auto p-0!">
        <table className="w-full text-left text-sm tabular-nums max-sm:block">
          <thead className="text-xs text-muted max-sm:hidden">
            <tr>
              {t.columns.map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {runs.map((r) => (
              <tr
                key={r.id}
                className="border-t border-line max-sm:grid max-sm:grid-cols-2 max-sm:py-1 max-sm:first:border-t-0"
              >
                <td data-label={t.columns[0]} className={`${cell} whitespace-nowrap`}>
                  {formatWhen(r.startedAt, settings?.timeZone ?? null)}
                </td>
                <td data-label={t.columns[1]} className={cell}>
                  {r.profileName}
                </td>
                <td data-label={t.columns[2]} className={cell}>
                  <Pill
                    tone={
                      r.outcome === "failed" ? "bad" : r.outcome === "succeeded" ? "ok" : "idle"
                    }
                  >
                    {t.outcome[r.outcome ?? "running"]}
                  </Pill>
                </td>
                <td data-label={t.columns[3]} className={cell}>
                  {r.created}
                </td>
                <td data-label={t.columns[4]} className={cell}>
                  {r.updated}
                </td>
                <td data-label={t.columns[5]} className={cell}>
                  {r.deleted}
                </td>
                <td data-label={t.columns[6]} className={cell}>
                  {r.skipped}
                </td>
                <td data-label={t.columns[7]} className={cell}>
                  {r.finishedAt
                    ? `${((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1)} s`
                    : "—"}
                </td>
                <td
                  data-label={t.columns[8]}
                  className={`${cell} text-xs wrap-anywhere max-sm:col-span-2 max-sm:empty:hidden`}
                  title={r.errorMessage ?? undefined}
                >
                  {r.errorCategory}
                  {r.errorMessage && <span className="block">{r.errorMessage}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Pager
        page={page}
        size={size}
        total={total}
        onPage={setPage}
        onSize={(s) => {
          setSize(s);
          setPage(1);
        }}
      />
    </div>
  );
}

const DAY_MS = 86_400_000;
// Failed runs are striped too: red and green alone are not told apart by everyone.
const FAILED_FILL =
  "bg-bad bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--color-surface)_3px_5px)]";

/** Totals and runs per day over the retention period, above the table. */
function Summary({ data, days }: { data: SyncRunDay[]; days: number }) {
  const sum = (k: keyof Omit<SyncRunDay, "day">) => data.reduce((a, d) => a + d[k], 0);
  const runs = sum("runs");
  const ok = sum("ok");
  const failed = sum("failed");
  const paused = sum("paused");
  const [created, updated, deleted] = [sum("created"), sum("updated"), sum("deleted")];
  // One column per day of the period, today last; days without runs stay empty.
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const byDay = new Map(data.map((d) => [d.day, d]));
  const columns = Array.from({ length: days }, (_, i) => {
    const day = new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, runs: 0, ok: 0, failed: 0, created: 0, updated: 0, deleted: 0 };
  });
  const max = Math.max(1, ...columns.map((d) => d.ok + d.failed));
  // Column under the pointer (or the last one tapped), shown in the tooltip.
  const [active, setActive] = useState<number | null>(null);
  const shown = active === null ? undefined : columns[active];
  const label = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(language, {
      day: "numeric",
      month: "short",
    });

  return (
    <section aria-label={t.summary} className="space-y-4">
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t.statRuns} value={runs.toLocaleString(language)} detail={t.period(days)} />
        <Stat
          label={t.statOk}
          // Rounded down: 2 failures in 500 runs must not read as 100%.
          value={runs ? `${Math.floor((ok / runs) * 100)}%` : "—"}
          detail={t.okOf(ok, runs)}
        />
        <Stat label={t.statFailed} value={failed} detail={t.pausedDetail(paused)} />
        <Stat
          label={t.statChanges}
          value={(created + updated + deleted).toLocaleString(language)}
          detail={t.changes(created, updated, deleted)}
        />
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">{t.perDay}</h2>
          <ul className="flex gap-4 text-xs text-muted">
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-3 rounded-sm bg-ok" />
              {t.legendOk}
            </li>
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-3 rounded-sm ${FAILED_FILL}`} />
              {t.legendFailed}
            </li>
          </ul>
        </div>
        <div className="relative" onPointerLeave={() => setActive(null)}>
          {shown && (
            // Visual aid only: the chart's label already gives screen readers the totals.
            <div
              aria-hidden="true"
              style={{
                left: `clamp(7rem, ${((active! + 0.5) / days) * 100}%, calc(100% - 7rem))`,
              }}
              className="pointer-events-none absolute top-0 z-20 w-56 -translate-x-1/2 rounded-lg bg-ink px-2.5 py-2 text-xs text-page shadow-md"
            >
              <p className="font-semibold">{label(shown.day)}</p>
              <p>{t.dayRuns(shown.runs, shown.ok, shown.failed)}</p>
              {shown.created + shown.updated + shown.deleted > 0 && (
                <p>{t.changes(shown.created, shown.updated, shown.deleted)}</p>
              )}
            </div>
          )}
          <div
            role="img"
            aria-label={t.chartLabel(runs, ok, failed, days)}
            className="flex h-32 items-end gap-0.5 border-b border-line"
          >
            {columns.map((d, i) => (
              <div
                key={d.day}
                onPointerEnter={() => setActive(i)}
                onClick={() => setActive(i)}
                className={`flex h-full min-w-0 flex-1 flex-col justify-end gap-0.5 hover:bg-brand-soft ${active === i ? "bg-brand-soft" : ""}`}
              >
                {d.failed > 0 && (
                  <div
                    className={`rounded-t ${FAILED_FILL}`}
                    style={{ height: `${(d.failed / max) * 100}%` }}
                  />
                )}
                {d.ok > 0 && (
                  <div
                    className={`bg-ok ${d.failed ? "" : "rounded-t"}`}
                    style={{ height: `${(d.ok / max) * 100}%` }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted">
          <span>{label(columns[0]!.day)}</span>
          <span>{t.max(max)}</span>
          <span>{label(columns[columns.length - 1]!.day)}</span>
        </div>
      </Card>
    </section>
  );
}
