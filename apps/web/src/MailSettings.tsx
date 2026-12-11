import type { ConnectionSummary, MailChannelStatus } from "@traghetto/shared";
import { type FormEvent, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { StepUp } from "./Security";
import { section } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

const t = section("mailPage");

/** The server's message where it tells the user what to do; the generic one otherwise. */
export function errorText(err: unknown): string {
  return err instanceof ApiRequestError && [400, 409, 429, 502].includes(err.status)
    ? err.message
    : section("settingsPage").saveFailed;
}

/** Settings → E-mail sending (owner only): Cloudflare Email Service or an SMTP server. */
export function MailChannelCard({ onChange }: { onChange: () => void }) {
  const [status, setStatus] = useState<MailChannelStatus | null>(null);
  const [kind, setKind] = useState<"cloudflare" | "smtp">("smtp");
  const [from, setFrom] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState(465);
  const [tls, setTls] = useState<"implicit" | "starttls">("implicit");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [testTo, setTestTo] = useState("");
  const [suggested, setSuggested] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An action refused for an old sign-in waits here until identity is confirmed.
  const [retry, setRetry] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    api<MailChannelStatus>("/mail-channel")
      .then((s) => {
        setStatus(s);
        setKind(s.kind ?? (s.cloudflareAvailable ? "cloudflare" : "smtp"));
        setFrom(s.from ?? "");
        if (s.smtp) {
          setHost(s.smtp.host);
          setPort(s.smtp.port);
          setTls(s.smtp.tls);
          setUser(s.smtp.user);
        }
      })
      .catch(() => setError(section("people").loadFailed));
    api<ConnectionSummary[]>("/connections")
      .then((list) => setSuggested([...new Set(list.flatMap((c) => (c.email ? [c.email] : [])))]))
      .catch(() => undefined);
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiRequestError && err.category === "reauthentication_required") {
        setRetry(() => fn);
      } else {
        setError(errorText(err));
        // A failed test marks the channel as not ready.
        setStatus(await api<MailChannelStatus>("/mail-channel").catch(() => status));
      }
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const json =
        kind === "cloudflare"
          ? { kind, from }
          : { kind, from, smtp: { host, port, tls, user, password } };
      setStatus(await api<MailChannelStatus>("/mail-channel", { method: "PUT", json }));
      setPassword("");
      setNotice(section("settingsPage").saved);
      onChange();
    });
  };

  const sendTest = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/mail-channel/test", { method: "POST", json: { to: testTo } });
      setStatus(await api<MailChannelStatus>("/mail-channel"));
      setNotice(t.testSent);
      onChange();
    });
  };

  if (!status) return error ? <ErrorText>{error}</ErrorText> : null;
  const field = "block text-sm font-medium";

  return (
    <Card>
      <h2 className="text-lg font-semibold">{t.channelTitle}</h2>
      <p className="mt-1 text-sm text-muted">{t.channelHelp}</p>
      <form onSubmit={save} className="mt-3 grid gap-4 md:grid-cols-2">
        <fieldset className="md:col-span-2">
          <legend className="text-sm font-medium">{t.method}</legend>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mail-kind"
                checked={kind === "cloudflare"}
                disabled={!status.cloudflareAvailable}
                aria-describedby={status.cloudflareAvailable ? undefined : "mail-cf-missing"}
                onChange={() => setKind("cloudflare")}
              />
              {t.cloudflare}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mail-kind"
                checked={kind === "smtp"}
                onChange={() => setKind("smtp")}
              />
              {t.smtp}
            </label>
          </div>
          {!status.cloudflareAvailable && (
            <p id="mail-cf-missing" className="mt-1 text-xs text-muted">
              {t.cloudflareMissing}{" "}
              <a
                href={t.guideUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="text-brand underline"
              >
                {t.guideLink}
              </a>
            </p>
          )}
        </fieldset>
        <label className={field}>
          {t.from}
          <input
            required
            value={from}
            placeholder="Traghetto <traghetto@contoso.com>"
            onChange={(e) => setFrom(e.target.value)}
            className={inputClass}
          />
        </label>
        {kind === "smtp" && (
          <>
            <label className={field}>
              {t.host}
              <input
                required
                value={host}
                placeholder="smtp.example.com"
                onChange={(e) => setHost(e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={field}>
              {t.tls}
              <select
                value={tls}
                onChange={(e) => {
                  const next = e.target.value as "implicit" | "starttls";
                  setTls(next);
                  setPort(next === "implicit" ? 465 : 587);
                }}
                className={inputClass}
              >
                <option value="implicit">{t.tlsImplicit}</option>
                <option value="starttls">{t.tlsStarttls}</option>
              </select>
            </label>
            <label className={field}>
              {t.port}
              <input
                required
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                className={inputClass}
              />
            </label>
            <label className={field}>
              {t.user}
              <input
                required
                value={user}
                autoComplete="off"
                onChange={(e) => setUser(e.target.value)}
                className={inputClass}
              />
            </label>
            <label className={field}>
              {t.password}
              <input
                type="password"
                value={password}
                required={!status.smtp?.passwordSet}
                autoComplete="new-password"
                placeholder={status.smtp?.passwordSet ? t.passwordUnchanged : undefined}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
            </label>
          </>
        )}
        <div className="md:col-span-2">
          <Button type="submit" disabled={busy}>
            {t.save}
          </Button>
        </div>
      </form>

      {status.kind && (
        <form onSubmit={sendTest} className="mt-4 border-t border-line pt-4">
          <p className={`text-sm ${status.ready ? "text-ok" : "text-muted"}`}>
            {status.ready ? t.ready : t.notReady}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="block min-w-48 flex-1 text-sm font-medium">
              {t.testTo}
              <input
                required
                type="email"
                list="mail-test-addresses"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                className={inputClass}
              />
              <datalist id="mail-test-addresses">
                {suggested.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>
              {t.sendTest}
            </Button>
          </div>
        </form>
      )}
      {notice && (
        <p role="status" className="mt-2 text-sm text-ok">
          {notice}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {retry && (
        <StepUp
          onConfirmed={() => {
            setRetry(null);
            void run(retry);
          }}
        />
      )}
    </Card>
  );
}
