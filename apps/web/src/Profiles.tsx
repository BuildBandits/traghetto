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
} from "@calendarbridge/shared";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiRequestError } from "./api";
import { formatWhen, useSettings } from "./userSettings";
import { section, strings } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

const t = section("profiles");

export function Profiles() {
  const [profiles, setProfiles] = useState<SyncProfileSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<SyncProfileSummary[]>("/sync-profiles")
      .then(setProfiles)
      .catch(() => setError(t.loadFailed));
  }, []);
  useEffect(load, [load]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!profiles) return <p>{strings.loading}</p>;

  return (
    <div className="space-y-4">
      {profiles.map((p) => (
        <ProfileCard key={p.id} profile={p} onChange={load} />
      ))}
      {profiles.length === 0 && !creating && <p className="text-sm">{t.none}</p>}
      {creating ? (
        <CreateProfile
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            load();
          }}
        />
      ) : (
        <Button onClick={() => setCreating(true)}>{t.create}</Button>
      )}
    </div>
  );
}

function useCalendars(connectionId: string) {
  const [calendars, setCalendars] = useState<CalendarSummary[] | null>(null);
  useEffect(() => {
    setCalendars(null);
    if (!connectionId) return;
    api<CalendarSummary[]>(`/connections/${connectionId}/calendars`)
      .then(setCalendars)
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
  const [copyLocation, setCopyLocation] = useState(false);
  const [skipDeclined, setSkipDeclined] = useState(true);
  const [recurrence, setRecurrence] = useState<ProfileOptions["recurrence"]>("series");
  const [prefix, setPrefix] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ConnectionSummary[]>("/connections").then((list) => {
      const active = list.filter((c) => c.status === "active");
      setConnections(active);
      setSourceConn(active.find((c) => c.provider === "microsoft")?.id ?? "");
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
          options: { privateEvents, copyLocation, skipDeclined, subjectPrefix: prefix, recurrence },
        },
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.createFailed);
    }
  };

  const label = (c: ConnectionSummary) => `${c.email ?? c.displayName ?? c.id}`;
  const providerName = (c: ConnectionSummary) =>
    c.provider === "microsoft" ? "Microsoft 365" : "Google";

  return (
    <Card>
      <h2 className="mb-3 text-lg font-semibold">{t.create}</h2>
      {destOptions.length === 0 && connections.length > 0 && (
        <p className="mb-3 text-sm">{t.needAccounts}</p>
      )}
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <label className="block text-sm md:col-span-2">
          {t.name}
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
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
        <label className="block text-sm">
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
          {t.privateEvents}
          <select
            value={privateEvents}
            onChange={(e) => setPrivateEvents(e.target.value as ProfileOptions["privateEvents"])}
            className={inputClass}
          >
            <option value="busy_placeholder">{t.privateBusy}</option>
            <option value="skip">{t.privateSkip}</option>
            <option value="copy_subject">{t.privateCopy}</option>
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
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={skipDeclined}
            onChange={(e) => setSkipDeclined(e.target.checked)}
          />
          {t.skipDeclined}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={copyLocation}
            onChange={(e) => setCopyLocation(e.target.checked)}
          />
          {t.copyLocation}
        </label>
        <p className="text-xs text-slate-600 md:col-span-2 dark:text-slate-400">
          {t.occurrencesNote}
        </p>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex gap-2 md:col-span-2">
          <Button type="submit">{t.save}</Button>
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
  onChange,
}: {
  profile: SyncProfileSummary;
  onChange: () => void;
}) {
  const [preview, setPreview] = useState<SyncPreview | TwoWayPreview | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateScan | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (path: string, method = "POST") => {
    setBusy(true);
    setError(null);
    try {
      await api(`/sync-profiles/${p.id}${path}`, { method });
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

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{p.name}</h2>
          <p className="text-sm">
            {p.source.calendarName} ({t.providerName[p.source.provider]}){" "}
            {p.direction === "bidirectional" ? "⇄" : "→"} {p.destination.calendarName} (
            {t.providerName[p.destination.provider]})
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t.windowLabel(p.windowPastDays, p.windowFutureDays)} · {t.every(p.intervalMinutes)}
          </p>
        </div>
        <span
          data-testid="profile-status"
          className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800"
        >
          {p.enabled ? t.health[p.health] : t.disabled}
        </span>
      </div>

      {p.healthReason === "bulk_delete_confirmation" && (
        <div role="alert" className="mt-3 rounded border border-amber-400 p-3 text-sm">
          <p>{t.bulkDelete}</p>
          <div className="mt-2 flex gap-2">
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
      {p.enabled && p.healthReason && p.healthReason !== "bulk_delete_confirmation" && (
        <ErrorText>{t.problem(p.healthReason)}</ErrorText>
      )}

      <dl className="mt-3 grid grid-cols-2 gap-1 text-xs md:grid-cols-3">
        <dt className="text-slate-600 dark:text-slate-400">{t.lastRun}</dt>
        <dd className="md:col-span-2">{when(p.lastRunAt)}</dd>
        <dt className="text-slate-600 dark:text-slate-400">{t.lastSuccess}</dt>
        <dd className="md:col-span-2">{when(p.lastSuccessAt)}</dd>
      </dl>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={runPreview}>
          {t.preview}
        </Button>
        {p.enabled ? (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => act("/run")}>
              {t.runNow}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => act("/pause")}>
              {t.pause}
            </Button>
          </>
        ) : (
          <Button disabled={busy || !p.previewedAt} onClick={() => act("/enable")}>
            {t.enable}
          </Button>
        )}
        {p.destination.provider === "google" && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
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
            }}
          >
            {t.findDuplicates}
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
          {t.edit}
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => act("", "DELETE")}>
          {t.delete}
        </Button>
      </div>
      {!p.enabled && !p.previewedAt && <p className="mt-2 text-xs">{t.previewFirst}</p>}
      {error && <ErrorText>{error}</ErrorText>}
      {editing && (
        <EditProfile
          profile={p}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setPreview(null);
            onChange();
          }}
        />
      )}
      {preview &&
        ("createOnA" in preview ? (
          <TwoWayPreviewView preview={preview} profile={p} />
        ) : (
          <PreviewView preview={preview} />
        ))}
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

function PreviewView({ preview }: { preview: SyncPreview }) {
  const settings = useSettings();
  const skipped = Object.entries(preview.skipped);
  return (
    <section
      className="mt-4 rounded bg-slate-50 p-3 text-sm dark:bg-slate-900"
      aria-label={t.preview}
    >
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

const ADOPT_BATCH = 30;

/** Minutes since the last run, measured from when the profile was enabled if it never ran. */
function staleMinutes(p: SyncProfileSummary): number {
  const last = Date.parse(p.lastRunAt ?? p.nextRunAt ?? "");
  return Number.isFinite(last) ? Math.floor((Date.now() - last) / 60_000) : 0;
}

/** An enabled, unpaused profile with no run for 3 intervals (at least 15 minutes). */
function isStale(p: SyncProfileSummary): boolean {
  if (!p.enabled || p.health === "paused" || p.health === "reauth_required") return false;
  return staleMinutes(p) > Math.max(15, p.intervalMinutes * 3);
}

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
    <section
      className="mt-4 rounded bg-slate-50 p-3 text-sm dark:bg-slate-900"
      aria-label={t.findDuplicates}
    >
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
  const [prefix, setPrefix] = useState(p.options.subjectPrefix);
  const [skipDeclined, setSkipDeclined] = useState(p.options.skipDeclined);
  const [copyLocation, setCopyLocation] = useState(p.options.copyLocation);
  const [twoWay, setTwoWay] = useState(p.direction === "bidirectional");
  const [recurrenceMode, setRecurrenceMode] = useState(p.options.recurrence);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const optionsChanged =
      privateEvents !== p.options.privateEvents ||
      prefix !== p.options.subjectPrefix ||
      skipDeclined !== p.options.skipDeclined ||
      copyLocation !== p.options.copyLocation ||
      recurrenceMode !== p.options.recurrence;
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
              subjectPrefix: prefix,
              skipDeclined,
              copyLocation,
              recurrence: recurrenceMode,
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
      className="mt-4 grid gap-3 rounded bg-slate-50 p-3 md:grid-cols-2 dark:bg-slate-900"
    >
      <label className="block text-sm md:col-span-2">
        {t.name}
        <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </label>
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
        {t.privateEvents}
        <select
          value={privateEvents}
          onChange={(e) => setPrivateEvents(e.target.value as ProfileOptions["privateEvents"])}
          className={inputClass}
        >
          <option value="busy_placeholder">{t.privateBusy}</option>
          <option value="skip">{t.privateSkip}</option>
          <option value="copy_subject">{t.privateCopy}</option>
        </select>
      </label>
      <label className="block text-sm">
        {t.prefix}
        <input value={prefix} onChange={(e) => setPrefix(e.target.value)} className={inputClass} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={skipDeclined}
          onChange={(e) => setSkipDeclined(e.target.checked)}
        />
        {t.skipDeclined}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={copyLocation}
          onChange={(e) => setCopyLocation(e.target.checked)}
        />
        {t.copyLocation}
      </label>
      <label className="flex items-start gap-2 text-sm md:col-span-2">
        <input
          type="checkbox"
          checked={twoWay}
          onChange={(e) => setTwoWay(e.target.checked)}
          className="mt-1"
        />
        <span>
          {t.twoWay}
          <span className="block text-xs text-slate-600 dark:text-slate-400">{t.twoWayNote}</span>
        </span>
      </label>
      <p className="text-xs md:col-span-2">{t.editNote}</p>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2 md:col-span-2">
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
    <section
      className="mt-4 rounded bg-slate-50 p-3 text-sm dark:bg-slate-900"
      aria-label={t.preview}
    >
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
