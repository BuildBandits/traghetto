import type { ConflictSummary } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { section, strings } from "./strings";
import { ErrorText } from "./ui";
import { formatWhen, useSettings } from "./userSettings";

const t = section("conflictsPage");

/** Renders a stored field value: time keys as dates, booleans as free/busy. */
function show(field: ConflictSummary["field"], value: unknown, timeZone: string | null): string {
  if (typeof value === "string" && value.startsWith("t:")) {
    return formatWhen(new Date(Number(value.slice(2))).toISOString(), timeZone);
  }
  if (typeof value === "string" && value.startsWith("d:"))
    return formatWhen(value.slice(2), timeZone);
  if (field === "free") return value ? t.free : t.busy;
  return String(value ?? "");
}

export function Conflicts() {
  const settings = useSettings();
  const [items, setItems] = useState<ConflictSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ConflictSummary[]>("/conflicts")
      .then(setItems)
      .catch((err: unknown) =>
        setError(
          err instanceof ApiRequestError
            ? `${t.loadFailed} (${err.status} ${err.category})`
            : t.loadFailed,
        ),
      );
  }, []);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!items) return <p>{strings.loading}</p>;
  if (items.length === 0) return <p className="text-sm">{t.none}</p>;
  const tz = settings?.timeZone ?? null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t.intro}</p>
      <ul className="space-y-2">
        {items.map((k) => (
          <li
            key={k.id}
            className="rounded border border-slate-200 p-3 text-sm dark:border-slate-800"
          >
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {formatWhen(k.createdAt, tz)} · {k.profileName} · {t.fields[k.field]} ·{" "}
              {t.resolution[k.resolution]}
            </p>
            <p>
              {t.kept}: <strong>{show(k.field, k.originValue, tz)}</strong>
            </p>
            <p>
              {t.discarded}: {show(k.field, k.otherValue, tz)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
