import type { InvitationCreated, PeopleSummary } from "@calendarbridge/shared";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { saveDisplayName, useMe } from "./me";
import { StepUp } from "./Security";
import { section, strings } from "./strings";
import { Button, Card, ErrorText, inputClass, Pill } from "./ui";
import { formatWhen, useSettings } from "./userSettings";

const t = section("people");

/** Settings → Your profile: the display name shown in the sidebar. The role is separate. */
export function Profile() {
  const me = useMe();
  const [name, setName] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!me) return null;
  const value = name ?? me.displayName ?? "";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    setError(null);
    try {
      await saveDisplayName(value.trim());
      setSaved(true);
    } catch {
      setError(t.saveFailed);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t.profileTitle}</h2>
        <Pill tone="idle">{strings.account[me.role]}</Pill>
      </div>
      <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1 text-sm">
          {t.displayName}
          <input
            required
            maxLength={60}
            value={value}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            className={inputClass}
          />
        </label>
        <Button type="submit" variant="secondary" disabled={!value.trim()}>
          {strings.setup.save}
        </Button>
      </form>
      {saved && (
        <p role="status" className="mt-2 text-sm text-ok">
          {section("settingsPage").saved}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

/** Settings → People (owner only): users, pending invitations, new invitation links. */
export function People() {
  const settings = useSettings();
  const [data, setData] = useState<PeopleSummary | null>(null);
  const [created, setCreated] = useState<InvitationCreated | null>(null);
  const [inviting, setInviting] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<PeopleSummary>("/people")
      .then(setData)
      .catch(() => setError(t.loadFailed));
  }, []);
  useEffect(load, [load]);

  // An action refused for an old sign-in waits here until identity is confirmed.
  const [retry, setRetry] = useState<(() => Promise<void>) | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
    } catch (err) {
      if (err instanceof ApiRequestError && err.category === "reauthentication_required") {
        setRetry(() => fn);
      } else {
        setError(t.failed);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <ErrorText>{error}</ErrorText> : null;
  const tz = settings?.timeZone ?? null;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t.title}</h2>
          <p className="text-sm text-muted">{t.intro}</p>
        </div>
        {!inviting && !created && <Button onClick={() => setInviting(true)}>{t.invite}</Button>}
      </div>

      {inviting && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const res = await api<InvitationCreated>("/people/invitations", {
                method: "POST",
                json: inviteName.trim() ? { name: inviteName.trim() } : {},
              });
              setCreated(res);
              setInviting(false);
              setInviteName("");
              setCopied(false);
            });
          }}
        >
          <label className="block min-w-48 flex-1 text-sm">
            {t.inviteName}
            <input
              autoFocus
              maxLength={60}
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              className={inputClass}
            />
          </label>
          <Button type="submit" disabled={busy}>
            {t.createLink}
          </Button>
          <Button variant="secondary" onClick={() => setInviting(false)}>
            {strings.setup.cancel}
          </Button>
        </form>
      )}

      {created && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-brand bg-brand-soft p-3.5 text-sm"
        >
          <p className="font-medium">{t.linkReady}</p>
          <p className="text-muted">{t.linkHelp(formatWhen(created.expiresAt, tz))}</p>
          <code className="mt-2 block rounded-md bg-surface px-2 py-1.5 text-xs break-all">
            {created.link}
          </code>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(created.link).then(() => setCopied(true))
              }
            >
              {copied ? strings.setup.copied : strings.setup.copy}
            </Button>
            <Button variant="secondary" onClick={() => setCreated(null)}>
              {t.done}
            </Button>
          </div>
        </div>
      )}

      <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
        {data.users.map((u) => (
          <li key={u.id} className="px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <b className="font-medium">{u.displayName ?? t.unnamed}</b>
                  <Pill tone={u.role === "owner" ? "ok" : "idle"}>{strings.account[u.role]}</Pill>
                </span>
                <span className="block text-xs text-muted tabular-nums">
                  {t.joined(formatWhen(u.createdAt, tz))}
                </span>
              </span>
              {u.role === "member" && removing !== u.id && (
                <Button variant="danger" disabled={busy} onClick={() => setRemoving(u.id)}>
                  {t.remove}
                </Button>
              )}
            </div>
            {removing === u.id && (
              <div className="mt-2 rounded-lg border border-bad bg-bad-soft p-3">
                <p>{t.removeExplain(u.displayName ?? t.unnamed)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api(`/people/users/${u.id}`, { method: "DELETE" });
                        setRemoving(null);
                      })
                    }
                  >
                    {t.removeConfirm}
                  </Button>
                  <Button variant="secondary" onClick={() => setRemoving(null)}>
                    {strings.setup.cancel}
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
        {data.invitations.map((i) => (
          <li
            key={i.id}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
          >
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <b className="font-medium">{i.name ?? t.unnamedInvite}</b>
                <Pill tone="warn">{t.pending}</Pill>
              </span>
              <span className="block text-xs text-muted tabular-nums">
                {t.expires(formatWhen(i.expiresAt, tz))}
              </span>
            </span>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(`/people/invitations/${i.id}`, { method: "DELETE" });
                })
              }
            >
              {t.revoke}
            </Button>
          </li>
        ))}
      </ul>
      {retry && (
        <StepUp
          onConfirmed={() => {
            setRetry(null);
            void run(retry);
          }}
        />
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}
