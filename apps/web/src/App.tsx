import { Invite } from "./Invite";
import { useMe } from "./me";
import type { InstanceStatus } from "@traghetto/shared";
import { useEffect, useState } from "react";
import { Accounts } from "./Accounts";
import { Activity } from "./Activity";
import { Conflicts } from "./Conflicts";
import { ReportPage } from "./EmailReport";
import { Gate } from "./Gate";
import { Overview } from "./Overview";
import { icons } from "./icons";
import { PROJECT_URL, PrivacyPolicy, TermsOfService } from "./Legal";
import { NotFound } from "./NotFound";
import { Profiles } from "./Profiles";
import { Settings, TimeZoneNotice } from "./Settings";
import { strings } from "./strings";
import { Wordmark } from "./ui";

const PAGES = [
  { path: "/", key: "overview" },
  // Accounts first: profiles need connected accounts.
  { path: "/accounts", key: "accounts" },
  { path: "/profiles", key: "profiles" },
  { path: "/activity", key: "activity" },
  { path: "/conflicts", key: "conflicts" },
  { path: "/report", key: "report" },
  { path: "/settings", key: "settings" },
] as const;

/** The address without a trailing slash: /profiles/ is /profiles. */
const currentPath = () => location.pathname.replace(/\/+$/, "") || "/";

function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const onPop = () => setPath(currentPath());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to: string) => {
    history.pushState(null, "", to);
    // A query (e.g. /profiles?edit=id) is read by the page itself.
    setPath(new URL(to, location.href).pathname);
  };
  return [path, navigate];
}

export function App() {
  // Public pages, reachable without signing in (linked from the OAuth consent screen).
  const path = currentPath();
  if (path === "/privacy") return <PrivacyPolicy />;
  if (path === "/terms") return <TermsOfService />;
  if (path === "/invite") return <Invite />;
  if (!PAGES.some((p) => p.path === path)) return <NotFound />;
  return <Gate>{(logout, status) => <Shell onLogout={logout} status={status} />}</Gate>;
}

function AccountRow({ onLogout }: { onLogout: () => void }) {
  const me = useMe();
  const role = me ? strings.account[me.role] : "";
  const name = me?.displayName || role;

  return (
    <div className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-line pt-3.5">
      <span
        aria-hidden="true"
        className="grid size-8 place-items-center rounded-full bg-brand-soft font-display font-semibold text-brand"
      >
        {name.charAt(0).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <b className="truncate text-sm text-ink">{name}</b>
        {me?.displayName && <span className="text-xs text-muted">{role}</span>}
      </span>
      <button
        type="button"
        className="grid place-items-center rounded-lg border border-transparent p-1.5 text-muted hover:border-line hover:bg-page hover:text-ink"
        aria-label={strings.signOut}
        title={strings.signOut}
        onClick={onLogout}
      >
        {icons.signOut}
      </button>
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
        {/* Mobile header only: on desktop the logo and name sit at the bottom of the sidebar. */}
        <div className="flex items-center justify-between gap-2 md:hidden">
          <p className="flex items-center gap-2 font-display text-lg font-semibold">
            <img src="/icon-192.png" alt="" width={28} height={28} />
            <Wordmark />
            <span className="font-sans text-xs font-normal text-muted tabular-nums">
              v{status.version}
            </span>
          </p>
          <button
            type="button"
            className="rounded-lg border border-line p-1.5"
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
            <a
              href={PROJECT_URL}
              target="_blank"
              rel="noreferrer noopener"
              title={strings.landing.sourceCode}
              className="rounded-lg"
            >
              <img
                src="/icon-192.png"
                alt={strings.landing.sourceCode}
                width={88}
                height={88}
                className="opacity-45 transition-opacity hover:opacity-75 motion-reduce:transition-none"
              />
            </a>
            <span className="flex flex-col items-center leading-tight">
              <span className="font-display font-semibold opacity-80">
                <Wordmark />
              </span>
              <span className="text-xs text-muted tabular-nums">v{status.version}</span>
            </span>
            <span className="flex gap-3 text-xs text-muted">
              <a
                className="hover:text-ink hover:underline"
                href={strings.help.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                {strings.help.label}
              </a>
              <a className="hover:text-ink hover:underline" href="/privacy">
                {strings.landing.privacy}
              </a>
              <a className="hover:text-ink hover:underline" href="/terms">
                {strings.landing.terms}
              </a>
            </span>
          </div>
          <AccountRow onLogout={onLogout} />
        </div>
      </aside>
      <main className="min-w-0 px-4 pt-7 pb-12 md:px-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-5">
          {/* Pages put their main actions in #page-actions, on the title's line. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">
              {page.key === "profiles" ? strings.profilesTitle : strings.nav[page.key]}
            </h1>
            <div id="page-actions" className="flex flex-wrap items-center gap-2 empty:hidden" />
          </div>
          {page.key !== "settings" && <TimeZoneNotice onOpenSettings={() => go("/settings")} />}
          {page.key === "overview" && <Overview onNavigate={go} />}
          {page.key === "accounts" && <Accounts />}
          {page.key === "profiles" && <Profiles />}
          {page.key === "activity" && <Activity />}
          {page.key === "settings" && <Settings />}
          {page.key === "conflicts" && <Conflicts />}
          {page.key === "report" && <ReportPage />}
        </div>
      </main>
    </div>
  );
}
