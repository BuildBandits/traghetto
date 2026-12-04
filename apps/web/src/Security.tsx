import {
  describeUserAgent,
  type RecoveryCodes,
  type SessionSummary,
  type SignInMethods,
  type TotpEnrollment,
} from "@calendarbridge/shared";
import qrcode from "qrcode-generator";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { icons } from "./icons";
import { addPasskey, confirmWithPasskey, passkeysSupported } from "./passkey";
import { language, section, strings } from "./strings";
import { Button, Card, ErrorText, inputClass, Pill } from "./ui";
import { formatWhen, useSettings } from "./userSettings";

const t = section("security");

/**
 * Sign-in methods of the current user (ADR 0011). With `enrolling`, the first-sign-in setup:
 * only the two second factors, and `onEnrolled` once one is set up and its codes are saved.
 */
export function Security({
  enrolling = false,
  onEnrolled,
}: {
  enrolling?: boolean;
  onEnrolled?: () => void;
}) {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passkeyName, setPasskeyName] = useState("");
  const [addingPasskey, setAddingPasskey] = useState(false);

  const load = useCallback(() => {
    api<SignInMethods>("/auth/methods")
      .then(setMethods)
      .catch(() => setError(t.loadFailed));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.category === "reauthentication_required"
          ? t.signInAgain
          : err instanceof ApiRequestError
            ? err.message
            : t.failed,
      );
    } finally {
      setBusy(false);
    }
  };

  if (!methods) return error ? <ErrorText>{error}</ErrorText> : <p>{strings.loading}</p>;
  const locked = !methods.recentSignIn;

  const twoStep = methods.totp || methods.passkeys.length > 0;
  const Heading = enrolling ? "h1" : "h2";

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* The enrollment screen is a page of its own: its title is the h1. */}
        <Heading className="text-lg font-semibold">{enrolling ? t.enrollTitle : t.title}</Heading>
        {!enrolling && twoStep && <Pill tone="ok">{t.twoStepOn}</Pill>}
      </div>
      {enrolling && <p className="mt-1 text-sm text-muted">{t.enrollIntro}</p>}
      {locked && (
        <ConfirmIdentity
          methods={methods}
          busy={busy}
          onPasskey={() =>
            run(async () => {
              await confirmWithPasskey();
              load();
            })
          }
          onCode={(code) =>
            run(async () => {
              await api("/auth/reauth/code", { method: "POST", json: { code } });
              load();
            })
          }
        />
      )}

      <div className="mt-4 flex flex-col gap-4">
        <section
          className="grid grid-cols-1 items-center gap-x-4 gap-y-2 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_auto]"
          aria-label={t.passkeys}
        >
          <div className="min-w-0">
            <b>{t.passkeys}</b>
            <p className="text-sm text-muted">
              {methods.passkeys.length ? t.passkeysCount(methods.passkeys.length) : t.passkeysHelp}
            </p>
          </div>
          {passkeysSupported() && !addingPasskey && (
            <Button
              variant={methods.passkeys.length ? "secondary" : "primary"}
              disabled={busy || locked}
              onClick={() => setAddingPasskey(true)}
            >
              {t.addPasskey}
            </Button>
          )}
          {methods.passkeys.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line sm:col-span-2">
              {methods.passkeys.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span className="min-w-0">
                    <b className="font-medium">{p.name}</b>
                    <span className="block text-xs text-muted tabular-nums">
                      {t.passkeyDates(p.createdAt.slice(0, 10), p.lastUsedAt?.slice(0, 10) ?? null)}
                    </span>
                  </span>
                  <Button
                    variant="danger"
                    // The last passkey stays unless password sign-in is on with the app as second step.
                    disabled={
                      busy ||
                      locked ||
                      (methods.passkeys.length === 1 &&
                        (!methods.totp || methods.password === false))
                    }
                    onClick={() =>
                      run(async () => {
                        await api(`/auth/passkeys/${encodeURIComponent(p.id)}`, {
                          method: "DELETE",
                        });
                        load();
                      })
                    }
                  >
                    {t.remove}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {!passkeysSupported() ? (
            <p className="text-sm text-muted sm:col-span-2">{t.noPasskeySupport}</p>
          ) : (
            addingPasskey && (
              <form
                className="flex flex-wrap items-end gap-2 sm:col-span-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const res = await addPasskey(passkeyName.trim() || t.passkeyDefault);
                    setPasskeyName("");
                    setAddingPasskey(false);
                    if (res.recoveryCodes) setCodes(res.recoveryCodes);
                    else if (enrolling) onEnrolled?.();
                    load();
                  });
                }}
              >
                <label className="block min-w-48 flex-1 text-sm">
                  {t.passkeyName}
                  <input
                    value={passkeyName}
                    maxLength={64}
                    autoFocus
                    placeholder={t.passkeyNamePlaceholder}
                    onChange={(e) => setPasskeyName(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <Button type="submit" disabled={busy || locked}>
                  {t.createPasskey}
                </Button>
                <Button variant="secondary" onClick={() => setAddingPasskey(false)}>
                  {strings.setup.cancel}
                </Button>
              </form>
            )
          )}
        </section>

        <section
          className="grid grid-cols-1 items-center gap-x-4 gap-y-2 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_auto]"
          aria-label={t.totp}
        >
          <div className="min-w-0">
            <b>{t.totp}</b>
            <p className="text-sm text-muted">
              {!methods.totp ? t.totpHelp : enrollment ? t.replacing : t.totpOn}
            </p>
            {replaced && (
              <p role="status" className="text-sm text-ok">
                {t.replaced}
              </p>
            )}
          </div>
          {methods.totp
            ? !enrollment && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={busy || locked}
                    onClick={() =>
                      run(async () => {
                        setReplaced(false);
                        setEnrollment(await api<TotpEnrollment>("/auth/totp", { method: "POST" }));
                      })
                    }
                  >
                    {t.replace}
                  </Button>
                  <Button
                    variant="danger"
                    // Password sign-in always needs a second step: keep the app until a passkey exists.
                    disabled={busy || locked || methods.passkeys.length === 0}
                    onClick={() =>
                      run(async () => {
                        await api("/auth/totp", { method: "DELETE" });
                        setCodes(null);
                        load();
                      })
                    }
                  >
                    {t.remove}
                  </Button>
                </div>
              )
            : !enrollment && (
                <Button
                  variant={enrolling ? "secondary" : "primary"}
                  disabled={busy || locked}
                  onClick={() =>
                    run(async () =>
                      setEnrollment(await api<TotpEnrollment>("/auth/totp", { method: "POST" })),
                    )
                  }
                >
                  {t.setUp}
                </Button>
              )}
          {enrollment && (
            <div className="sm:col-span-2">
              <ConfirmTotp
                enrollment={enrollment}
                busy={busy}
                confirmLabel={methods.totp ? t.replace : undefined}
                onConfirm={(code) =>
                  run(async () => {
                    const res = await api<RecoveryCodes>("/auth/totp/confirm", {
                      method: "POST",
                      json: { code },
                    });
                    setEnrollment(null);
                    // A replacement keeps the current recovery codes and returns none.
                    if (res.recoveryCodes.length) setCodes(res.recoveryCodes);
                    else setReplaced(true);
                    load();
                  })
                }
                onCancel={() => setEnrollment(null)}
              />
            </div>
          )}
        </section>

        {!enrolling && twoStep && (
          <section
            className="grid grid-cols-1 items-center gap-x-4 gap-y-2 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_auto]"
            aria-label={t.recoveryCodes}
          >
            <div className="min-w-0">
              <b>{t.recoveryCodes}</b>
              <p className="text-sm text-muted tabular-nums">
                {t.recoveryLeft(methods.recoveryCodesLeft)}
              </p>
            </div>
            <Button
              variant="secondary"
              disabled={busy || locked}
              onClick={() =>
                run(async () => {
                  const res = await api<RecoveryCodes>("/auth/recovery-codes", { method: "POST" });
                  setCodes(res.recoveryCodes);
                  load();
                })
              }
            >
              {t.newCodes}
            </Button>
          </section>
        )}
        {codes && (
          <ShowCodes
            codes={codes}
            onDone={() => {
              setCodes(null);
              if (enrolling) onEnrolled?.();
            }}
          />
        )}

        {!enrolling && methods.password !== null && (
          <label className="grid grid-cols-[16px_minmax(0,1fr)] items-start gap-2.5 border-t border-line pt-4 text-sm">
            <input
              type="checkbox"
              checked={!methods.password}
              // Turning it off needs a passkey; turning it back on is always allowed.
              disabled={busy || locked || (methods.password && methods.passkeys.length === 0)}
              onChange={(e) =>
                run(async () => {
                  await api("/auth/password-sign-in", {
                    method: "PUT",
                    json: { enabled: !e.target.checked },
                  });
                  load();
                })
              }
              className="mt-0.5 size-4 accent-brand"
            />
            <span>
              <b>{t.passwordOff}</b>
              <span className="block text-muted">
                {methods.passkeys.length ? t.passwordOffHelp : t.passwordNeedsPasskey}
              </span>
            </span>
          </label>
        )}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

/** Settings → Sessions: where you are signed in, with sign-out per session. */
export function Sessions() {
  const settings = useSettings();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<SessionSummary[]>("/auth/sessions")
      .then(setSessions)
      .catch(() => setError(t.failed));
  }, []);
  useEffect(load, [load]);

  const act = async (path: string, method: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method });
      load();
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  };

  const tz = settings?.timeZone ?? null;
  const others = sessions?.filter((x) => !x.current).length ?? 0;
  return (
    <Card>
      <h2 className="text-lg font-semibold">{t.otherSessions}</h2>
      <p className="mt-1 text-sm text-muted">{t.sessionsHelp}</p>
      {!sessions ? (
        !error && <p className="mt-3 text-sm">{strings.loading}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {sessions.map((x) => (
            <li
              key={x.id}
              className="grid grid-cols-1 items-center gap-2 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-medium">{deviceLabel(x.userAgent)}</b>
                  {x.current && <Pill tone="ok">{t.thisBrowser}</Pill>}
                </div>
                <p className="text-xs text-muted tabular-nums">
                  {[x.ip, place(x.city, x.country), t.lastActive(formatWhen(x.lastSeenAt, tz))]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-xs text-muted tabular-nums">
                  {t.signedInAt(formatWhen(x.createdAt, tz))}
                </p>
              </div>
              {!x.current && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => act(`/auth/sessions/${x.id}`, "DELETE")}
                >
                  {t.signOutSession}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {others > 1 && (
        <Button
          variant="secondary"
          className="mt-3"
          disabled={busy}
          onClick={() => act("/auth/sign-out-others", "POST")}
        >
          {t.signOutOthers}
        </Button>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

/** "Edge on Windows", or the raw-free fallback when the browser is not recognized. */
function deviceLabel(userAgent: string | null): string {
  const { browser, os } = describeUserAgent(userAgent);
  if (browser && os) return t.browserOn(browser, os);
  return browser || os || t.unknownDevice;
}

/** "Milan, Italy" in the interface language; the country comes as an ISO code from Cloudflare. */
function place(city: string | null, country: string | null): string {
  let name = country ?? "";
  if (country && /^[A-Z]{2}$/.test(country)) {
    try {
      name = new Intl.DisplayNames([language], { type: "region" }).of(country) ?? country;
    } catch {
      // Older browsers: keep the code.
    }
  }
  return [city, name].filter(Boolean).join(", ");
}

/**
 * Confirm identity in place for an action that needs a recent sign-in (403
 * reauthentication_required), then `onConfirmed` retries it.
 */
export function StepUp({ onConfirmed }: { onConfirmed: () => void }) {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SignInMethods>("/auth/methods")
      .then(setMethods)
      .catch(() => setError(t.loadFailed));
  }, []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onConfirmed();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t.failed);
    } finally {
      setBusy(false);
    }
  };
  if (!methods) return error ? <ErrorText>{error}</ErrorText> : null;
  return (
    <>
      <ConfirmIdentity
        message={t.confirmAction}
        methods={methods}
        busy={busy}
        onPasskey={() => run(confirmWithPasskey)}
        onCode={(code) => run(() => api("/auth/reauth/code", { method: "POST", json: { code } }))}
      />
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}

/** Shown when the session is too old to change sign-in methods: confirm in place. */
function ConfirmIdentity({
  methods,
  busy,
  onPasskey,
  onCode,
  message = t.confirmFirst,
}: {
  message?: string;
  methods: SignInMethods;
  busy: boolean;
  onPasskey: () => void;
  onCode: (code: string) => void;
}) {
  const canPasskey = methods.passkeys.length > 0 && passkeysSupported();
  const [withCode, setWithCode] = useState(!canPasskey);
  const [code, setCode] = useState("");
  // Discreet: neutral box, text on the left, actions on the right (stacked on phones).
  return (
    <div
      role="status"
      className="mt-3 flex flex-col gap-3 rounded-xl border border-line bg-page px-3.5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="text-warn">{icons.alert}</span>
        <p className="min-w-0">
          {message}
          <span className="block text-xs text-muted">{t.confirmWindow}</span>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
        {withCode ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onCode(code);
            }}
          >
            <input
              aria-label={t.confirmCodeLabel}
              placeholder={t.confirmCodePlaceholder}
              autoComplete="one-time-code"
              autoFocus={canPasskey}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-36 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm tabular-nums"
            />
            <Button type="submit" variant="secondary" disabled={busy}>
              {t.confirmButton}
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="text-sm text-muted underline hover:text-ink"
            disabled={busy}
            onClick={() => setWithCode(true)}
          >
            {t.confirmCode}
          </button>
        )}
        {canPasskey && (
          <Button variant="secondary" disabled={busy} onClick={onPasskey}>
            {t.confirmPasskey}
          </Button>
        )}
      </div>
    </div>
  );
}

function ConfirmTotp({
  enrollment,
  busy,
  confirmLabel = t.confirm,
  onConfirm,
  onCancel,
}: {
  enrollment: TotpEnrollment;
  confirmLabel?: string | undefined;
  busy: boolean;
  onConfirm: (code: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onConfirm(code);
  };
  return (
    <form
      onSubmit={submit}
      className="mt-4 grid gap-4 rounded-xl border border-brand p-4 sm:grid-cols-[auto_1fr]"
    >
      <Qr text={enrollment.uri} />
      <div className="min-w-0 space-y-3 text-sm">
        <p>{t.scan}</p>
        <p className="text-muted">
          {t.manual}{" "}
          <code className="break-all rounded bg-page px-1.5 py-0.5">{enrollment.secret}</code>
        </p>
        <label className="block">
          {t.code}
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            className={`${inputClass} max-w-40 tabular-nums`}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || code.length !== 6}>
            {confirmLabel}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            {strings.setup.cancel}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** QR code drawn as SVG rectangles; dark on white in both themes so phones can scan it. */
function Qr({ text }: { text: string }) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const cells: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) cells.push(`M${c + 4} ${r + 4}h1v1h-1z`);
  }
  return (
    <svg
      viewBox={`0 0 ${n + 8} ${n + 8}`}
      width={176}
      height={176}
      role="img"
      aria-label={t.qrLabel}
      className="rounded-lg"
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="#fff" />
      <path d={cells.join("")} fill="#000" />
    </svg>
  );
}

export function ShowCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="mt-4 rounded-xl border border-warn bg-warn-soft p-4 text-sm">
      <p className="font-medium">{t.codesTitle}</p>
      <p className="text-muted">{t.codesHelp}</p>
      <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono sm:grid-cols-5">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() =>
            void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true))
          }
        >
          {copied ? strings.setup.copied : strings.setup.copy}
        </Button>
        <Button onClick={onDone}>{t.saved}</Button>
      </div>
    </div>
  );
}
