import type { HealthResponse } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { Accounts } from "./Accounts";
import { Activity } from "./Activity";
import { Gate } from "./Gate";
import { PrivacyPolicy, TermsOfService } from "./Legal";
import { Profiles } from "./Profiles";
import { Settings, TimeZoneNotice } from "./Settings";
import { strings } from "./strings";
import { Button } from "./ui";

const PAGES = [
  { path: "/", key: "overview" },
  { path: "/accounts", key: "accounts" },
  { path: "/profiles", key: "profiles" },
  { path: "/activity", key: "activity" },
  { path: "/conflicts", key: "conflicts" },
  { path: "/settings", key: "settings" },
] as const;

type Theme = "system" | "light" | "dark";

function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to: string) => {
    history.pushState(null, "", to);
    setPath(to);
  };
  return [path, navigate];
}

function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem("theme");
      return saved === "light" || saved === "dark" ? saved : "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && media.matches),
      );
    apply();
    try {
      if (theme === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", theme);
    } catch {
      // Storage unavailable: the theme still applies for this page view.
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  return [theme, setTheme];
}

function ApiStatus() {
  const [status, setStatus] = useState<string>(strings.apiChecking);
  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? (r.json() as Promise<HealthResponse>) : Promise.reject(new Error())))
      .then((h) => setStatus(`${h.status} (v${h.version})`))
      .catch(() => setStatus(strings.apiUnreachable));
  }, []);
  return (
    <p className="text-sm">
      {strings.apiStatus}: <span data-testid="api-status">{status}</span>
    </p>
  );
}

export function App() {
  // Public pages, reachable without signing in (linked from the OAuth consent screen).
  if (location.pathname === "/privacy") return <PrivacyPolicy />;
  if (location.pathname === "/terms") return <TermsOfService />;
  return <Gate>{(logout) => <Shell onLogout={logout} />}</Gate>;
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const [path, navigate] = usePath();
  const [theme, setTheme] = useTheme();
  const page = PAGES.find((p) => p.path === path) ?? PAGES[0];

  return (
    <div className="min-h-screen bg-white text-slate-900 md:flex dark:bg-slate-950 dark:text-slate-100">
      <aside className="border-b border-slate-200 p-4 md:w-56 md:border-r md:border-b-0 dark:border-slate-800">
        <p className="mb-4 flex items-center gap-2 font-semibold">
          <img src="/icon-192.png" alt="" width={28} height={28} />
          {strings.appName}
        </p>
        <nav aria-label="Main">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {PAGES.map((p) => (
              <li key={p.path}>
                <a
                  href={p.path}
                  aria-current={p === page ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(p.path);
                  }}
                  className="block rounded px-3 py-2 text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 aria-[current=page]:bg-slate-200 dark:hover:bg-slate-800 dark:aria-[current=page]:bg-slate-800"
                >
                  {strings.nav[p.key]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <label className="mt-6 block text-sm">
          {strings.theme.label}
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as Theme)}
            className="mt-1 block w-full rounded border border-slate-300 bg-transparent p-1 dark:border-slate-700"
          >
            <option value="system">{strings.theme.system}</option>
            <option value="light">{strings.theme.light}</option>
            <option value="dark">{strings.theme.dark}</option>
          </select>
        </label>
        <Button variant="secondary" className="mt-4 w-full" onClick={onLogout}>
          {strings.signOut}
        </Button>
      </aside>
      <main className="flex-1 p-6">
        <h1 className="mb-4 text-2xl font-semibold">{strings.nav[page.key]}</h1>
        {page.key !== "settings" && <TimeZoneNotice onOpenSettings={() => navigate("/settings")} />}
        {page.key === "overview" && (
          <>
            <ApiStatus />
            <p className="mt-2 text-sm">{strings.overviewIntro}</p>
          </>
        )}
        {page.key === "accounts" && <Accounts />}
        {page.key === "profiles" && <Profiles />}
        {page.key === "activity" && <Activity />}
        {page.key === "settings" && <Settings />}
        {page.key === "conflicts" && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            {strings.notImplemented}
          </p>
        )}
      </main>
    </div>
  );
}
