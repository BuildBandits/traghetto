import type { ConflictSummary } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { section, strings } from "./strings";
import { Card, ErrorText, Pill } from "./ui";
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
  if (value === "cancelled") return t.cancelledValue;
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
    <div className="space-y-3">
      <p className="text-sm text-muted">{t.intro}</p>
      <ul className="space-y-2">
        {mergeTimes(items).map(({ first, end }) => (
          <li key={first.id}>
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted tabular-nums">
                  {formatWhen(first.createdAt, tz)} · {first.profileName}
                </p>
                <Pill tone={first.resolution === "pending" ? "warn" : "idle"}>
                  {t.resolution[first.resolution]}
                </Pill>
              </div>
              <p className="mt-1 font-medium">{end ? t.time : t.fields[first.field]}</p>
              <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-sm tabular-nums">
                <dt className="text-muted">{t.kept}</dt>
                <dd className="font-semibold">{range(first, end, "originValue", tz)}</dd>
                <dt className="text-muted">{t.discarded}</dt>
                <dd className="text-muted line-through">{range(first, end, "otherValue", tz)}</dd>
              </dl>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Start and end of the same event changed in the same run are one "Time" item. */
function mergeTimes(items: ConflictSummary[]): { first: ConflictSummary; end?: ConflictSummary }[] {
  const out: { first: ConflictSummary; end?: ConflictSummary }[] = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    const b = items[i + 1];
    const pair =
      b &&
      b.eventKey === a.eventKey &&
      b.createdAt.slice(0, 16) === a.createdAt.slice(0, 16) &&
      new Set([a.field, b.field]).size === 2 &&
      [a.field, b.field].every((f) => f === "start" || f === "end");
    if (pair) {
      out.push(a.field === "start" ? { first: a, end: b } : { first: b, end: a });
      i++;
    } else out.push({ first: a });
  }
  return out;
}

function range(
  first: ConflictSummary,
  end: ConflictSummary | undefined,
  key: "originValue" | "otherValue",
  tz: string | null,
): string {
  const from = show(first.field, first[key], tz);
  return end ? `${from} – ${show(end.field, end[key], tz)}` : from;
}
