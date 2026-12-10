import { ACTIVITY_RETENTION_DAYS, type DataExport, type UserSettings } from "@traghetto/shared";
import { type FormEvent, useMemo, useState } from "react";
import { api, ApiRequestError } from "./api";
import { ReportCard } from "./EmailReport";
import { icons } from "./icons";
import { MailChannelCard } from "./MailSettings";
import { useMe } from "./me";
import { People, Profile } from "./People";
import { Security, Sessions } from "./Security";
import { language, LANGUAGES, type Language, section, setLanguage, strings } from "./strings";
import { type Theme, useTheme } from "./theme";
import { Button, Card, ErrorText, inputClass } from "./ui";
import { browserTimeZone, saveSettings, useSettings } from "./userSettings";

const t = section("settingsPage");

export function Settings() {
  const settings = useSettings();
  const me = useMe();
  const [theme, setTheme] = useTheme();
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Remounts the report card when the owner changes the channel, so "not set up" goes away.
  const [mailVersion, setMailVersion] = useState(0);

  if (!settings) return <p>{strings.loading}</p>;

  // Each choice is saved as soon as it changes.
  const save = (patch: Partial<UserSettings>) => {
    setSaved(false);
    setError(null);
    saveSettings(patch)
      .then(() => setSaved(true))
      .catch(() => setError(t.saveFailed));
  };

  return (
    <>
      <Profile />
      <Card className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">{t.timeZone}</span>
          <select
            id="time-zone"
            value={settings.timeZone ?? ""}
            onChange={(e) => save({ timeZone: e.target.value })}
            className={inputClass}
          >
            {!settings.timeZone && <option value="">{t.chooseTimeZone}</option>}
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted">
            {settings.timeZone ? t.timeZoneHelp : t.suggested(browserTimeZone())}
          </span>
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t.retention}</span>
          <select
            value={settings.activityRetentionDays}
            onChange={(e) =>
              save({
                activityRetentionDays: Number(
                  e.target.value,
                ) as UserSettings["activityRetentionDays"],
              })
            }
            className={inputClass}
          >
            {ACTIVITY_RETENTION_DAYS.map((d) => (
              <option key={d} value={d}>
                {t.days(d)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted">{t.retentionHelp}</span>
        </label>
        {(saved || error) && (
          <div className="md:col-span-2">
            {saved && (
              <p role="status" className="text-sm text-ok">
                {t.saved}
              </p>
            )}
            {error && <ErrorText>{error}</ErrorText>}
          </div>
        )}
      </Card>

      <Card className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">{strings.theme.label}</span>
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as Theme)}
            className={inputClass}
          >
            {(["system", "light", "dark"] as const).map((v) => (
              <option key={v} value={v}>
                {strings.theme[v]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t.language}</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            className={inputClass}
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </Card>

      {me?.role === "owner" && <MailChannelCard onChange={() => setMailVersion((v) => v + 1)} />}
      <ReportCard key={mailVersion} />

      <Security />
      <Sessions />
      {me?.role === "owner" && <People />}
      <YourData />
    </>
  );
}

/** Export without secrets, and deletion of this user's synchronization data. */
function YourData() {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exportData = async () => {
    setError(null);
    try {
      const data = await api<DataExport>("/data/export");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `traghetto-export-${data.exportedAt.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(t.exportFailed);
    }
  };

  const deleteAll = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/data/delete", { method: "POST", json: { confirm: typed } });
      // Everything the dashboard shows is gone: start over from Overview.
      location.assign("/");
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.category === "reauthentication_required"
          ? section("security").signInAgain
          : t.deleteFailed,
      );
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className="text-lg font-semibold">{t.dataTitle}</h2>
      <p className="mt-1 text-sm text-muted">{t.dataHelp}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={exportData}>
          {t.export}
        </Button>
        {!confirming && (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t.deleteAll}
          </Button>
        )}
      </div>
      {confirming && (
        <form
          onSubmit={deleteAll}
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-bad bg-bad-soft p-3 text-sm"
        >
          <span className="text-bad">{icons.alert}</span>
          <div className="min-w-0 flex-1 space-y-2">
            <p>{t.deleteExplain}</p>
            <label className="block">
              {t.typeDelete}
              <input
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
                className={`${inputClass} max-w-48`}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={busy || typed !== "DELETE"}>
                {t.deleteConfirm}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setConfirming(false);
                  setTyped("");
                }}
              >
                {strings.setup.cancel}
              </Button>
            </div>
          </div>
        </form>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

/** Reminder shown until the user picks a time zone. */
export function TimeZoneNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!settings || settings.timeZone) return null;
  const zone = browserTimeZone();
  const applyBrowserZone = async () => {
    setBusy(true);
    setFailed(false);
    try {
      // Saving hides the notice: useSettings listeners get the new value.
      await saveSettings({ timeZone: zone });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warn bg-warn-soft p-3 text-sm"
    >
      <p className="min-w-0 flex-1 basis-64">
        {t.notice} {t.detected(zone)}
        {failed && <span className="block text-bad">{t.saveFailed}</span>}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="warn"
          disabled={busy}
          onClick={() => void applyBrowserZone()}
        >
          {t.useZone(zone)}
        </Button>
        <button type="button" className="underline" onClick={onOpenSettings}>
          {t.otherZone}
        </button>
      </div>
    </div>
  );
}
