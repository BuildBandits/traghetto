import type { UserSettings } from "@traghetto/shared";
import { useEffect, useState } from "react";
import { api } from "./api";
import { language } from "./strings";

let cached: Promise<UserSettings> | null = null;
const listeners = new Set<(s: UserSettings) => void>();

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Shared user settings, fetched once per page load. */
export function useSettings(): UserSettings | null {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  useEffect(() => {
    cached ??= api<UserSettings>("/settings");
    cached
      .then(setSettings)
      .catch(() => setSettings({ timeZone: null, activityRetentionDays: 30 }));
    listeners.add(setSettings);
    return () => {
      listeners.delete(setSettings);
    };
  }, []);
  return settings;
}

export async function saveSettings(patch: Partial<UserSettings>): Promise<void> {
  const next = await api<UserSettings>("/settings", { method: "PATCH", json: patch });
  cached = Promise.resolve(next);
  for (const l of listeners) l(next);
}

/** Formats an instant (ISO with Z) or a date (YYYY-MM-DD) for display in the user's zone. */
export function formatWhen(value: string, timeZone: string | null): string {
  if (value.length === 10) {
    return new Date(`${value}T12:00:00Z`).toLocaleDateString(language, { timeZone: "UTC" });
  }
  return new Date(value).toLocaleString(language, {
    timeZone: timeZone ?? browserTimeZone(),
    dateStyle: "medium",
    timeStyle: "short",
  });
}
