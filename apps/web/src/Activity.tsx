import type { SyncRunSummary } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { formatWhen, useSettings } from "./userSettings";
import { section, strings } from "./strings";
import { Card, ErrorText, Pill } from "./ui";

const t = section("activity");
// Below sm each row becomes a two-column block; the column name comes from data-label.
const cell =
  "px-3 py-2 max-sm:py-1 max-sm:before:block max-sm:before:text-xs max-sm:before:text-muted max-sm:before:content-[attr(data-label)]";

export function Activity() {
  const settings = useSettings();
  const [runs, setRuns] = useState<SyncRunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<SyncRunSummary[]>("/sync-runs")
      .then(setRuns)
      .catch((err: unknown) =>
        setError(
          err instanceof ApiRequestError
            ? `${t.loadFailed} (${err.status} ${err.category})`
            : t.loadFailed,
        ),
      );
  }, []);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!runs) return <p>{strings.loading}</p>;
  if (runs.length === 0) return <p className="text-sm">{t.none}</p>;

  return (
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
                  tone={r.outcome === "failed" ? "bad" : r.outcome === "succeeded" ? "ok" : "idle"}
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
  );
}
