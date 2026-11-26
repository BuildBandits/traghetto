import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

// One theme for the whole page, shared by the sidebar menu and Settings.
const media = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
let theme: Theme = (() => {
  try {
    const saved = localStorage.getItem("theme");
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
})();

function apply() {
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" || (theme === "system" && media.matches),
  );
}
apply();
media.addEventListener("change", apply);

export function setTheme(next: Theme): void {
  theme = next;
  try {
    if (next === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", next);
  } catch {
    // Storage unavailable: the theme still applies for this page view.
  }
  apply();
  for (const l of listeners) l();
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => theme,
  );
  return [current, setTheme];
}
