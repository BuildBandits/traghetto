import { createPortal } from "react-dom";
import {
  type CalendarSummary,
  type DuplicateScan,
  type ConnectionSummary,
  type ProfileOptions,
  type SyncPreview,
  type SyncProfileSummary,
  type TwoWayPreview,
  DEFAULT_SYNC_INTERVAL,
  SYNC_INTERVAL_PRESETS,
} from "@traghetto/shared";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, ApiRequestError } from "./api";
import {
  isStale,
  profileState,
  staleMinutes,
  stateTone,
  awaitsConfirmation,
  problemReason,
} from "./profileState";
import { ProfileRoute } from "./ProfileRoute";
import { formatWhen, useSettings } from "./userSettings";
import { section, strings } from "./strings";
import { Button, Card, Chevron, ErrorText, InfoTip, inputClass, Pill } from "./ui";

const t = section("profiles");

export function Profiles() {
  const [profiles, setProfiles] = useState<SyncProfileSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  // Slot next to the page title, rendered by the shell.
  const [actions, setActions] = useState<HTMLElement | null>(null);
  useEffect(() => setActions(document.getElementById("page-actions")), []);
  const [error, setError] = useState<string | null>(null);

  // Manual runs requested from this page: the last run at the time of the click, and when.
  const [requested, setRequested] = useState(
    new Map<string, { since: string | null; at: number }>(),
  );

  // Null until loaded: nothing is blocked on a guess.
  const [loaded, setConnections] = useState<ConnectionSummary[] | null>(null);
  const load = useCallback(() => {
    api<SyncProfileSummary[]>("/sync-profiles")
      .then(setProfiles)
      .catch(() => setError(t.loadFailed));
    api<ConnectionSummary[]>("/connections")
      .then(setConnections)
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  const busy =
    !!profiles?.some((p) => p.activeRun || p.removing) ||
    [...requested.values()].some((r) => Date.now() - r.at < QUEUE_WAIT_MS);
  // Every 3 s while something runs or was just requested, otherwise every minute; only visible.
  useEffect(() => {
    const id = setInterval(
      () => document.visibilityState === "visible" && load(),
      busy ? 3000 : 60_000,
    );
    return () => clearInterval(id);
  }, [load, busy]);

  // A requested run is over once the worker records a newer last run.
  useEffect(() => {
    setRequested((r) => {
      const next = new Map(
        [...r].filter(([id, { since }]) => {
          const p = profiles?.find((x) => x.id === id);
          return p && p.lastRunAt === since;
        }),
      );
      return next.size === r.size ? r : next;
    });
  }, [profiles]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!profiles) return <p>{strings.loading}</p>;
  const connections = loaded ?? [];
  // A one-way profile copies to a writable account of another provider (ADR 0008).
  const usable = connections.filter((c) => c.status === "active");
  const blocked =
    !loaded ||
    usable.some(
      (dest) => dest.access === "readwrite" && usable.some((c) => c.provider !== dest.provider),
    )
      ? null
      : connections.length > 0 && connections.every((c) => c.access !== "readwrite")
        ? t.noWritableAccount
        : t.needTwoAccounts;
  const readOnly = new Set(connections.filter((c) => c.access !== "readwrite").map((c) => c.id));

  // Enabled profiles that can start a manual run now.
  const runnable = profiles.filter((p) => p.enabled);
  const runAll = async () => {
    const idle = runnable.filter((p) => {
      const s = runState(p, requested.get(p.id));
      return !s || s.status === "stalled";
    });
    const started = await Promise.all(
      idle.map((p) =>
        api(`/sync-profiles/${p.id}/run`, { method: "POST" }).then(
          () => p,
          () => null,
        ),
      ),
    );
    setRequested((r) => {
      const next = new Map(r);
      for (const p of started) if (p) next.set(p.id, { since: p.lastRunAt, at: Date.now() });
      return next;
    });
    load();
  };

  return (
    <div className="space-y-4">
      {blocked && (
        <div
          id="create-blocked"
          role="alert"
          className="rounded-xl border border-warn bg-warn-soft p-3.5 text-sm"
        >
          {blocked}
        </div>
      )}
      {!creating &&
        actions &&
        createPortal(
          <>
            {runnable.length > 1 && (
              <Button
                variant="secondary"
                disabled={runnable.every((p) => runState(p, requested.get(p.id)))}
                onClick={runAll}
              >
                {t.runAll(runnable.length)}
              </Button>
            )}
            <Button
              disabled={!!blocked}
              aria-describedby={blocked ? "create-blocked" : undefined}
              onClick={() => setCreating(true)}
            >
              {t.createButton}
            </Button>
          </>,
          actions,
        )}
      {profiles.map((p) => (
        <ProfileCard
          key={p.id}
          profile={p}
          readOnlyWriter={[
            p.destination.connectionId,
            ...(p.direction === "bidirectional" ? [p.source.connectionId] : []),
          ].some((id) => readOnly.has(id))}
          onChange={load}
          run={runState(p, requested.get(p.id))}
          onRun={() =>
            setRequested((r) => new Map(r).set(p.id, { since: p.lastRunAt, at: Date.now() }))
          }
        />
      ))}
      {profiles.length === 0 && !creating && <p className="text-sm">{t.none}</p>}
      {creating && (
        <CreateProfile
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            load();
          }}
        />
      )}
    </div>
  );
}

export type RunState =
  { status: "queued" | "running"; since: number } | { status: "stalled" } | null;

/** How long a requested run may wait for the queue before the page stops waiting. */
const QUEUE_WAIT_MS = 2 * 60_000;

/**
 * What the Run now button shows: the worker's live job state first; until the worker has picked
 * up the request, "queued" from the click; "stalled" if it never started.
 */
function runState(
  p: SyncProfileSummary,
  req: { since: string | null; at: number } | undefined,
): RunState {
  if (p.activeRun) return { status: p.activeRun.status, since: Date.parse(p.activeRun.since) };
  if (!req) return null;
  return Date.now() - req.at < QUEUE_WAIT_MS
    ? { status: "queued", since: req.at }
    : { status: "stalled" };
}

function useCalendars(connectionId: string) {
  const [calendars, setCalendars] = useState<CalendarSummary[] | null>(null);
  useEffect(() => {
    setCalendars(null);
    if (!connectionId) return;
    api<CalendarSummary[]>(`/connections/${connectionId}/calendars`)
      .then((list) =>
        setCalendars(
          [...list].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
          ),
        ),
      )
      .catch(() => setCalendars([]));
  }, [connectionId]);
  return calendars;
}

function CreateProfile({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [sourceConn, setSourceConn] = useState("");
  const [destConn, setDestConn] = useState("");
  const [sourceCal, setSourceCal] = useState("");
  const [destCal, setDestCal] = useState("");
  const [name, setName] = useState<string>(t.defaultName);
  const [past, setPast] = useState(15);
  const [future, setFuture] = useState(90);
  const [intervalMinutes, setIntervalMinutes] = useState<number>(DEFAULT_SYNC_INTERVAL);
  const [privateEvents, setPrivateEvents] =
    useState<ProfileOptions["privateEvents"]>("busy_placeholder");
  const [birthdays, setBirthdays] = useState<ProfileOptions["birthdays"]>("skip");
  const [copyLocation, setCopyLocation] = useState(false);
  const [skipDeclined, setSkipDeclined] = useState(true);
  const [recurrence, setRecurrence] = useState<ProfileOptions["recurrence"]>("series");
  const [prefix, setPrefix] = useState("");
  const [privateCopies, setPrivateCopies] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    api<ConnectionSummary[]>("/connections").then((list) => {
      const active = list.filter((c) => c.status === "active");
      setConnections(active);
      setSourceConn(
        (active.find((c) => c.provider === "microsoft") ?? active.find((c) => c.provider === "ics"))
          ?.id ?? "",
      );
      setDestConn(
        active.find((c) => c.provider === "google" && c.access === "readwrite")?.id ?? "",
      );
    });
  }, []);
  const sourceProvider = connections.find((c) => c.id === sourceConn)?.provider;
  // The destination is a writable account of the other provider (one-way, ADR 0008).
  const destOptions = useMemo(
    () => connections.filter((c) => c.provider !== sourceProvider && c.access === "readwrite"),
    [connections, sourceProvider],
  );
  useEffect(() => {
    if (!destOptions.some((c) => c.id === destConn)) {
      setDestConn(destOptions[0]?.id ?? "");
      setDestCal("");
    }
  }, [destOptions, destConn]);
  const sourceCals = useCalendars(sourceConn);
  const destCals = useCalendars(destConn)?.filter((c) => c.canWrite) ?? null;

  useEffect(() => {
    if (sourceCals && !sourceCal) setSourceCal(sourceCals.find((c) => c.isPrimary)?.id ?? "");
  }, [sourceCals, sourceCal]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Enter in an earlier step moves on instead of creating the profile.
    if (step < t.wizard.length - 1) {
      if (step > 0 || (sourceCal && destCal)) setStep(step + 1);
      return;
    }
    setError(null);
    const src = sourceCals?.find((c) => c.id === sourceCal);
    const dst = destCals?.find((c) => c.id === destCal);
    if (!src || !dst) return setError(t.pickCalendars);
    try {
      await api("/sync-profiles", {
        method: "POST",
        json: {
          name,
          source: { connectionId: sourceConn, calendarId: src.id, calendarName: src.name },
          destination: { connectionId: destConn, calendarId: dst.id, calendarName: dst.name },
          windowPastDays: past,
          windowFutureDays: future,
          intervalMinutes,
          options: {
            privateEvents,
            birthdays,
            copyLocation,
            skipDeclined,
            subjectPrefix: prefix,
            recurrence,
            privateCopiesB: privateCopies,
          },
        },
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.createFailed);
    }
  };

  const label = (c: ConnectionSummary) => `${c.email ?? c.displayName ?? c.id}`;
  const providerName = (c: ConnectionSummary) => t.providerName[c.provider];

  return (
    <Card>
      <h2 className="mb-3 text-lg font-semibold">{t.create}</h2>
      <ol className="mb-4 flex flex-wrap gap-1.5" aria-label={t.wizardSteps}>
        {t.wizard.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${
              i === step
                ? "border-brand bg-brand text-on-brand"
                : i < step
                  ? "border-ok bg-ok-soft text-ok"
                  : "border-line bg-page text-muted"
            }`}
          >
            {label}
          </li>
        ))}
      </ol>
      {destOptions.length === 0 && connections.length > 0 && (
        <p className="mb-3 text-sm">{t.needAccounts}</p>
      )}
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        {step === 0 && (
          <>
            <label className="block text-sm md:col-span-2">
              {t.name}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </label>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t.source}</legend>
              <select
                aria-label={t.sourceAccount}
                value={sourceConn}
                onChange={(e) => {
                  setSourceConn(e.target.value);
                  setSourceCal("");
                }}
                className={inputClass}
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {providerName(c)} · {label(c)}
                  </option>
                ))}
              </select>
              <select
                aria-label={t.sourceCalendar}
                value={sourceCal}
                onChange={(e) => setSourceCal(e.target.value)}
                className={inputClass}
              >
                <option value="">{sourceCals ? t.chooseCalendar : strings.loading}</option>
                {sourceCals?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t.destination}</legend>
              <select
                aria-label={t.destinationAccount}
                value={destConn}
                onChange={(e) => {
                  setDestConn(e.target.value);
                  setDestCal("");
                }}
                className={inputClass}
              >
                {destOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {providerName(c)} · {label(c)}
                  </option>
                ))}
              </select>
              <select
                aria-label={t.destinationCalendar}
                value={destCal}
                onChange={(e) => setDestCal(e.target.value)}
                className={inputClass}
              >
                <option value="">{destCals ? t.chooseCalendar : strings.loading}</option>
                {destCals?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </fieldset>
          </>
        )}
        {step === 3 && (
          <>
            <label className="block text-sm">
              {t.pastDays}
              <input
                type="number"
                min={0}
                max={365}
                value={past}
                onChange={(e) => setPast(Number(e.target.value))}
                className={inputClass}
              />
            </label>
            <label className="block text-sm">
              {t.futureDays}
              <input
                type="number"
                min={1}
                max={365}
                value={future}
                onChange={(e) => setFuture(Number(e.target.value))}
                className={inputClass}
              />
            </label>
            <label className="block text-sm">
              {t.interval}
              <select
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                className={inputClass}
              >
                {SYNC_INTERVAL_PRESETS.map((m) => (
                  <option key={m} value={m}>
                    {t.every(m)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {step === 1 && (
          <>
            <label className="block text-sm md:col-span-2">
              {t.recurrence}
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as ProfileOptions["recurrence"])}
                className={inputClass}
              >
                <option value="series">{t.recurrenceSeries}</option>
                <option value="occurrences">{t.recurrenceOccurrences}</option>
              </select>
            </label>
            <label className="block text-sm">
              {t.prefix}
              <input
                value={prefix}
                placeholder="[Work] "
                onChange={(e) => setPrefix(e.target.value)}
                className={inputClass}
              />
            </label>
            <CheckRow checked={skipDeclined} onChange={setSkipDeclined} label={t.skipDeclined} />
            <CheckRow checked={copyLocation} onChange={setCopyLocation} label={t.copyLocation} />
          </>
        )}
        {step === 2 && (
          <>
            <PrivacyFields
              privateEvents={privateEvents}
              onPrivateEvents={setPrivateEvents}
              birthdays={sourceProvider === "google" ? birthdays : undefined}
              onBirthdays={setBirthdays}
            />
            <CheckRow
              checked={privateCopies}
              onChange={setPrivateCopies}
              label={t.privateCopiesOn(destCals?.find((c) => c.id === destCal)?.name ?? "")}
              hint={t.privateCopiesNote}
            />
          </>
        )}
        {step === 4 && (
          <div className="space-y-2 text-sm md:col-span-2">
            <p>
              <b>{name}</b>
            </p>
            <p className="text-muted">
              {t.windowLabel(past, future)} · {t.every(intervalMinutes)} ·{" "}
              {recurrence === "series" ? t.recurrenceSeries : t.recurrenceOccurrences}
            </p>
            <p className="text-xs text-muted">{t.occurrencesNote}</p>
            <p className="text-xs text-muted">{t.wizardAfter}</p>
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          {step > 0 && (
            <Button variant="secondary" onClick={() => setStep(step - 1)}>
              {t.back}
            </Button>
          )}
          {step < t.wizard.length - 1 ? (
            <Button
              disabled={step === 0 && (!sourceCal || !destCal)}
              onClick={() => setStep(step + 1)}
            >
              {t.next(t.wizard[step + 1]!)}
            </Button>
          ) : (
            <Button type="submit">{t.save}</Button>
          )}
          <Button variant="secondary" onClick={onCancel}>
            {strings.setup.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ProfileCard({
  profile: p,
  readOnlyWriter,
  onChange,
  run,
  onRun,
}: {
  profile: SyncProfileSummary;
  /** An account this profile writes to is read-only: it cannot start. */
  readOnlyWriter: boolean;
  onChange: () => void;
  run: RunState;
  onRun: () => void;
}) {
  const running = run?.status === "queued" || run?.status === "running";
  // Ticks the elapsed time while a run is in progress.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  // Brief confirmation after a run ends; the last-run line updates at the same time.
  const [finished, setFinished] = useState(false);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) {
      wasRunning.current = false;
      if (run?.status === "stalled") return;
      setFinished(true);
      const id = setTimeout(() => setFinished(false), 5000);
      return () => clearTimeout(id);
    }
    wasRunning.current = running;
  }, [running, run?.status]);
  const elapsed = running ? Math.max(0, Math.round((Date.now() - run.since) / 1000)) : 0;
  const [preview, setPreview] = useState<SyncPreview | TwoWayPreview | null>(null);
  // A scheduled run also makes a preview out of date, unless it ended before the preview was made.
  useEffect(() => {
    if (p.lastRunAt && p.previewedAt && p.lastRunAt > p.previewedAt) setPreview(null);
  }, [p.lastRunAt, p.previewedAt]);
  const [duplicates, setDuplicates] = useState<DuplicateScan | null>(null);
  // Opened from the overview with ?edit=<id>: start in edit mode, once.
  const [editing, setEditing] = useState(
    () => new URLSearchParams(location.search).get("edit") === p.id,
  );
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!editing || new URLSearchParams(location.search).get("edit") !== p.id) return;
    history.replaceState(null, "", location.pathname);
    titleRef.current?.scrollIntoView({ block: "start" });
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (path: string, method = "POST") => {
    setBusy(true);
    setError(null);
    try {
      await api(`/sync-profiles/${p.id}${path}`, { method });
      if (path === "/run") onRun();
      // The preview says what would happen; once it happens, it is out of date.
      if (path !== "/pause") setPreview(null);
      onChange();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(
        await api<SyncPreview | TwoWayPreview>(`/sync-profiles/${p.id}/preview`, {
          method: "POST",
        }),
      );
      onChange();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  const settings = useSettings();
  const when = (iso: string | null) => (iso ? formatWhen(iso, settings?.timeZone ?? null) : "—");

  const state = profileState(p);
  const findDuplicates = async () => {
    setBusy(true);
    setError(null);
    try {
      setDuplicates(
        await api<DuplicateScan>(`/sync-profiles/${p.id}/duplicates`, { method: "POST" }),
      );
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  if (p.removing) {
    return (
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{p.name}</h2>
          <Pill tone="warn">{t.removingBadge}</Pill>
        </div>
        <p role="status" className="mt-2 text-sm">
          {t.removingLeft(p.removing.remaining)}
        </p>
        {p.healthReason && <ErrorText>{t.removingFailed(p.healthReason)}</ErrorText>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="danger" disabled={busy} onClick={() => act("", "DELETE")}>
            {t.removeNow}
          </Button>
          <span className="text-xs text-muted">{t.removeNowHelp}</span>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={titleRef} className="text-lg font-semibold">
            {p.name}
          </h2>
          <div className="mt-1">
            <ProfileRoute profile={p} />
          </div>
          <p className="mt-1 text-xs text-muted tabular-nums">
            {t.providerName[p.source.provider]} {p.direction === "bidirectional" ? "⇄" : "→"}{" "}
            {t.providerName[p.destination.provider]} ·{" "}
            {t.windowLabel(p.windowPastDays, p.windowFutureDays)} · {t.every(p.intervalMinutes)}
          </p>
        </div>
        <span data-testid="profile-status">
          <Pill tone={stateTone[state]}>{section("overview").state[state]}</Pill>
        </span>
      </div>

      {state === "needs_preview" && (
        <div
          role="status"
          className="mt-4 rounded-xl border border-brand bg-brand-soft p-3.5 text-sm"
        >
          <b className="block">{t.stepPreviewTitle}</b>
          <span className="text-muted">{t.stepPreviewText}</span>
        </div>
      )}
      {awaitsConfirmation(p) && (
        <div role="alert" className="mt-4 rounded-xl border border-warn bg-warn-soft p-3.5 text-sm">
          <p>{p.healthReason === "empty_feed_confirmation" ? t.emptyFeed : t.bulkDelete}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => act("/confirm-deletes")}>
              {t.confirmDeletes}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => act("/pause")}>
              {t.pause}
            </Button>
          </div>
        </div>
      )}
      {isStale(p) && <ErrorText>{t.stale(staleMinutes(p))}</ErrorText>}
      {!p.enabled && readOnlyWriter && <ErrorText>{t.readOnlyBlocked}</ErrorText>}
      {p.enabled && problemReason(p) && <ErrorText>{t.problem(problemReason(p)!)}</ErrorText>}

      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs tabular-nums">
        <dt className="text-muted">{t.lastRun}</dt>
        <dd>{when(p.lastRunAt)}</dd>
        <dt className="text-muted">{t.lastSuccess}</dt>
        <dd>{when(p.lastSuccessAt)}</dd>
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          variant={state === "needs_preview" ? "next" : "secondary"}
          disabled={busy}
          onClick={runPreview}
        >
          {t.preview}
        </Button>
        {p.enabled ? (
          <>
            <Button variant="secondary" disabled={busy || running} onClick={() => act("/run")}>
              {run?.status === "queued" ? t.queued : running ? t.running : t.runNow}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => act("/pause")}>
              {t.pause}
            </Button>
          </>
        ) : p.previewedAt ? (
          <Button disabled={busy || readOnlyWriter} onClick={() => act("/enable")}>
            {t.enable}
          </Button>
        ) : (
          // Disabled until the preview has been shown; the hint explains why.
          <span className="group relative inline-flex" tabIndex={0}>
            <Button disabled aria-describedby={`start-hint-${p.id}`}>
              {t.enable}
            </Button>
            <span
              id={`start-hint-${p.id}`}
              role="tooltip"
              className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 z-10 w-60 -translate-x-1/2 rounded-lg bg-ink px-2.5 py-2 text-xs text-page opacity-0 transition-opacity group-hover:opacity-100 group-focus:opacity-100 motion-reduce:transition-none"
            >
              {t.startHint}
            </span>
          </span>
        )}
        <Button
          variant="secondary"
          disabled={busy}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {t.edit}
          <Chevron open={editing} />
        </Button>
      </div>
      {(running || finished || run?.status === "stalled") && (
        <p
          role="status"
          className={`mt-2 text-sm tabular-nums ${
            running ? "text-muted" : run?.status === "stalled" ? "text-warn" : "text-ok"
          }`}
        >
          {running
            ? t.runProgress(run.status, elapsed, p.typicalSeconds)
            : run?.status === "stalled"
              ? t.runStalled
              : t.runFinished}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {preview &&
        ("createOnA" in preview ? (
          <TwoWayPreviewView preview={preview} profile={p} />
        ) : (
          <PreviewView preview={preview} />
        ))}
      {editing && (
        <>
          <EditProfile
            profile={p}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setPreview(null);
              onChange();
            }}
          />
          <section className="mt-4" aria-label={t.tools}>
            <h3 className="mb-2 text-sm font-semibold">{t.tools}</h3>
            <div className="divide-y divide-line rounded-xl border border-line">
              {p.destination.provider === "google" && (
                <ToolRow
                  title={t.findDuplicates}
                  help={t.findDuplicatesHelp}
                  action={
                    <Button variant="secondary" disabled={busy} onClick={findDuplicates}>
                      {t.findDuplicatesButton}
                    </Button>
                  }
                />
              )}
              <DeleteProfile profileId={p.id} readOnlyWriter={readOnlyWriter} onDone={onChange} />
            </div>
          </section>
        </>
      )}
      {duplicates && (
        <DuplicatesView
          profileId={p.id}
          scan={duplicates}
          onDone={() => {
            setDuplicates(null);
            onChange();
          }}
        />
      )}
    </Card>
  );
}

/** Delete, after a confirmation that can also remove the copies (ADR 0012). */
function DeleteProfile({
  profileId,
  readOnlyWriter,
  onDone,
}: {
  profileId: string;
  readOnlyWriter: boolean;
  onDone: () => void;
}) {
  const [copies, setCopies] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [cleanup, setCleanup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = () => {
    setAsking(true);
    setCleanup(false);
    api<{ count: number }>(`/sync-profiles/${profileId}/copies`)
      .then((r) => setCopies(r.count))
      .catch(() => setCopies(null));
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/sync-profiles/${profileId}${cleanup ? "?cleanup=1" : ""}`, { method: "DELETE" });
      onDone();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.actionFailed);
      setBusy(false);
    }
  };

  return (
    <div>
      <ToolRow
        title={t.delete}
        help={t.deleteHelp}
        action={
          !asking && (
            <Button variant="danger" onClick={ask}>
              {t.deleteButton}
            </Button>
          )
        }
      />
      {asking && (
        <div
          role="group"
          aria-label={t.deleteTitle}
          className="mx-3.5 mb-3.5 flex flex-col gap-3 rounded-lg border border-bad p-3.5 text-sm"
        >
          <b>{t.deleteTitle}</b>
          <CheckRow
            checked={cleanup}
            onChange={setCleanup}
            disabled={readOnlyWriter || copies === 0}
            label={t.deleteCopies(copies)}
            hint={t.deleteCopiesHelp}
          />
          {readOnlyWriter && <p className="text-xs text-muted">{t.deleteCopiesReadOnly}</p>}
          {!cleanup && <p className="text-xs text-muted">{t.deleteKeepsCopies}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={remove}>
              {cleanup ? t.deleteWithCopies : t.delete}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setAsking(false)}>
              {strings.setup.cancel}
            </Button>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      )}
    </div>
  );
}

/**
 * One row of the Tools list: what it does on the left, its button on the right. A fixed button
 * column keeps every button the same width and the same distance from its text.
 */
function ToolRow({ title, help, action }: { title: string; help: string; action: ReactNode }) {
  return (
    <div className="grid gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_7rem] sm:items-center">
      <div className="text-sm">
        <b className="block">{title}</b>
        <p className="text-muted">{help}</p>
      </div>
      <div className="[&>button]:w-28">{action}</div>
    </div>
  );
}

function PreviewView({ preview }: { preview: SyncPreview }) {
  const settings = useSettings();
  const skipped = Object.entries(preview.skipped);
  return (
    <section className="mt-4 rounded-xl bg-page p-3.5 text-sm" aria-label={t.preview}>
      <p data-testid="preview-summary">
        {t.previewSummary(preview.creates, preview.updates, preview.removals, preview.unchanged)}
      </p>
      {preview.toVerify > 0 && <p className="mt-1">{t.toVerify(preview.toVerify)}</p>}
      {preview.series && preview.series.create + preview.series.update > 0 && (
        <p className="mt-1">{t.seriesSummary(preview.series.create, preview.series.update)}</p>
      )}
      {skipped.length > 0 && (
        <p className="mt-1 text-xs">
          {t.skipped}:{" "}
          {skipped
            .map(([k, v]) => `${t.skipReasons[k as keyof typeof t.skipReasons] ?? k} ${v}`)
            .join(", ")}
        </p>
      )}
      {preview.bulkDeleteGuard && <ErrorText>{t.previewBulk}</ErrorText>}
      {preview.sample.length > 0 && (
        <ul className="mt-2 max-h-64 list-disc overflow-y-auto pl-5 text-xs">
          {preview.sample.map((s, i) => (
            <li key={i}>
              {formatWhen(s.start, settings?.timeZone ?? null)} — {s.subject}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const ADOPT_BATCH = 25;

function DuplicatesView({
  profileId,
  scan,
  onDone,
}: {
  profileId: string;
  scan: DuplicateScan;
  onDone: () => void;
}) {
  const settings = useSettings();
  const [selected, setSelected] = useState(() => new Set(scan.pairs.map((p) => p.sourceEventId)));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const adopt = async () => {
    setBusy(true);
    setMessage(null);
    const chosen = scan.pairs.filter((p) => selected.has(p.sourceEventId));
    let adopted = 0;
    try {
      for (let i = 0; i < chosen.length; i += ADOPT_BATCH) {
        const r = await api<{ adopted: number }>(`/sync-profiles/${profileId}/adopt`, {
          method: "POST",
          json: {
            pairs: chosen
              .slice(i, i + ADOPT_BATCH)
              .map((p) => ({ sourceEventId: p.sourceEventId, existingId: p.existingId })),
          },
        });
        adopted += r.adopted;
      }
      setMessage(t.adopted(adopted));
      onDone();
    } catch (err) {
      setMessage(err instanceof ApiRequestError ? err.message : t.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 rounded-xl bg-page p-3.5 text-sm" aria-label={t.findDuplicates}>
      <p>{t.duplicatesIntro(scan.pairs.length, scan.unmatchedCopies)}</p>
      {scan.pairs.length > 0 && (
        <>
          <p className="mt-1 text-xs">{t.adoptExplain}</p>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
            {scan.pairs.map((p) => (
              <li key={p.sourceEventId}>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={selected.has(p.sourceEventId)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(p.sourceEventId);
                      else next.delete(p.sourceEventId);
                      setSelected(next);
                    }}
                  />
                  <span>
                    {formatWhen(p.start, settings?.timeZone ?? null)} — {p.subject}
                    {p.existingRecurring && ` (${t.recurringExisting})`}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button className="mt-3" disabled={busy || selected.size === 0} onClick={adopt}>
            {t.adoptSelected(selected.size)}
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="mt-2">
          {message}
        </p>
      )}
    </section>
  );
}

function EditProfile({
  profile: p,
  onSaved,
  onCancel,
}: {
  profile: SyncProfileSummary;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(p.name);
  const [past, setPast] = useState(p.windowPastDays);
  const [future, setFuture] = useState(p.windowFutureDays);
  const [interval, setIntervalMinutes] = useState(p.intervalMinutes);
  const [privateEvents, setPrivateEvents] = useState(p.options.privateEvents);
  const [birthdays, setBirthdays] = useState(p.options.birthdays);
  const [prefix, setPrefix] = useState(p.options.subjectPrefix);
  const [skipDeclined, setSkipDeclined] = useState(p.options.skipDeclined);
  const [copyLocation, setCopyLocation] = useState(p.options.copyLocation);
  const [twoWay, setTwoWay] = useState(p.direction === "bidirectional");
  const [recurrenceMode, setRecurrenceMode] = useState(p.options.recurrence);
  const [privateA, setPrivateA] = useState(p.options.privateCopiesA);
  const [privateB, setPrivateB] = useState(p.options.privateCopiesB);
  const [error, setError] = useState<string | null>(null);

  const optionsChanged =
    privateEvents !== p.options.privateEvents ||
    birthdays !== p.options.birthdays ||
    prefix !== p.options.subjectPrefix ||
    skipDeclined !== p.options.skipDeclined ||
    copyLocation !== p.options.copyLocation ||
    recurrenceMode !== p.options.recurrence ||
    privateA !== p.options.privateCopiesA ||
    privateB !== p.options.privateCopiesB;
  // Same rule as the API: these changes need a fresh preview before the profile runs again.
  const pauses =
    optionsChanged || past !== p.windowPastDays || twoWay !== (p.direction === "bidirectional");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/sync-profiles/${p.id}`, {
        method: "PATCH",
        json: {
          name,
          direction: twoWay ? "bidirectional" : "a_to_b",
          windowFutureDays: future,
          intervalMinutes: interval,
          ...(past !== p.windowPastDays && { windowPastDays: past }),
          ...(optionsChanged && {
            options: {
              privateEvents,
              birthdays,
              subjectPrefix: prefix,
              skipDeclined,
              copyLocation,
              recurrence: recurrenceMode,
              privateCopiesA: twoWay && privateA,
              privateCopiesB: privateB,
            },
          }),
        },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.actionFailed);
    }
  };

  return (
    <form
      onSubmit={submit}
      aria-label={t.edit}
      className="mt-4 flex flex-col gap-4 rounded-xl bg-page p-3.5"
    >
      <label className="block text-sm">
        {t.name}
        <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </label>
      {p.source.provider !== "ics" && (
        <CheckRow checked={twoWay} onChange={setTwoWay} label={t.twoWay} hint={t.twoWayNote} />
      )}
      <Section title={t.wizard[1]!}>
        <label className="block text-sm">
          {t.recurrence}
          <select
            value={recurrenceMode}
            onChange={(e) => setRecurrenceMode(e.target.value as ProfileOptions["recurrence"])}
            className={inputClass}
          >
            <option value="series">{t.recurrenceSeries}</option>
            <option value="occurrences">{t.recurrenceOccurrences}</option>
          </select>
        </label>
        <label className="block text-sm">
          {t.prefix}
          <input
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            className={inputClass}
          />
        </label>
        <CheckRow checked={skipDeclined} onChange={setSkipDeclined} label={t.skipDeclined} />
        <CheckRow checked={copyLocation} onChange={setCopyLocation} label={t.copyLocation} />
      </Section>
      <Section title={t.wizard[2]!}>
        <PrivacyFields
          privateEvents={privateEvents}
          onPrivateEvents={setPrivateEvents}
          birthdays={
            p.source.provider === "google" || (twoWay && p.destination.provider === "google")
              ? birthdays
              : undefined
          }
          onBirthdays={setBirthdays}
        />
        <CheckRow
          checked={privateB}
          onChange={setPrivateB}
          label={t.privateCopiesOn(p.destination.calendarName)}
          hint={
            twoWay ? `${t.privateCopiesNote} ${t.privateCopiesTwoWayNote}` : t.privateCopiesNote
          }
        />
        {twoWay && (
          <CheckRow
            checked={privateA}
            onChange={setPrivateA}
            label={t.privateCopiesOn(p.source.calendarName)}
            hint={`${t.privateCopiesNote} ${t.privateCopiesTwoWayNote}`}
          />
        )}
      </Section>
      <Section title={t.wizard[3]!}>
        <label className="block text-sm">
          {t.pastDays}
          <input
            type="number"
            min={0}
            max={365}
            value={past}
            onChange={(e) => setPast(Number(e.target.value))}
            className={inputClass}
          />
        </label>
        <label className="block text-sm">
          {t.futureDays}
          <input
            type="number"
            min={1}
            max={365}
            value={future}
            onChange={(e) => setFuture(Number(e.target.value))}
            className={inputClass}
          />
        </label>
        <label className="block text-sm">
          {t.interval}
          <select
            value={interval}
            onChange={(e) => setIntervalMinutes(Number(e.target.value))}
            className={inputClass}
          >
            {SYNC_INTERVAL_PRESETS.map((m) => (
              <option key={m} value={m}>
                {t.every(m)}
              </option>
            ))}
          </select>
        </label>
      </Section>
      {pauses && (
        <p role="status" className="rounded-lg border border-warn bg-warn-soft px-3 py-2 text-xs">
          {t.editNote}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit">{strings.setup.save}</Button>
        <Button variant="secondary" onClick={onCancel}>
          {strings.setup.cancel}
        </Button>
      </div>
    </form>
  );
}

function TwoWayPreviewView({
  preview,
  profile,
}: {
  preview: TwoWayPreview;
  profile: SyncProfileSummary;
}) {
  const settings = useSettings();
  const list = (items: TwoWayPreview["sampleOnA"]) => (
    <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5 text-xs">
      {items.map((s, i) => (
        <li key={i}>
          {formatWhen(s.start, settings?.timeZone ?? null)} — {s.subject}
        </li>
      ))}
    </ul>
  );
  return (
    <section className="mt-4 rounded-xl bg-page p-3.5 text-sm" aria-label={t.preview}>
      <p data-testid="preview-summary">
        {t.twoWaySummary({
          onA: preview.createOnA,
          onB: preview.createOnB,
          nameA: profile.source.calendarName,
          nameB: profile.destination.calendarName,
          updates: preview.updates,
          conflicts: preview.conflicts,
          same: preview.unchanged,
        })}
      </p>
      {preview.toVerify > 0 && <p className="mt-1">{t.toVerify(preview.toVerify)}</p>}
      {preview.series && preview.series.create + preview.series.update > 0 && (
        <p className="mt-1">{t.seriesSummary(preview.series.create, preview.series.update)}</p>
      )}
      {preview.series && preview.series.unchecked > 0 && (
        <p className="mt-1">{t.seriesUnchecked(preview.series.unchecked)}</p>
      )}
      {preview.sampleOnB.length > 0 && (
        <>
          <p className="mt-2 font-medium">{t.newIn(profile.destination.calendarName)}</p>
          {list(preview.sampleOnB)}
        </>
      )}
      {preview.sampleOnA.length > 0 && (
        <>
          <p className="mt-2 font-medium">{t.newIn(profile.source.calendarName)}</p>
          {list(preview.sampleOnA)}
        </>
      )}
    </section>
  );
}

/**
 * How private source events and Google birthdays are copied (wizard and edit form). The birthday
 * choice shows only when a Google calendar is a source (`birthdays` undefined otherwise).
 */
function PrivacyFields({
  privateEvents,
  onPrivateEvents,
  birthdays,
  onBirthdays,
}: {
  privateEvents: ProfileOptions["privateEvents"];
  onPrivateEvents: (v: ProfileOptions["privateEvents"]) => void;
  birthdays: ProfileOptions["birthdays"] | undefined;
  onBirthdays: (v: ProfileOptions["birthdays"]) => void;
}) {
  return (
    <>
      <label className="block text-sm">
        {t.privateEvents}
        <select
          value={privateEvents}
          onChange={(e) => onPrivateEvents(e.target.value as ProfileOptions["privateEvents"])}
          className={inputClass}
        >
          <option value="busy_placeholder">{t.privateBusy}</option>
          <option value="skip">{t.privateSkip}</option>
          <option value="copy_subject">{t.privateCopy}</option>
        </select>
      </label>
      {birthdays !== undefined && (
        <label className="block text-sm">
          {t.birthdays}
          <select
            value={birthdays}
            onChange={(e) => onBirthdays(e.target.value as ProfileOptions["birthdays"])}
            className={inputClass}
          >
            <option value="skip">{t.privateSkip}</option>
            <option value="busy_placeholder">{t.privateBusy}</option>
            <option value="copy_subject">{t.privateCopy}</option>
          </select>
          <span className="mt-1 block text-xs text-muted">{t.birthdaysNote}</span>
        </label>
      )}
    </>
  );
}

/** A titled group of the edit form, named like the matching wizard step. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-3 border-t border-line pt-3 md:grid-cols-2">
      <legend className="pr-2 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

/** A checkbox on its own full-width row, box aligned with the first line of its label. */
function CheckRow({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[16px_minmax(0,1fr)] items-start gap-2.5 text-sm md:col-span-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-brand"
      />
      <span>
        <label htmlFor={id}>{label}</label>
        {hint && <InfoTip id={`${id}-hint`} text={hint} label={t.moreInfo} />}
      </span>
    </div>
  );
}
