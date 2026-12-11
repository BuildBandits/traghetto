import type { LoginResponse } from "@traghetto/shared";
import type { InstanceStatus } from "@traghetto/shared";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { passkeysSupported, signInWithPasskey } from "./passkey";
import { Security } from "./Security";
import { strings } from "./strings";
import { Button, Card, ErrorText, inputClass, Wordmark } from "./ui";

/** Shows setup instructions or the sign-in form until the owner is signed in. */
export function Gate({
  children,
}: {
  children: (logout: () => void, status: InstanceStatus) => ReactNode;
}) {
  const [status, setStatus] = useState<InstanceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<InstanceStatus>("/status")
      .then(setStatus)
      .catch(() => setError(strings.apiUnreachable));
  }, []);
  useEffect(refresh, [refresh]);

  if (error)
    return (
      <Centered>
        <ErrorText>{error}</ErrorText>
      </Centered>
    );
  if (!status)
    return (
      <Centered>
        <p>{strings.loading}</p>
      </Centered>
    );
  if (!status.secrets.encryptionKey || !status.secrets.adminPassword) {
    return <MissingSecrets status={status} />;
  }
  if (status.enrollmentRequired) {
    return (
      <main className="mx-auto mt-16 max-w-2xl px-4">
        <Security enrolling onEnrolled={refresh} />
        <button
          type="button"
          className="mt-4 text-sm text-muted underline"
          onClick={() => void api("/auth/logout", { method: "POST" }).finally(refresh)}
        >
          {strings.signOut}
        </button>
      </main>
    );
  }
  if (!status.signedIn) return <SignIn onSignedIn={refresh} password={status.passwordSignIn} />;
  return children(() => {
    void api("/auth/logout", { method: "POST" }).finally(refresh);
  }, status);
}

function Centered({ children }: { children: ReactNode }) {
  return <main className="mx-auto mt-16 max-w-md px-4">{children}</main>;
}

function MissingSecrets({ status }: { status: InstanceStatus }) {
  const missing = [
    !status.secrets.encryptionKey && "ENCRYPTION_KEY",
    !status.secrets.adminPassword && "ADMIN_PASSWORD",
  ].filter(Boolean) as string[];
  return (
    <Centered>
      <Card>
        <h1 className="mb-2 text-xl font-semibold">{strings.setup.secretsTitle}</h1>
        <p className="mb-3 text-sm">{strings.setup.secretsIntro}</p>
        <ul className="mb-3 list-disc pl-5 text-sm">
          {missing.map((m) => (
            <li key={m}>
              <code>{m}</code>:{" "}
              {strings.setup.secretHelp[m as keyof typeof strings.setup.secretHelp]}
            </li>
          ))}
        </ul>
        <p className="text-sm">{strings.setup.secretsHow}</p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-page p-2 text-xs">
          {missing.map((m) => `npx wrangler secret put ${m}`).join("\n")}
        </pre>
      </Card>
    </Centered>
  );
}

function SignIn({
  onSignedIn,
  password: passwordOn,
}: {
  onSignedIn: () => void;
  password: boolean;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // Set after a correct password when a second factor is still needed.
  const [factors, setFactors] = useState<LoginResponse["secondFactor"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canPasskey = passkeysSupported();

  const fail = (err: unknown, fallback: string) => {
    setError(
      err instanceof ApiRequestError && err.status === 429 ? strings.signIn.locked : fallback,
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (factors) {
        await api("/auth/login/verify", { method: "POST", json: { code } });
        onSignedIn();
        return;
      }
      // 204: signed in; 200 with a body: a second factor is still needed.
      const res = await api<LoginResponse | undefined>("/auth/login", {
        method: "POST",
        json: { password },
      });
      if (res?.secondFactor) setFactors(res.secondFactor);
      else onSignedIn();
    } catch (err) {
      fail(err, factors ? strings.signIn.codeFailed : strings.signIn.failed);
      if (factors && err instanceof ApiRequestError && /expired/i.test(err.serverMessage)) {
        setFactors(null);
        setCode("");
      }
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithPasskey();
      onSignedIn();
    } catch (err) {
      fail(err, strings.signIn.passkeyFailed);
    } finally {
      setBusy(false);
    }
  };

  const showPasskey = canPasskey && (!factors || factors.includes("passkey"));

  return (
    <Landing>
      <Card>
        <h2 className="mb-4 text-lg font-semibold">{strings.signIn.title}</h2>
        {showPasskey && (
          <>
            <Button
              variant={factors ? "next" : "primary"}
              disabled={busy}
              onClick={withPasskey}
              className="w-full"
            >
              {factors ? strings.signIn.passkeyInstead : strings.signIn.passkey}
            </Button>
            {(passwordOn || factors) && (
              <p className="my-4 text-center text-xs text-muted">{strings.signIn.or}</p>
            )}
          </>
        )}
        {(passwordOn || factors) && (
          <form onSubmit={submit}>
            {factors ? (
              <label className="block text-sm">
                {strings.signIn.code}
                <input
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
                <span className="mt-1 block text-xs text-muted">
                  {factors.includes("totp") ? strings.signIn.codeHelp : strings.signIn.recoveryHelp}
                </span>
              </label>
            ) : (
              <label className="block text-sm">
                {strings.signIn.password}
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputClass}
                />
              </label>
            )}
            <Button
              type="submit"
              variant={showPasskey && !factors ? "secondary" : "primary"}
              disabled={busy}
              className="mt-4"
            >
              {strings.signIn.submit}
            </Button>
          </form>
        )}
        {!passwordOn && !canPasskey && <p className="text-sm">{strings.signIn.noPasskeySupport}</p>}
        {error && <ErrorText>{error}</ErrorText>}
      </Card>
    </Landing>
  );
}

/** Signed-out home: what Traghetto is, with the sign-in (or invitation) card beside it. */
export function Landing({ children }: { children: ReactNode }) {
  const l = strings.landing;
  // Mobile order: brand and headline, sign-in, then the rest. Desktop: sign-in in its own column.
  return (
    <main className="mx-auto grid max-w-5xl gap-x-10 gap-y-8 px-4 py-12 md:grid-cols-[1.15fr_1fr] md:py-20">
      <header className="min-w-0 md:self-end">
        <div className="flex items-center gap-3">
          <img src="/icon-192.png" alt="" width={56} height={56} />
          <span className="font-display text-2xl font-semibold">
            <Wordmark />
          </span>
        </div>
        <h1 className="mt-6 text-3xl font-semibold text-balance md:text-4xl">{l.headline}</h1>
      </header>
      <div className="min-w-0 md:col-start-2 md:row-span-2 md:row-start-1 md:self-center">
        {children}
      </div>
      <section className="min-w-0">
        <p className="text-muted">{l.intro}</p>
        <ul className="mt-6 space-y-3">
          {l.points.map(([title, text]) => (
            <li key={title} className="grid grid-cols-[20px_minmax(0,1fr)] gap-3 text-sm">
              <span aria-hidden="true" className="mt-1.5 size-2.5 rounded-full bg-brand" />
              <span>
                <b className="font-medium">{title}</b>
                <span className="block text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <aside
          aria-labelledby="personal-title"
          className="mt-8 rounded-lg border border-line p-4 text-sm"
        >
          <h2 id="personal-title" className="font-medium">
            {l.personalTitle}
          </h2>
          <p className="mt-1 text-muted">{l.personalText}</p>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {l.projectLinks.map(([label, href]) => (
              <a
                key={href}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="text-brand underline"
              >
                {label}
              </a>
            ))}
          </p>
        </aside>
        <p className="mt-8 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <a className="underline hover:text-ink" href="/privacy">
            {l.privacy}
          </a>
          <a className="underline hover:text-ink" href="/terms">
            {l.terms}
          </a>
        </p>
      </section>
    </main>
  );
}
