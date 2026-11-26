import type { SyncRunSummary } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { formatWhen, useSettings } from "./userSettings";
import { section, strings } from "./strings";
import { ErrorText } from "./ui";

const t = section("activity");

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
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-600 dark:text-slate-400">
          <tr>
            {t.columns.map((c) => (
              <th key={c} scope="col" className="px-2 py-1 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-t border-slate-200 dark:border-slate-800">
              <td className="px-2 py-1 whitespace-nowrap">
                {formatWhen(r.startedAt, settings?.timeZone ?? null)}
              </td>
              <td className="px-2 py-1">{r.profileName}</td>
              <td className="px-2 py-1">{t.outcome[r.outcome ?? "running"]}</td>
              <td className="px-2 py-1">{r.created}</td>
              <td className="px-2 py-1">{r.updated}</td>
              <td className="px-2 py-1">{r.deleted}</td>
              <td className="px-2 py-1">{r.skipped}</td>
              <td className="px-2 py-1">
                {r.finishedAt
                  ? `${((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1)} s`
                  : "—"}
              </td>
              <td className="px-2 py-1 text-xs" title={r.errorMessage ?? undefined}>
                {r.errorCategory ?? ""}
                {r.errorMessage && <span className="block">{r.errorMessage}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
