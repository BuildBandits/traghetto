import type {
  ConflictSummary,
  ConnectionSummary,
  SyncProfileSummary,
  SyncRunSummary,
} from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api } from "./api";
import { type ProfileState, profileState, stateTone } from "./profileState";
import { ProfileRoute } from "./ProfileRoute";
import { section, strings } from "./strings";
import { Button, Card, ErrorText, Pill } from "./ui";
import { formatWhen, useSettings } from "./userSettings";

const t = section("overview");
const DAY_MS = 24 * 60 * 60 * 1000;

interface Data {
  profiles: SyncProfileSummary[];
  connections: ConnectionSummary[];
  runs: SyncRunSummary[];
  conflicts: ConflictSummary[];
}

export function Overview({ onNavigate }: { onNavigate: (path: string) => void }) {
  const settings = useSettings();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<SyncProfileSummary[]>("/sync-profiles"),
      api<ConnectionSummary[]>("/connections"),
      api<SyncRunSummary[]>("/sync-runs"),
      api<ConflictSummary[]>("/conflicts"),
    ])
      .then(([profiles, connections, runs, conflicts]) =>
        setData({ profiles, connections, runs, conflicts }),
      )
      .catch(() => setError(t.loadFailed));
  }, []);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <p>{strings.loading}</p>;

  const tz = settings?.timeZone ?? null;
  const states = data.profiles.map((p) => ({ p, state: profileState(p) }));
  const attention = states.filter(({ state }) => state !== "in_sync" && state !== "paused");
  const reconnect = data.connections.filter((c) => c.status !== "active");
  const since = Date.now() - DAY_MS;
  const recent = data.runs.filter((r) => Date.parse(r.startedAt) >= since);
  const changes = recent.reduce((n, r) => n + r.created + r.updated + r.deleted, 0);
  const failures = recent.filter((r) => r.outcome === "failed").length;
  const running = states.filter(({ state }) => state === "in_sync").length;

  if (data.profiles.length === 0 && data.connections.length === 0) {
    return (
      <Card>
        <h2 className="text-lg font-semibold">{t.welcomeTitle}</h2>
        <p className="mt-1 text-sm text-muted">{strings.overviewIntro}</p>
        <Button className="mt-4" onClick={() => onNavigate("/accounts")}>
          {t.goToAccounts}
        </Button>
      </Card>
    );
  }

  return (
    <>
      {[
        ...attention.map(({ p, state }) => ({
          key: p.id,
          text: t.attention[state as Exclude<ProfileState, "in_sync" | "paused">](p.name),
          to: "/profiles",
        })),
        ...reconnect.map((c) => ({
          key: c.id,
          text: t.reconnect(c.email ?? c.displayName ?? c.provider),
          to: "/accounts",
        })),
      ].map((a) => (
        <div
          key={a.key}
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-warn bg-warn-soft px-4 py-3 text-sm"
        >
          <span className="min-w-0 flex-1">{a.text}</span>
          <Button variant="warn" onClick={() => onNavigate(a.to)}>
            {t.open}
          </Button>
        </div>
      ))}

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Stat
          label={t.statProfiles}
          value={data.profiles.length}
          detail={t.statProfilesDetail(running, data.profiles.length - running)}
        />
        <Stat
          label={t.statAccounts}
          value={data.connections.length}
          detail={reconnect.length ? t.statAccountsReconnect(reconnect.length) : t.statAccountsOk}
        />
        <Stat label={t.statDay} value={changes} detail={t.statDayDetail(failures)} />
      </div>

      <Card>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{strings.nav.profiles}</h2>
          <button
            type="button"
            className="text-sm text-brand underline"
            onClick={() => onNavigate("/profiles")}
          >
            {t.allProfiles}
          </button>
        </div>
        <ul className="divide-y divide-line">
          {states.map(({ p, state }) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <ProfileRoute profile={p} />
                  <Pill tone={stateTone[state]}>{t.state[state]}</Pill>
                </div>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  {section("profiles").every(p.intervalMinutes)}
                  {p.lastRunAt && ` · ${t.lastRun(formatWhen(p.lastRunAt, tz))}`}
                </p>
              </div>
              <Button
                variant={state === "needs_preview" ? "next" : "secondary"}
                onClick={() =>
                  onNavigate(
                    state === "needs_preview"
                      ? "/profiles"
                      : `/profiles?edit=${encodeURIComponent(p.id)}`,
                  )
                }
              >
                {state === "needs_preview" ? section("profiles").preview : t.open}
              </Button>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t.recentActivity}</h2>
          <button
            type="button"
            className="text-sm text-brand underline"
            onClick={() => onNavigate("/activity")}
          >
            {t.allActivity}
          </button>
        </div>
        {data.runs.length === 0 ? (
          <p className="text-sm text-muted">{section("activity").none}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums max-sm:block">
              <tbody className="max-sm:block">
                {data.runs.slice(0, 5).map((r) => (
                  // Below sm a row wraps: when, profile, result on one line, changes under them.
                  <tr
                    key={r.id}
                    className="border-t border-line first:border-t-0 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:py-1"
                  >
                    <td className="py-2 pr-3 whitespace-nowrap max-sm:py-1">
                      {formatWhen(r.startedAt, tz)}
                    </td>
                    <td className="py-2 pr-3 max-sm:py-1">{r.profileName}</td>
                    <td className="py-2 pr-3 max-sm:py-1">
                      <Pill
                        tone={
                          r.outcome === "failed" ? "bad" : r.outcome === "succeeded" ? "ok" : "idle"
                        }
                      >
                        {section("activity").outcome[r.outcome ?? "running"]}
                      </Pill>
                    </td>
                    <td className="py-2 text-muted max-sm:basis-full max-sm:pt-0">
                      {t.changes(r.created, r.updated, r.deleted)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Stat({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <Card>
      <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
      <p className="font-display text-3xl font-semibold tabular-nums">{value}</p>
      <p className="text-sm text-muted">{detail}</p>
    </Card>
  );
}
