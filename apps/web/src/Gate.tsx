import type { InstanceStatus } from "@calendarbridge/shared";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "./api";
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
  if (!status.signedIn) return <SignIn onSignedIn={refresh} />;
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

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/login", { method: "POST", json: { password } });
      onSignedIn();
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.status === 429
          ? strings.signIn.locked
          : strings.signIn.failed,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Centered>
      <Card>
        <h1 className="mb-4 flex items-center gap-2 text-xl font-semibold">
          <img src="/icon-192.png" alt="" width={40} height={40} />
          {strings.appName}
        </h1>
        <form onSubmit={submit}>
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
          {error && <ErrorText>{error}</ErrorText>}
          <Button type="submit" disabled={busy} className="mt-4">
            {strings.signIn.submit}
          </Button>
        </form>
      </Card>
    </Centered>
  );
}
