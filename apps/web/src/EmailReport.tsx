import type {
  CalendarSummary,
  ConnectionSummary,
  ReportCalendar,
  ReportSettings,
  SyncProfileSummary,
} from "@traghetto/shared";
import { type FormEvent, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { errorText, MailChannelCard } from "./MailSettings";
import { useMe } from "./me";
import { language, section, strings } from "./strings";
import { Button, Card, CardHead, ErrorText, inputClass, Pill } from "./ui";
import { useSettings } from "./userSettings";

const t = section("mailPage");
const MAX_CALENDARS = 10;

type Frequency = "off" | "daily" | "weekly";
interface Source {
  connection: ConnectionSummary;
  calendars: CalendarSummary[];
}

const keyOf = (c: ReportCalendar) => `${c.connectionId}\n${c.calendarId}`;
// 2024-01-01 was a Monday: ISO weekday d is January d.
const weekdayName = (d: number) =>
  new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(
    Date.UTC(2024, 0, d),
  );
const hhmm = (h: number) => `${String(h).padStart(2, "0")}:00`;
const when = (ms: number, timeZone: string | null) =>
  new Intl.DateTimeFormat(language, {
    ...(timeZone && { timeZone }),
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);

/**
 * The Report page: how the instance sends mail (owner only), then the user's own report. The
 * report card reloads when the channel becomes ready or stops being ready.
 */
export function ReportPage() {
  const me = useMe();
  const [revision, setRevision] = useState(0);
  return (
    <>
      {me?.role === "owner" && <MailChannelCard onReadyChange={() => setRevision((r) => r + 1)} />}
      <ReportCard key={revision} />
    </>
  );
}

/** Report → E-mail report: every user picks when, where and which calendars. */
export function ReportCard() {
  const settings = useSettings();
  const [report, setReport] = useState<ReportSettings | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [frequency, setFrequency] = useState<Frequency>("off");
  const [weekday, setWeekday] = useState(1);
  const [hour, setHour] = useState(7);
  const [address, setAddress] = useState("");
  const [selected, setSelected] = useState<ReportCalendar[]>([]);
  const [birthdays, setBirthdays] = useState(false);
  const [code, setCode] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = (r: ReportSettings) => {
    setReport(r);
    if (r.status === "off") return;
    setFrequency(r.frequency);
    setWeekday(r.weekday ?? 1);
    setHour(r.hour);
    setAddress(r.address ?? "");
    setSelected(r.calendars);
    setBirthdays(r.includeBirthdays);
  };

  useEffect(() => {
    void (async () => {
      try {
        const r = await api<ReportSettings>("/report");
        setReport(r);
        if (!r.channelReady) return;
        const [connections, profiles] = await Promise.all([
          api<ConnectionSummary[]>("/connections"),
          api<SyncProfileSummary[]>("/sync-profiles"),
        ]);
        setSources(
          await Promise.all(
            connections.map(async (connection) => ({
              connection,
              calendars: await api<CalendarSummary[]>(
                `/connections/${connection.id}/calendars`,
              ).catch(() => []),
            })),
          ),
        );
        setHour(r.hour);
        // Off: start from the calendars the user already syncs.
        const used = new Map<string, ReportCalendar>();
        for (const side of profiles.flatMap((p) => [p.source, p.destination])) {
          const c = {
            connectionId: side.connectionId,
            calendarId: side.calendarId,
            name: side.calendarName,
          };
          used.set(keyOf(c), c);
        }
        setSelected([...used.values()].slice(0, MAX_CALENDARS));
        show(r);
      } catch {
        setError(section("people").loadFailed);
      }
    })();
  }, []);

  const run = async (fn: () => Promise<void>, failed = errorText) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(failed(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(
      async () => {
        if (frequency === "off") {
          if (report?.status !== "off") await api("/report", { method: "DELETE" });
          setReport({ ...report!, status: "off" });
        } else {
          const json = {
            frequency,
            weekday: frequency === "weekly" ? weekday : null,
            hour,
            language,
            address,
            calendars: selected,
            includeBirthdays: birthdays,
          };
          show(await api<ReportSettings>("/report", { method: "PUT", json }));
        }
        setEditing(false);
        setNotice(section("settingsPage").saved);
      },
      (err) => {
        // The settings were saved but the code mail failed: show the code field anyway.
        if (err instanceof ApiRequestError && err.status === 502) {
          void api<ReportSettings>("/report").then(show, () => undefined);
          return t.codeNotSent;
        }
        return errorText(err);
      },
    );
  };

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      show(await api<ReportSettings>("/report/confirm", { method: "POST", json: { code } }));
      setCode("");
    });
  };

  const resend = () =>
    void run(
      async () => {
        await api("/report/resend", { method: "POST" });
        setNotice(t.codeSent);
      },
      (err) =>
        err instanceof ApiRequestError && err.status === 502 ? t.codeNotSent : errorText(err),
    );

  const sendNow = () =>
    void run(
      async () => {
        await api("/report/send-now", { method: "POST" });
        setNotice(t.sendNowQueued);
      },
      (err) =>
        err instanceof ApiRequestError && err.status === 429 ? t.sendNowWait : errorText(err),
    );

  const header = (
    <>
      <CardHead
        title={t.reportTitle}
        pill={
          report &&
          {
            off: <Pill tone="idle">{t.badge.off}</Pill>,
            pending: <Pill tone="warn">{t.badge.pending}</Pill>,
            active: <Pill tone="ok">{t.badge.active}</Pill>,
            suspended: <Pill tone="bad">{t.badge.suspended}</Pill>,
          }[report.status]
        }
      />
      <p className="mt-1 text-sm text-muted">{t.reportHelp}</p>
    </>
  );
  const messages = (
    <>
      {notice && (
        <p role="status" className="mt-2 text-sm text-ok">
          {notice}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
  if (!report || !settings) return error ? <ErrorText>{error}</ErrorText> : <Card>{header}</Card>;
  // Nothing can be sent now, but a report that is on can always be turned off.
  const blocked = !report.channelReady
    ? report.channelConfigured
      ? t.notTested
      : t.notSetUp
    : !settings.timeZone
      ? t.needsZone
      : null;
  if (blocked)
    return (
      <Card>
        {header}
        <p className="mt-3 text-sm">{blocked}</p>
        {report.status !== "off" && (
          <Button
            variant="secondary"
            className="mt-3"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api("/report", { method: "DELETE" });
                setReport({ ...report, status: "off" });
                setNotice(t.turnedOff);
              })
            }
          >
            {t.turnOff}
          </Button>
        )}
        {messages}
      </Card>
    );

  const isSelected = (c: ReportCalendar) => selected.some((s) => keyOf(s) === keyOf(c));
  // Birthdays exist only in Google calendars: the choice shows once a Google account is connected.
  const hasGoogle = sources.some((s) => s.connection.provider === "google");
  const toggle = (c: ReportCalendar) =>
    setSelected(isSelected(c) ? selected.filter((s) => keyOf(s) !== keyOf(c)) : [...selected, c]);
  const field = "block text-sm font-medium";
  // Off: the form is the only thing to show. Otherwise a one-line summary until Edit.
  const open = editing || report.status === "off";

  return (
    <>
      <Card>
        {header}
        {report.status === "suspended" && (
          <p className="mt-3 rounded-xl border border-warn bg-warn-soft p-3 text-sm">
            {t.suspended}
          </p>
        )}
        {report.status === "pending" && (
          <form
            onSubmit={confirm}
            className="mt-3 rounded-xl border border-brand bg-brand-soft p-3"
          >
            <p className="text-sm">{t.pending}</p>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="block w-32 text-sm font-medium">
                {t.code}
                <input
                  required
                  value={code}
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  autoComplete="one-time-code"
                  onChange={(e) => setCode(e.target.value.trim())}
                  className={inputClass}
                />
              </label>
              <Button type="submit" disabled={busy}>
                {t.confirm}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={resend}>
                {t.resend}
              </Button>
            </div>
          </form>
        )}

        {!open && (
          <>
            <dl className="mt-4 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {[
                [
                  t.schedule,
                  report.frequency === "weekly"
                    ? t.everyWeek(weekdayName(report.weekday ?? 1), hhmm(report.hour))
                    : t.everyDay(hhmm(report.hour)),
                ],
                [
                  t.nextReport,
                  !report.nextAt
                    ? "—"
                    : // Due already: the next 5-minute tick sends it.
                      report.nextAt - Date.now() < 10 * 60_000
                      ? t.nextSoon
                      : when(report.nextAt, settings.timeZone),
                ],
                [
                  t.lastReport,
                  report.lastSentAt ? when(report.lastSentAt, settings.timeZone) : t.never,
                ],
                [t.address, report.address ?? "—"],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs tracking-wide text-muted uppercase">{label}</dt>
                  <dd className="mt-0.5 font-medium wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 text-sm">
              <p className="text-xs tracking-wide text-muted uppercase">
                {t.calendars(report.calendars.length)}
              </p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {report.calendars.map((c) => (
                  <li
                    key={keyOf(c)}
                    className="rounded-full border border-line bg-brand-soft px-2.5 py-0.5 text-xs font-medium"
                  >
                    {c.name}
                  </li>
                ))}
              </ul>
              {hasGoogle && (
                <p className="mt-2 text-xs text-muted">
                  {report.includeBirthdays ? t.birthdaysIncluded : t.birthdaysExcluded}
                </p>
              )}
            </div>
            <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
              {report.status === "active" && (
                <Button variant="secondary" disabled={busy} onClick={sendNow}>
                  {t.sendNow}
                </Button>
              )}
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t.edit}
              </Button>
            </div>
          </>
        )}
        {open && (
          <form onSubmit={save} className="mt-3 grid gap-4 md:grid-cols-2">
            <label className={field}>
              {t.frequency}
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as Frequency)}
                className={inputClass}
              >
                {(["off", "daily", "weekly"] as const).map((f) => (
                  <option key={f} value={f}>
                    {t[f]}
                  </option>
                ))}
              </select>
            </label>
            {frequency !== "off" && (
              <>
                {frequency === "weekly" && (
                  <label className={field}>
                    {t.weekday}
                    <select
                      value={weekday}
                      onChange={(e) => setWeekday(Number(e.target.value))}
                      className={inputClass}
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                        <option key={d} value={d}>
                          {weekdayName(d)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className={field}>
                  {t.hour}
                  <select
                    value={hour}
                    onChange={(e) => setHour(Number(e.target.value))}
                    className={inputClass}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {`${String(h).padStart(2, "0")}:00`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={field}>
                  {t.address}
                  <input
                    required
                    type="email"
                    list="report-addresses"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className={inputClass}
                  />
                  <datalist id="report-addresses">
                    {[...new Set(sources.map((s) => s.connection.email).filter(Boolean))].map(
                      (a) => (
                        <option key={a} value={a!} />
                      ),
                    )}
                  </datalist>
                </label>
                <fieldset className="md:col-span-2">
                  <legend className="text-sm font-medium">{t.calendars(selected.length)}</legend>
                  <div className="mt-1 grid gap-3 sm:grid-cols-2">
                    {sources
                      .filter((s) => s.calendars.length > 0)
                      .map(({ connection, calendars }) => (
                        <div key={connection.id} className="text-sm">
                          <p className="text-xs text-muted">
                            {connection.email ?? connection.displayName ?? connection.provider}
                          </p>
                          {calendars.map((cal) => {
                            const c = {
                              connectionId: connection.id,
                              calendarId: cal.id,
                              name: cal.name,
                            };
                            const on = isSelected(c);
                            return (
                              <label key={cal.id} className="mt-1 flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={on}
                                  disabled={!on && selected.length >= MAX_CALENDARS}
                                  onChange={() => toggle(c)}
                                />
                                {cal.name}
                              </label>
                            );
                          })}
                        </div>
                      ))}
                  </div>
                  {/* Saved calendars that are gone (account removed, calendar deleted): let the user uncheck them. */}
                  {selected
                    .filter(
                      (s) =>
                        !sources.some((src) =>
                          src.calendars.some(
                            (cal) =>
                              keyOf({
                                connectionId: src.connection.id,
                                calendarId: cal.id,
                                name: "",
                              }) === keyOf(s),
                          ),
                        ),
                    )
                    .map((c) => (
                      <label key={keyOf(c)} className="mt-2 flex items-center gap-2 text-sm">
                        <input type="checkbox" checked onChange={() => toggle(c)} />
                        {c.name} {t.unavailable}
                      </label>
                    ))}
                </fieldset>
                {hasGoogle && (
                  <label className="grid cursor-pointer gap-3 rounded-xl border border-line p-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center md:col-span-2">
                    <span className="text-sm">
                      <b className="block">{t.includeBirthdays}</b>
                      <span className="text-muted">{t.includeBirthdaysNote}</span>
                    </span>
                    <input
                      type="checkbox"
                      className="size-4 accent-brand"
                      checked={birthdays}
                      onChange={(e) => setBirthdays(e.target.checked)}
                    />
                  </label>
                )}
              </>
            )}
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <Button
                type="submit"
                disabled={
                  busy ||
                  (frequency !== "off" && selected.length === 0) ||
                  (frequency === "off" && report.status === "off")
                }
              >
                {t.save}
              </Button>
              {report.status !== "off" && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    show(report);
                    setEditing(false);
                  }}
                >
                  {t.cancel}
                </Button>
              )}
            </div>
          </form>
        )}
        {messages}
      </Card>
      {report.status !== "off" && <ReportPreview />}
    </>
  );
}

/** The report as it would be sent now, rendered by the server in a sandboxed frame. */
function ReportPreview() {
  // A new value reloads the frame; null: not asked yet (it reads the calendars, so on demand).
  const [stamp, setStamp] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <Card>
      <CardHead title={t.previewTitle} />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted">{t.previewHelp}</p>
        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => {
            setLoading(true);
            setStamp(Date.now());
          }}
        >
          {stamp === null ? t.previewShow : t.previewRefresh}
        </Button>
      </div>
      {loading && (
        <p role="status" className="mt-2 text-sm text-muted">
          {strings.loading}
        </p>
      )}
      {stamp !== null && (
        <iframe
          key={stamp}
          title={t.previewTitle}
          src={`/api/v1/report/preview?t=${stamp}`}
          sandbox=""
          onLoad={() => setLoading(false)}
          className="mt-3 h-[640px] w-full rounded-lg border border-line bg-white"
        />
      )}
    </Card>
  );
}
