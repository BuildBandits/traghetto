import { useSyncExternalStore } from "react";
import { en, type Strings } from "./i18n/en";
import { it } from "./i18n/it";

export type { Strings };
export type Language = "en" | "it";

/** Languages offered in the UI. Add a dictionary in ./i18n and list it here. */
export const LANGUAGES: Record<Language, string> = { en: "English", it: "Italiano" };
const DICTIONARIES: Record<Language, Strings> = { en, it };

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem("language");
    if (saved === "en" || saved === "it") return saved;
  } catch {
    // Storage unavailable: fall back to the browser language.
  }
  return navigator.language.toLowerCase().startsWith("it") ? "it" : "en";
}

/** Current language and its strings. Live bindings: always read them at render time. */
export let language: Language = initialLanguage();
export let strings: Strings = DICTIONARIES[language];
document.documentElement.lang = language;

const listeners = new Set<() => void>();

export function setLanguage(next: Language): void {
  language = next;
  strings = DICTIONARIES[next];
  document.documentElement.lang = next;
  try {
    localStorage.setItem("language", next);
  } catch {
    // Storage unavailable: the choice lasts for this page view.
  }
  for (const l of listeners) l();
}

/** Re-renders the caller when the language changes. */
export function useLanguage(): Language {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => language,
  );
}

/** A section of the strings that always resolves in the current language. */
export function section<K extends keyof Strings>(key: K): Strings[K] {
  return new Proxy({} as object, {
    get: (_target, prop) => (strings[key] as Record<string | symbol, unknown>)[prop],
  }) as Strings[K];
}
