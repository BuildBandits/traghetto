import type { LoginResponse } from "@calendarbridge/shared";
import type { InstanceStatus } from "@calendarbridge/shared";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
import { passkeysSupported, signInWithPasskey } from "./passkey";
import { Security } from "./Security";
import { strings } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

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
      <div className="mx-auto mt-16 max-w-2xl px-4">
        <Security enrolling onEnrolled={refresh} />
        <button
          type="button"
          className="mt-4 text-sm text-muted underline"
          onClick={() => void api("/auth/logout", { method: "POST" }).finally(refresh)}
        >
          {strings.signOut}
        </button>
      </div>
    );
  }
  if (!status.signedIn) return <SignIn onSignedIn={refresh} password={status.passwordSignIn} />;
  return children(() => {
    void api("/auth/logout", { method: "POST" }).finally(refresh);
  }, status);
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto mt-16 max-w-md px-4">{children}</div>;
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
      if (factors && err instanceof ApiRequestError && /expired/i.test(err.message)) {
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
    <Centered>
      <Card>
        <h1 className="mb-4 flex items-center gap-2 text-xl font-semibold">
          <img src="/icon-192.png" alt="" width={40} height={40} />
          {strings.appName}
        </h1>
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
    </Centered>
  );
}
