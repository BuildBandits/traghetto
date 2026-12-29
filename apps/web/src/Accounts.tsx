import { useMe } from "./me";
import type {
  CalendarSummary,
  ConnectionSummary,
  OAuthClientStatus,
  OAuthSetupStatus,
  SyncProfileSummary,
  ProviderId,
} from "@traghetto/shared";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { IcsCard, ReplaceLink } from "./IcsCard";
import { StepUp } from "./Security";
import { guides } from "./setupGuide";
import { strings } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

const PROVIDERS: ProviderId[] = ["microsoft", "google"];

export function Accounts() {
  const [setup, setSetup] = useState<OAuthSetupStatus | null>(null);
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      api<OAuthSetupStatus>("/setup/oauth-clients"),
      api<ConnectionSummary[]>("/connections"),
    ])
      .then(([s, c]) => {
        setSetup(s);
        setConnections(c);
      })
      .catch(() => setError(strings.accounts.loadFailed));
  }, []);
  useEffect(load, [load]);

  const params = new URLSearchParams(location.search);
  // Query values can come from any link: show only what the OAuth callback itself can produce.
  const errors = strings.accounts.oauthErrors;
  const oauthError = params.get("oauth_error");
  const errorText = oauthError
    ? Object.hasOwn(errors, oauthError)
      ? errors[oauthError as keyof typeof errors]
      : errors.default
    : null;
  const rawDetail = params.get("detail");
  const detail = rawDetail && /^[a-z_]{1,64}( AADSTS\d{4,8})?$/.test(rawDetail) ? rawDetail : null;
  const connectedParam = params.get("connected");
  const connected = PROVIDERS.find((p) => p === connectedParam);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!setup) return <p>{strings.loading}</p>;

  return (
    <div className="space-y-6">
      {connected && (
        <p role="status" className="text-sm text-ok">
          {strings.accounts.connected(guides()[connected].title)}
        </p>
      )}
      {errorText && (
        <ErrorText>
          {errorText}
          {detail && <span className="ml-1 font-mono text-xs">({detail})</span>}
        </ErrorText>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {PROVIDERS.map((p) => (
          <ProviderCard key={p} provider={p} status={setup[p]} onChange={load} />
        ))}
        <IcsCard onChange={load} />
      </div>
      <ConnectionList connections={connections} onChange={load} />
    </div>
  );
}

function ProviderCard({
  provider,
  status,
  onChange,
}: {
  provider: ProviderId;
  status: OAuthClientStatus;
  onChange: () => void;
}) {
  const guide = guides()[provider];
  const me = useMe();
  const isOwner = me?.role === "owner";
  const [editing, setEditing] = useState(!status.configured);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setError(null);
    try {
      const { authorizationUrl } = await api<{ authorizationUrl: string }>(
        `/connections/${provider}/authorize`,
        // Always with write access; the account's row can switch it to read-only afterwards.
        { method: "POST", json: { access: "readwrite" } },
      );
      location.assign(authorizationUrl);
    } catch {
      setError(strings.accounts.connectFailed);
    }
  };

  return (
    <Card>
      <h2 className="mb-2 text-lg font-semibold">{guide.title}</h2>
      {status.configured && !editing ? (
        <>
          <p className="text-sm text-muted">{strings.accounts.connectHint}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={connect}>{strings.accounts.connect(guide.title)}</Button>
            {status.source === "wizard" && isOwner && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {strings.setup.change}
              </Button>
            )}
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <p className="mt-3 text-xs wrap-anywhere text-muted">
            {strings.setup.configuredWith(status.clientId ?? "", status.source, status.tenantId)}
          </p>
        </>
      ) : !isOwner ? (
        <p className="text-sm text-muted">{me ? strings.accounts.askOwner(guide.title) : ""}</p>
      ) : (
        <SetupWizard
          provider={provider}
          status={status}
          onCancel={status.configured ? () => setEditing(false) : undefined}
          onSaved={() => {
            setEditing(false);
            onChange();
          }}
        />
      )}
    </Card>
  );
}

function SetupWizard({
  provider,
  status,
  onSaved,
  onCancel,
}: {
  provider: ProviderId;
  status: OAuthClientStatus;
  onSaved: () => void;
  onCancel: (() => void) | undefined;
}) {
  const guide = guides()[provider];
  const [clientId, setClientId] = useState(status.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [tenantId, setTenantId] = useState(status.tenantId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    try {
      await api(`/setup/oauth-clients/${provider}`, {
        method: "PUT",
        json: {
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim(),
          ...(guide.tenantLabel && { tenantId: tenantId.trim() }),
        },
      });
      onSaved();
    } catch (err) {
      if (err instanceof ApiRequestError && err.category === "reauthentication_required") {
        setConfirming(true);
        return;
      }
      setError(
        err instanceof ApiRequestError && err.status === 400
          ? strings.setup.invalidFormat
          : strings.setup.saveFailed,
      );
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(status.redirectUri);
    setCopied(true);
  };

  return (
    <div>
      <p className="mb-3 text-sm">{guide.intro}</p>
      <ol className="mb-4 list-decimal space-y-2 pl-5 text-sm">
        {guide.steps.map((step) => (
          <li key={step.text}>
            {step.text}{" "}
            {step.link && (
              <a
                href={step.link.href}
                target="_blank"
                rel="noreferrer noopener"
                className="text-brand underline"
              >
                {step.link.label}
              </a>
            )}
            {step.showPublicUrls && <PublicUrls redirectUri={status.redirectUri} />}
            {step.showRedirectUri && (
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <code
                  data-testid={`redirect-uri-${provider}`}
                  className="rounded-md bg-page px-2 py-1 text-xs break-all"
                >
                  {status.redirectUri}
                </code>
                <Button variant="secondary" onClick={copy}>
                  {copied ? strings.setup.copied : strings.setup.copy}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {guide.itRequest && <ItRequest text={guide.itRequest(status.redirectUri)} />}
      <form onSubmit={save} className="space-y-3">
        <label className="block text-sm">
          {guide.clientIdLabel}
          <input
            required
            value={clientId}
            placeholder={guide.clientIdPlaceholder}
            onChange={(e) => setClientId(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm">
          {guide.clientSecretLabel}
          <input
            required={!status.configured}
            type="password"
            autoComplete="off"
            placeholder={status.configured ? strings.setup.keepSecret : ""}
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            className={inputClass}
          />
        </label>
        {guide.tenantLabel && (
          <label className="block text-sm">
            {guide.tenantLabel}
            <input
              value={tenantId}
              placeholder="00000000-0000-0000-0000-000000000000"
              onChange={(e) => setTenantId(e.target.value)}
              className={inputClass}
            />
          </label>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex gap-2">
          <Button type="submit">{strings.setup.save}</Button>
          {onCancel && (
            <Button variant="secondary" onClick={onCancel}>
              {strings.setup.cancel}
            </Button>
          )}
        </div>
      </form>
      {/* Outside the form: the code entry is a form of its own. */}
      {confirming && (
        <StepUp
          onConfirmed={() => {
            setConfirming(false);
            void save();
          }}
        />
      )}
      <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-muted">
        {guide.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

function ItRequest({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };
  return (
    <details className="mb-4 rounded-lg border border-line bg-page p-3 text-sm">
      <summary className="cursor-pointer font-medium">{strings.setup.itRequest}</summary>
      <p className="mt-2 text-muted">{strings.setup.itRequestHint}</p>
      <pre
        data-testid="it-request"
        className="my-3 font-sans text-xs wrap-anywhere whitespace-pre-wrap"
      >
        {text}
      </pre>
      <Button variant="secondary" onClick={copy}>
        {copied ? strings.setup.copied : strings.setup.copy}
      </Button>
      <p className="mt-3">
        <a href="#calendar-link" className="text-brand underline">
          {strings.setup.itRequestIcs}
        </a>
      </p>
    </details>
  );
}

function ConnectionList({
  connections,
  onChange,
}: {
  connections: ConnectionSummary[];
  onChange: () => void;
}) {
  if (connections.length === 0) {
    return <p className="text-sm text-muted">{strings.accounts.none}</p>;
  }
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">{strings.accounts.connectedTitle}</h2>
      <ul className="space-y-3">
        {connections.map((c) => (
          <ConnectionItem key={c.id} connection={c} onChange={onChange} />
        ))}
      </ul>
    </section>
  );
}

function ConnectionItem({
  connection: c,
  onChange,
}: {
  connection: ConnectionSummary;
  onChange: () => void;
}) {
  const [calendars, setCalendars] = useState<CalendarSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const showCalendars = async () => {
    setError(null);
    if (calendars) return setCalendars(null);
    try {
      setCalendars(await api<CalendarSummary[]>(`/connections/${c.id}/calendars`));
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.category === "authentication_required"
          ? strings.accounts.reauth
          : strings.accounts.calendarsFailed,
      );
      if (err instanceof ApiRequestError && err.status === 409) onChange();
    }
  };

  // Profiles that use this account are deleted with it: name them before asking.
  const [doomed, setDoomed] = useState<string[] | null>(null);
  const askDisconnect = async () => {
    setError(null);
    try {
      const profiles = await api<SyncProfileSummary[]>("/sync-profiles");
      setDoomed(
        profiles
          .filter((p) => p.source.connectionId === c.id || p.destination.connectionId === c.id)
          .map((p) => p.name),
      );
    } catch {
      setError(strings.accounts.changeFailed);
    }
  };
  const disconnect = async () => {
    setError(null);
    try {
      await api(`/connections/${c.id}`, { method: "DELETE" });
      onChange();
    } catch {
      setError(strings.accounts.changeFailed);
    }
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isLink = c.provider === "ics";
  const [replacing, setReplacing] = useState(false);
  const setAccess = async (access: ConnectionSummary["access"]) => {
    if (access === c.access || saving) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await api(`/connections/${c.id}/access`, { method: "POST", json: { access } });
      setNotice(access === "read" ? strings.accounts.madeReadOnly : strings.accounts.madeWritable);
      onChange();
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        // Connected read-only in the past: write access needs a new sign-in to the account.
        try {
          const { authorizationUrl } = await api<{ authorizationUrl: string }>(
            `/connections/${c.provider}/authorize`,
            { method: "POST", json: { access: "readwrite" } },
          );
          location.assign(authorizationUrl);
          return;
        } catch {
          setError(strings.accounts.connectFailed);
        }
      } else {
        setError(strings.accounts.changeFailed);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="rounded-xl border border-line bg-surface p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="font-medium">
            {c.provider === "ics" ? strings.profiles.providerName.ics : guides()[c.provider].title}
          </span>{" "}
          <span className="wrap-anywhere">{c.email ?? c.displayName}</span>
          {c.status === "reauth_required" && (
            <span className="ml-2 text-xs text-warn">{strings.accounts.reauthBadge}</span>
          )}
          {/* Saved on click; read-only pauses the profiles that write here. */}
          {!isLink && (
            <div
              role="group"
              aria-label={strings.accounts.accessLabel}
              className="mt-1.5 flex w-fit rounded-full bg-brand-soft p-0.5"
            >
              {(["readwrite", "read"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={c.access === a}
                  disabled={saving}
                  onClick={() => setAccess(a)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${
                    c.access === a ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  {a === "readwrite" ? strings.accounts.readWrite : strings.accounts.readOnly}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {isLink ? (
            <Button
              variant="secondary"
              aria-expanded={replacing}
              onClick={() => {
                setNotice(null);
                setReplacing(!replacing);
              }}
            >
              {strings.ics.replace}
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={showCalendars}
              disabled={c.status !== "active"}
              aria-expanded={!!calendars}
            >
              {calendars ? strings.accounts.hideCalendars : strings.accounts.showCalendars}
            </Button>
          )}
          <Button variant="danger" onClick={askDisconnect} disabled={!!doomed}>
            {strings.accounts.disconnect}
          </Button>
        </div>
      </div>
      {doomed && (
        <div role="alert" className="mt-3 rounded-lg border border-line bg-page p-3">
          <p>
            {doomed.length === 0
              ? strings.accounts.disconnectConfirm
              : strings.accounts.disconnectDeletes(doomed.length)}
          </p>
          {doomed.length > 0 && (
            <ul className="mt-1 list-disc pl-5 font-medium">
              {doomed.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-xs text-muted">{strings.accounts.disconnectKeeps}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="danger" onClick={disconnect}>
              {strings.accounts.disconnectYes}
            </Button>
            <Button variant="secondary" onClick={() => setDoomed(null)}>
              {strings.setup.cancel}
            </Button>
          </div>
        </div>
      )}
      {replacing && (
        <ReplaceLink
          connectionId={c.id}
          onCancel={() => setReplacing(false)}
          onDone={(events) => {
            setReplacing(false);
            setNotice(strings.ics.replaced(events));
            onChange();
          }}
        />
      )}
      {c.access === "read" && !notice && (
        <p className="mt-2 text-xs text-muted">
          {isLink ? strings.ics.rowHint : strings.accounts.readOnlyHint}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2 text-xs text-ok">
          {notice}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {calendars && (
        <ul className="mt-2 list-disc pl-5">
          {calendars.map((cal) => (
            <li key={cal.id}>
              {cal.name}
              {cal.isPrimary && ` (${strings.accounts.primary})`}
              {!cal.canWrite && ` · ${strings.accounts.readOnly}`}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function PublicUrls({ redirectUri }: { redirectUri: string }) {
  const url = new URL(redirectUri);
  const rows = [
    [strings.setup.publicUrls.home, `${url.origin}/`],
    [strings.setup.publicUrls.privacy, `${url.origin}/privacy`],
    [strings.setup.publicUrls.terms, `${url.origin}/terms`],
    // shortcut: last two labels, three under workers.dev (a public suffix); wrong for other
    // multi-part suffixes (co.uk). Use a public suffix list if self-hosters report it.
    [
      strings.setup.publicUrls.domain,
      url.hostname
        .split(".")
        .slice(url.hostname.endsWith(".workers.dev") ? -3 : -2)
        .join("."),
    ],
  ];
  return (
    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted">{label}</dt>
          <dd>
            <code className="break-all">{value}</code>
          </dd>
        </div>
      ))}
    </dl>
  );
}
