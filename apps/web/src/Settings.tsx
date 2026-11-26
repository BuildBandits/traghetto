import { type FormEvent, useEffect, useMemo, useState } from "react";
import { browserTimeZone, saveTimeZone, useSettings } from "./userSettings";
import { language, LANGUAGES, type Language, section, setLanguage, strings } from "./strings";
import { Security } from "./Security";
import { Button, Card, ErrorText, inputClass } from "./ui";

const t = section("settingsPage");

export function Settings() {
  const settings = useSettings();
  const [timeZone, setTimeZone] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);

  useEffect(() => {
    if (settings) setTimeZone(settings.timeZone ?? browserTimeZone());
  }, [settings]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    try {
      await saveTimeZone(timeZone);
      setSaved(true);
    } catch {
      setError(t.saveFailed);
    }
  };

  if (!settings) return <p>{strings.loading}</p>;

  return (
    <>
      <Card>
        <label className="mb-4 block max-w-md text-sm">
          {t.language}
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
        <form onSubmit={submit} className="max-w-md space-y-3">
          <label className="block text-sm">
            {t.timeZone}
            <select
              value={timeZone}
              onChange={(e) => {
                setTimeZone(e.target.value);
                setSaved(false);
              }}
              className={inputClass}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-muted">{t.timeZoneHelp}</p>
          {!settings.timeZone && <p className="text-xs">{t.suggested(browserTimeZone())}</p>}
          {error && <ErrorText>{error}</ErrorText>}
          {saved && (
            <p role="status" className="text-sm text-ok">
              {t.saved}
            </p>
          )}
          <Button type="submit">{strings.setup.save}</Button>
        </form>
      </Card>
      <Security />
    </>
  );
}

/** Reminder shown until the user picks a time zone. */
export function TimeZoneNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const settings = useSettings();
  if (!settings || settings.timeZone) return null;
  return (
    <p role="status" className="rounded-xl border border-warn bg-warn-soft p-3 text-sm">
      {t.notice}{" "}
      <button type="button" className="underline" onClick={onOpenSettings}>
        {t.openSettings}
      </button>
    </p>
  );
}
