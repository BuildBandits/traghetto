import type { HealthResponse, InstanceStatus } from "@calendarbridge/shared";
import { useEffect, useRef, useState } from "react";
import { Accounts } from "./Accounts";
import { Activity } from "./Activity";
import { Conflicts } from "./Conflicts";
import { Gate } from "./Gate";
import { icons } from "./icons";
import { PrivacyPolicy, TermsOfService } from "./Legal";
import { Profiles } from "./Profiles";
import { Settings, TimeZoneNotice } from "./Settings";
import { type Language, language, LANGUAGES, setLanguage, strings } from "./strings";

const PAGES = [
  { path: "/", key: "overview" },
  { path: "/profiles", key: "profiles" },
  { path: "/accounts", key: "accounts" },
  { path: "/activity", key: "activity" },
  { path: "/conflicts", key: "conflicts" },
  { path: "/settings", key: "settings" },
] as const;

export type Theme = "system" | "light" | "dark";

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

export function useTheme(): [Theme, (t: Theme) => void] {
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
  return <Gate>{(logout, status) => <Shell onLogout={logout} status={status} />}</Gate>;
}

/** Segmented control: one choice out of a few, shown as pills. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; content: React.ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex gap-0.5 rounded-full border border-line bg-page p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.label}
          title={o.label}
          onClick={() => onChange(o.value)}
          className="inline-flex items-center rounded-full px-2 py-1 text-xs font-semibold text-muted aria-checked:bg-surface aria-checked:text-brand aria-checked:shadow-sm"
        >
          {o.content}
        </button>
      ))}
    </div>
  );
}

function AccountRow({ version, onLogout }: { version: string; onLogout: () => void }) {
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("click", close);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("click", close);
      removeEventListener("keydown", esc);
    };
  }, [open]);

  const iconButton =
    "grid place-items-center rounded-lg border border-transparent p-1.5 text-muted hover:border-line hover:bg-page hover:text-ink aria-expanded:border-line aria-expanded:bg-page aria-expanded:text-ink";

  return (
    <div
      ref={ref}
      className="relative grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-line pt-3.5"
    >
      <span
        aria-hidden="true"
        className="grid size-8 place-items-center rounded-full bg-brand-soft font-display font-semibold text-brand"
      >
        {strings.account.owner.charAt(0)}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <b className="text-sm text-ink">{strings.account.owner}</b>
        <span className="text-xs text-muted">v{version}</span>
      </span>
      <span className="inline-flex gap-0.5">
        <button
          type="button"
          className={iconButton}
          aria-expanded={open}
          aria-controls="prefs-menu"
          aria-label={strings.account.preferences}
          title={strings.account.preferences}
          onClick={() => setOpen(!open)}
        >
          {icons.settings}
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label={strings.signOut}
          title={strings.signOut}
          onClick={onLogout}
        >
          {icons.signOut}
        </button>
      </span>
      {open && (
        <div
          id="prefs-menu"
          className="absolute inset-x-0 bottom-[calc(100%+8px)] z-20 flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-2.5 shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>{strings.theme.label}</span>
            <Segmented<Theme>
              label={strings.theme.label}
              value={theme}
              onChange={setTheme}
              options={[
                { value: "system", label: strings.theme.system, content: icons.system },
                { value: "light", label: strings.theme.light, content: icons.light },
                { value: "dark", label: strings.theme.dark, content: icons.dark },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>{strings.account.language}</span>
            <Segmented<Language>
              label={strings.account.language}
              value={language}
              onChange={setLanguage}
              options={(Object.keys(LANGUAGES) as Language[]).map((code) => ({
                value: code,
                label: LANGUAGES[code],
                content: code.toUpperCase(),
              }))}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Shell({ onLogout, status }: { onLogout: () => void; status: InstanceStatus }) {
  const [path, navigate] = usePath();
  const [menuOpen, setMenuOpen] = useState(false);
  const page = PAGES.find((p) => p.path === path) ?? PAGES[0];
  const go = (to: string) => {
    navigate(to);
    setMenuOpen(false);
    scrollTo(0, 0);
  };

  return (
    <div className="min-h-screen md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="sticky top-0 z-10 flex flex-col gap-4 border-b border-line bg-surface px-4 py-3 md:h-screen md:border-r md:border-b-0 md:px-3.5 md:py-5">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-display text-lg font-semibold">
            <img src="/icon-192.png" alt="" width={28} height={28} className="md:hidden" />
            {strings.appName}
          </p>
          <button
            type="button"
            className="rounded-lg border border-line p-1.5 md:hidden"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            aria-label={strings.account.menu}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {icons.menu}
          </button>
        </div>
        <nav
          id="main-nav"
          aria-label="Main"
          className={`${menuOpen ? "flex" : "hidden"} flex-col gap-0.5 md:flex`}
        >
          {PAGES.map((p) => (
            <a
              key={p.path}
              href={p.path}
              aria-current={p === page ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                go(p.path);
              }}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink hover:bg-brand-soft aria-[current=page]:bg-brand-soft aria-[current=page]:font-semibold aria-[current=page]:text-brand"
            >
              {icons[p.key]}
              {strings.nav[p.key]}
            </a>
          ))}
        </nav>
        <div className={`${menuOpen ? "flex" : "hidden"} mt-auto flex-col md:flex`}>
          <div className="mb-3.5 hidden flex-col items-center gap-1.5 md:flex">
            <img
              src="/icon-192.png"
              alt=""
              width={88}
              height={88}
              className="opacity-45 transition-opacity hover:opacity-75 motion-reduce:transition-none"
            />
            <span className="font-display font-semibold text-ink/80">{strings.appName}</span>
          </div>
          <AccountRow version={status.version} onLogout={onLogout} />
        </div>
      </aside>
      <main className="min-w-0 px-4 pt-7 pb-12 md:px-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-5">
          <h1 className="text-2xl font-semibold">{strings.nav[page.key]}</h1>
          {page.key !== "settings" && <TimeZoneNotice onOpenSettings={() => go("/settings")} />}
          {page.key === "overview" && (
            <>
              <ApiStatus />
              <p className="text-sm">{strings.overviewIntro}</p>
            </>
          )}
          {page.key === "accounts" && <Accounts />}
          {page.key === "profiles" && <Profiles />}
          {page.key === "activity" && <Activity />}
          {page.key === "settings" && <Settings />}
          {page.key === "conflicts" && <Conflicts />}
        </div>
      </main>
    </div>
  );
}
