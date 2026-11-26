import type { PasskeyCreated } from "@calendarbridge/shared";
import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { api } from "./api";

export const passkeysSupported = browserSupportsWebAuthn;

export async function signInWithPasskey(): Promise<void> {
  const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>(
    "/auth/passkeys/login/options",
    { method: "POST" },
  );
  const response = await startAuthentication({ optionsJSON });
  await api("/auth/passkeys/login/verify", { method: "POST", json: { response } });
}

export async function addPasskey(name: string): Promise<PasskeyCreated> {
  const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(
    "/auth/passkeys/register/options",
    { method: "POST" },
  );
  const response = await startRegistration({ optionsJSON });
  return api<PasskeyCreated>("/auth/passkeys/register/verify", {
    method: "POST",
    json: { response, name },
  });
}
