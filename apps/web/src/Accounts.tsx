import { useMe } from "./me";
import type {
  CalendarSummary,
  ConnectionSummary,
  OAuthClientStatus,
  OAuthSetupStatus,
  SyncProfileSummary,
  ProviderId,
  SourceId,
} from "@traghetto/shared";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "./api";
import { IcsForm, ReplaceLink } from "./CalendarLink";
import { StepUp } from "./Security";
import { guides } from "./setupGuide";
import { strings } from "./strings";
import { Button, Card, CardHead, Chevron, ErrorText, inputClass, Pill } from "./ui";

const PROVIDERS: ProviderId[] = ["microsoft", "google"];

export function Accounts() {
  const [setup, setSetup] = useState<OAuthSetupStatus | null>(null);
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The card whose guide or form is open. */
  const [open, setOpen] = useState<SourceId | null>(null);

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
    <div className="space-y-4">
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
      {(["google", "microsoft", "ics"] as const).map((source) => (
        <SourceCard
          key={source}
          source={source}
          setup={source === "ics" ? null : setup[source]}
          connections={connections.filter((c) => c.provider === source)}
          open={open === source}
          onOpen={(next) => setOpen(next)}
          onChange={load}
        />
      ))}
    </div>
  );
}

/**
 * One place events come from: its state, the accounts (or links) connected there, and the way to
 * add one. The setup guide opens inside the card, one card at a time.
 */
function SourceCard({
  source,
  setup,
  connections,
  open,
  onOpen,
  onChange,
}: {
  source: SourceId;
  /** App registration of a provider; null for calendar links, which need none. */
  setup: OAuthClientStatus | null;
  connections: ConnectionSummary[];
  open: boolean;
  onOpen: (source: SourceId | null) => void;
  onChange: () => void;
}) {
  const t = strings.accounts;
  const title = source === "ics" ? strings.ics.title : guides()[source].title;
  const isOwner = useMe()?.role === "owner";
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  // Opened from another card (the Microsoft guide points to calendar links): bring it into view.
  useEffect(() => {
    if (open) card.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const ready = !setup || setup.configured;
  const expired = connections.some((c) => c.status === "reauth_required");
  const [tone, state] = expired
    ? (["warn", t.state.expired] as const)
    : connections.length > 0
      ? (["ok", t.state.connected] as const)
      : (["idle", ready ? t.state.none : t.state.setup] as const);

  const toggle = () => {
    setNotice(null);
    onOpen(open ? null : source);
  };
  const connect = async () => {
    setError(null);
    try {
      await startSignIn(source);
    } catch {
      setError(t.connectFailed);
    }
  };

  return (
    <div ref={card} className="scroll-mt-20">
      <Card>
        <CardHead title={title} pill={<Pill tone={tone}>{state}</Pill>} />
        {connections.length > 0 ? (
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {connections.map((c) => (
              <ConnectionItem key={c.id} connection={c} onChange={onChange} />
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted">
            {source === "ics"
              ? strings.ics.intro
              : ready
                ? t.connectHint
                : isOwner
                  ? t.setupHint
                  : t.askOwner(title)}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {source === "ics" ? (
            <Button
              variant={connections.length > 0 ? "secondary" : "primary"}
              aria-expanded={open}
              onClick={toggle}
            >
              {connections.length > 0 ? strings.ics.another : strings.ics.start}
              <Chevron open={open} />
            </Button>
          ) : (
            <>
              {ready && (
                <Button
                  variant={connections.length > 0 ? "secondary" : "primary"}
                  onClick={connect}
                >
                  {connections.length > 0 ? t.connectAnother : t.connect(title)}
                </Button>
              )}
              {isOwner && setup?.source !== "environment" && (
                <Button
                  variant={ready ? "secondary" : "primary"}
                  aria-expanded={open}
                  aria-label={ready ? undefined : t.setUpLabel(title)}
                  onClick={toggle}
                >
                  {ready ? strings.setup.change : t.setUp}
                  <Chevron open={open} />
                </Button>
              )}
            </>
          )}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        {notice && (
          <p role="status" className="mt-3 text-sm text-ok">
            {notice}
          </p>
        )}
        {open && (
          <div className="mt-4 border-t border-line pt-4">
            {source === "ics" ? (
              <IcsForm
                onAdded={(events) => {
                  setNotice(strings.ics.found(events));
                  onOpen(null);
                  onChange();
                }}
              />
            ) : (
              setup && (
                <SetupWizard
                  provider={source}
                  status={setup}
                  onCancel={() => onOpen(null)}
                  onUseLink={() => onOpen("ics")}
                  onSaved={() => {
                    onOpen(null);
                    onChange();
                  }}
                />
              )
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Leaves for the provider's sign-in page. Always asks for write access; see setAccess. */
async function startSignIn(provider: SourceId) {
  const { authorizationUrl } = await api<{ authorizationUrl: string }>(
    `/connections/${provider}/authorize`,
    { method: "POST", json: { access: "readwrite" } },
  );
  location.assign(authorizationUrl);
}

function SetupWizard({
  provider,
  status,
  onSaved,
  onCancel,
  onUseLink,
}: {
  provider: ProviderId;
  status: OAuthClientStatus;
  onSaved: () => void;
  onCancel: () => void;
  onUseLink: () => void;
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
      {status.configured && (
        <p className="mb-3 text-xs wrap-anywhere text-muted">
          {strings.setup.configuredWith(status.clientId ?? "", status.source, status.tenantId)}
        </p>
      )}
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
      {guide.itRequest && (
        <ItRequest text={guide.itRequest(status.redirectUri)} onUseLink={onUseLink} />
      )}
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
          <Button variant="secondary" onClick={onCancel}>
            {strings.setup.cancel}
          </Button>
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

function ItRequest({ text, onUseLink }: { text: string; onUseLink: () => void }) {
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
        <button type="button" className="text-left text-brand underline" onClick={onUseLink}>
          {strings.setup.itRequestIcs}
        </button>
      </p>
    </details>
  );
}

/** Same width in every row, whatever the label, so the buttons line up across the cards. */
const rowAction = "min-w-40";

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
          await startSignIn(c.provider);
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
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="font-medium wrap-anywhere">{c.email ?? c.displayName}</span>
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
          {c.status === "reauth_required" && (
            <Button
              variant="warn"
              onClick={() =>
                startSignIn(c.provider).catch(() => setError(strings.accounts.connectFailed))
              }
            >
              {strings.accounts.reconnect}
            </Button>
          )}
          {isLink ? (
            <Button
              variant="secondary"
              className={rowAction}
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
              className={rowAction}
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
