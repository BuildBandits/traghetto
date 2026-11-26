import type { RecoveryCodes, SignInMethods, TotpEnrollment } from "@calendarbridge/shared";
import qrcode from "qrcode-generator";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { addPasskey, passkeysSupported } from "./passkey";
import { section, strings } from "./strings";
import { Button, Card, ErrorText, inputClass, Pill } from "./ui";

const t = section("security");

/** Sign-in methods of the current user (ADR 0011). */
export function Security() {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passkeyName, setPasskeyName] = useState("");

  const load = useCallback(() => {
    api<SignInMethods>("/auth/methods")
      .then(setMethods)
      .catch(() => setError(t.loadFailed));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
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

  return (
    <Card>
      <h2 className="text-lg font-semibold">{t.title}</h2>
      <p className="mt-1 text-sm text-muted">{t.intro}</p>
      {locked && (
        <p role="status" className="mt-3 rounded-xl border border-line bg-page p-3 text-sm">
          {t.signInAgain}
        </p>
      )}

      <section className="mt-4 border-t border-line pt-4" aria-label={t.passkeys}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium">{t.passkeys}</p>
            <p className="text-sm text-muted">{t.passkeysHelp}</p>
          </div>
        </div>
        {methods.passkeys.length > 0 && (
          <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
            {methods.passkeys.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="min-w-0">
                  <b>{p.name}</b>
                  <span className="block text-xs text-muted tabular-nums">
                    {t.passkeyDates(p.createdAt.slice(0, 10), p.lastUsedAt?.slice(0, 10) ?? null)}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  disabled={busy || locked}
                  onClick={() =>
                    run(async () => {
                      await api(`/auth/passkeys/${encodeURIComponent(p.id)}`, { method: "DELETE" });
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
        {passkeysSupported() ? (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const res = await addPasskey(passkeyName.trim() || t.passkeyDefault);
                setPasskeyName("");
                if (res.recoveryCodes) setCodes(res.recoveryCodes);
                load();
              });
            }}
          >
            <label className="block min-w-48 flex-1 text-sm">
              {t.passkeyName}
              <input
                value={passkeyName}
                maxLength={64}
                placeholder={t.passkeyNamePlaceholder}
                onChange={(e) => setPasskeyName(e.target.value)}
                className={inputClass}
              />
            </label>
            <Button type="submit" disabled={busy || locked}>
              {t.addPasskey}
            </Button>
          </form>
        ) : (
          <p className="mt-3 text-sm text-muted">{t.noPasskeySupport}</p>
        )}
      </section>

      {methods.password !== null && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0">
            <p className="font-medium">{t.password}</p>
            <p className="text-sm text-muted">
              {methods.password ? t.passwordOnHelp : t.passwordOffHelp}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={methods.password ? "idle" : "ok"}>{methods.password ? t.on : t.off}</Pill>
            <Button
              variant="secondary"
              disabled={busy || locked || (methods.password && methods.passkeys.length === 0)}
              onClick={() =>
                run(async () => {
                  await api("/auth/password-sign-in", {
                    method: "PUT",
                    json: { enabled: !methods.password },
                  });
                  load();
                })
              }
            >
              {methods.password ? t.turnOff : t.turnOn}
            </Button>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="min-w-0">
          <p className="font-medium">{t.totp}</p>
          <p className="text-sm text-muted">{t.totpHelp}</p>
        </div>
        {methods.totp ? (
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="ok">{t.on}</Pill>
            <Button
              variant="danger"
              disabled={busy || locked}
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
        ) : (
          !enrollment && (
            <Button
              disabled={busy || locked}
              onClick={() =>
                run(async () =>
                  setEnrollment(await api<TotpEnrollment>("/auth/totp", { method: "POST" })),
                )
              }
            >
              {t.setUp}
            </Button>
          )
        )}
      </div>

      {enrollment && (
        <ConfirmTotp
          enrollment={enrollment}
          busy={busy}
          onConfirm={(code) =>
            run(async () => {
              const res = await api<RecoveryCodes>("/auth/totp/confirm", {
                method: "POST",
                json: { code },
              });
              setEnrollment(null);
              setCodes(res.recoveryCodes);
              load();
            })
          }
          onCancel={() => setEnrollment(null)}
        />
      )}

      {(methods.totp || methods.passkeys.length > 0) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0">
            <p className="font-medium">{t.recoveryCodes}</p>
            <p className="text-sm text-muted">{t.recoveryLeft(methods.recoveryCodesLeft)}</p>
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
        </div>
      )}
      {codes && <ShowCodes codes={codes} onDone={() => setCodes(null)} />}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="min-w-0">
          <p className="font-medium">{t.otherSessions}</p>
          <p className="text-sm text-muted">{t.otherSessionsHelp}</p>
        </div>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api("/auth/sign-out-others", { method: "POST" });
              setNotice(t.signedOutOthers);
            })
          }
        >
          {t.signOutOthers}
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      {notice && (
        <p role="status" className="mt-2 text-sm text-ok">
          {notice}
        </p>
      )}
    </Card>
  );
}

function ConfirmTotp({
  enrollment,
  busy,
  onConfirm,
  onCancel,
}: {
  enrollment: TotpEnrollment;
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
            {t.confirm}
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

function ShowCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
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
