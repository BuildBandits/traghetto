import type { PasskeyCreated } from "@calendarbridge/shared";
import {
  type PublicKeyCredentialCreationOptionsJSON,
  startRegistration,
} from "@simplewebauthn/browser";
import { type FormEvent, useEffect, useState } from "react";
import { api } from "./api";
import { Landing } from "./Gate";
import { passkeysSupported } from "./passkey";
import { ShowCodes } from "./Security";
import { section, strings } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

const t = section("invite");

// Read once and drop it from the address bar, so the token does not linger in history.
const token = location.hash.slice(1);
if (location.pathname === "/invite" && token) history.replaceState(null, "", "/invite");

/** Public page behind an invitation link: the invitee picks a name and creates a passkey. */
export function Invite() {
  const [state, setState] = useState<"checking" | "invalid" | "ready" | "codes">("checking");
  const [name, setName] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return setState("invalid");
    api<{ name: string | null }>("/invitations/check", { method: "POST", json: { token } })
      .then((inv) => {
        setName(inv.name ?? "");
        setState("ready");
      })
      .catch(() => setState("invalid"));
  }, []);

  const join = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(
        "/invitations/register/options",
        { method: "POST", json: { token, displayName: name.trim() } },
      );
      const response = await startRegistration({ optionsJSON });
      const res = await api<PasskeyCreated>("/invitations/register/verify", {
        method: "POST",
        json: { token, response, name: t.passkeyName },
      });
      setCodes(res.recoveryCodes ?? []);
      setState("codes");
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Landing>
      <Card>
        <h2 className="text-lg font-semibold">{t.title}</h2>
        {state === "checking" && <p className="mt-2 text-sm">{strings.loading}</p>}
        {state === "invalid" && <p className="mt-2 text-sm">{t.invalid}</p>}
        {state === "ready" &&
          (passkeysSupported() ? (
            <form onSubmit={join} className="mt-2 space-y-3">
              <p className="text-sm text-muted">{t.intro}</p>
              <label className="block text-sm">
                {t.yourName}
                <input
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputClass}
                />
              </label>
              <Button type="submit" disabled={busy || !name.trim()}>
                {t.join}
              </Button>
              {error && <ErrorText>{error}</ErrorText>}
            </form>
          ) : (
            <p className="mt-2 text-sm">{t.noPasskeySupport}</p>
          ))}
        {state === "codes" && <ShowCodes codes={codes} onDone={() => location.assign("/")} />}
      </Card>
    </Landing>
  );
}
