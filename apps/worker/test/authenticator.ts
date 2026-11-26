import { base64UrlDecode, base64UrlEncode } from "@calendarbridge/security";
import { ORIGIN } from "./helpers";

// A minimal software authenticator (ES256, "none" attestation) to drive real verification.

function cbor(value: unknown): Uint8Array {
  const head = (major: number, n: number) =>
    n < 24
      ? [(major << 5) | n]
      : n < 256
        ? [(major << 5) | 24, n]
        : [(major << 5) | 25, n >> 8, n & 255];
  if (typeof value === "number")
    return new Uint8Array(value >= 0 ? head(0, value) : head(1, -1 - value));
  if (typeof value === "string") {
    const b = new TextEncoder().encode(value);
    return new Uint8Array([...head(3, b.length), ...b]);
  }
  if (value instanceof Uint8Array) return new Uint8Array([...head(2, value.length), ...value]);
  const entries = value instanceof Map ? [...value] : Object.entries(value as object);
  return new Uint8Array([
    ...head(5, entries.length),
    ...entries.flatMap(([k, v]) => [...cbor(k), ...cbor(v)]),
  ]);
}

const concat = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));
const sha256 = async (b: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b)));

/** Raw r||s ECDSA signature to ASN.1 DER, as WebAuthn expects. */
function der(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.slice(i);
    return v[0]! & 0x80 ? concat(new Uint8Array([0]), v) : v;
  };
  const r = int(raw.slice(0, 32));
  const s = int(raw.slice(32));
  const body = concat(new Uint8Array([2, r.length]), r, new Uint8Array([2, s.length]), s);
  return concat(new Uint8Array([0x30, body.length]), body);
}

export async function authenticator() {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const rpHash = await sha256(new TextEncoder().encode(new URL(ORIGIN).hostname));
  let count = 0;
  const clientData = (type: string, challenge: string) =>
    new TextEncoder().encode(
      JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }),
    );

  return {
    id: base64UrlEncode(credId),
    register(challenge: string) {
      const cose = cbor(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, base64UrlDecode(jwk.x!)],
          [-3, base64UrlDecode(jwk.y!)],
        ]),
      );
      const authData = concat(
        rpHash,
        new Uint8Array([0x45, 0, 0, 0, 0]),
        new Uint8Array(16),
        new Uint8Array([0, credId.length]),
        credId,
        cose,
      );
      return {
        id: base64UrlEncode(credId),
        rawId: base64UrlEncode(credId),
        type: "public-key",
        response: {
          clientDataJSON: base64UrlEncode(clientData("webauthn.create", challenge)),
          attestationObject: base64UrlEncode(cbor({ fmt: "none", attStmt: {}, authData })),
          transports: ["internal"],
        },
        clientExtensionResults: {},
      };
    },
    async sign(challenge: string) {
      count++;
      const authData = concat(rpHash, new Uint8Array([0x05, 0, 0, 0, count]));
      const cd = clientData("webauthn.get", challenge);
      const raw = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          concat(authData, await sha256(cd)),
        ),
      );
      return {
        id: base64UrlEncode(credId),
        rawId: base64UrlEncode(credId),
        type: "public-key",
        response: {
          clientDataJSON: base64UrlEncode(cd),
          authenticatorData: base64UrlEncode(authData),
          signature: base64UrlEncode(der(raw)),
        },
        clientExtensionResults: {},
      };
    },
  };
}
