import { base64UrlDecode, base64UrlEncode } from "@calendarbridge/security";
import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login, ORIGIN, PASSWORD, resetDb, testApp } from "./helpers";

beforeEach(resetDb);
// The first import of the verification library is slow under vitest; keep it out of test timeouts.
beforeAll(() => import("@simplewebauthn/server"), 60_000);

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

async function authenticator() {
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

const cookieOf = (res: Response, name: string) =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))!
    .split(";")[0]!;

async function register(app: ReturnType<typeof testApp>, session: string) {
  const key = await authenticator();
  const options = await app.request("/api/v1/auth/passkeys/register/options", {
    method: "POST",
    cookie: session,
  });
  expect(options.status).toBe(200);
  const { challenge } = (await options.json()) as { challenge: string };
  const ceremony = cookieOf(options, "__Host-cb_webauthn");
  const res = await app.request("/api/v1/auth/passkeys/register/verify", {
    method: "POST",
    cookie: `${session}; ${ceremony}`,
    json: { response: key.register(challenge), name: "Laptop" },
  });
  return { key, res };
}

async function passkeyLogin(
  app: ReturnType<typeof testApp>,
  sign: (challenge: string) => Promise<unknown>,
) {
  const options = await app.request("/api/v1/auth/passkeys/login/options", { method: "POST" });
  const { challenge } = (await options.json()) as { challenge: string };
  return app.request("/api/v1/auth/passkeys/login/verify", {
    method: "POST",
    cookie: cookieOf(options, "__Host-cb_webauthn"),
    json: { response: await sign(challenge) },
  });
}

describe("passkeys", () => {
  it("a passkey completes the first-sign-in setup", async () => {
    const app = testApp();
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    const session = cookieOf(res, "__Host-cb_session");
    expect((await app.request("/api/v1/me", { cookie: session })).status).toBe(401);
    const { res: added } = await register(app, session);
    expect(added.status).toBe(200);
    expect((await app.request("/api/v1/me", { cookie: session })).status).toBe(200);
  });

  it("the last passkey stays unless the authenticator app is set up", async () => {
    const app = testApp();
    const session = await login(app);
    const { key } = await register(app, session);
    const del = await app.request(`/api/v1/auth/passkeys/${key.id}`, {
      method: "DELETE",
      cookie: session,
    });
    expect(del.status).toBe(400);
  });

  it("registers a passkey, issues recovery codes once, and signs in without a password", async () => {
    const app = testApp();
    const session = await login(app);
    const { key, res } = await register(app, session);
    expect(res.status).toBe(200);
    const { recoveryCodes } = (await res.json()) as { recoveryCodes: string[] | null };
    expect(recoveryCodes).toHaveLength(10);

    const second = await register(app, session);
    expect(((await second.res.json()) as { recoveryCodes: unknown }).recoveryCodes).toBeNull();

    const signedIn = await passkeyLogin(app, (ch) => key.sign(ch));
    expect(signedIn.status).toBe(204);
    const cookie = cookieOf(signedIn, "__Host-cb_session");
    const methods = await (await app.request("/api/v1/auth/methods", { cookie })).json();
    expect(methods).toMatchObject({ password: true, passkeys: [{ name: "Laptop" }, {}] });

    // With a passkey enrolled, the password alone is no longer enough.
    const pw = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(await pw.json()).toEqual({ secondFactor: ["passkey", "recovery_code"] });
  });

  it("refuses a wrong signature, a replayed challenge and an unknown credential", async () => {
    const app = testApp();
    const { key } = await register(app, await login(app));
    const other = await authenticator();
    expect((await passkeyLogin(app, (ch) => other.sign(ch))).status).toBe(401);
    const forged = await passkeyLogin(app, async (ch) => ({
      ...(await other.sign(ch)),
      id: key.id,
      rawId: key.id,
    }));
    expect(forged.status).toBe(401);

    const options = await app.request("/api/v1/auth/passkeys/login/options", { method: "POST" });
    const { challenge } = (await options.json()) as { challenge: string };
    const cookie = cookieOf(options, "__Host-cb_webauthn");
    const send = async () =>
      app.request("/api/v1/auth/passkeys/login/verify", {
        method: "POST",
        cookie,
        json: { response: await key.sign(challenge) },
      });
    expect((await send()).status).toBe(204);
    expect((await send()).status).toBe(401);
  });

  it("lets the owner turn password sign-in off only with a passkey", async () => {
    const app = testApp();
    const session = await login(app);
    const off = () =>
      app.request("/api/v1/auth/password-sign-in", {
        method: "PUT",
        cookie: session,
        json: { enabled: false },
      });
    expect((await off()).status).toBe(400);
    const { key } = await register(app, session);
    expect((await off()).status).toBe(204);
    const pw = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(pw.status).toBe(403);

    // The last passkey cannot be removed while the password is off.
    const del = await app.request(`/api/v1/auth/passkeys/${key.id}`, {
      method: "DELETE",
      cookie: session,
    });
    expect(del.status).toBe(400);
    expect((await passkeyLogin(app, (ch) => key.sign(ch))).status).toBe(204);
  });

  it("confirms the user in place to unlock changes, only with their own passkey", async () => {
    let now = Date.now();
    const app = testApp(undefined, () => now);
    const session = await login(app);
    const { key } = await register(app, session);
    now += 16 * 60_000;
    const locked = await app.request("/api/v1/auth/totp", { method: "POST", cookie: session });
    expect(locked.status).toBe(403);

    const confirm = async (sign: (ch: string) => Promise<unknown>) => {
      const options = await app.request("/api/v1/auth/reauth/passkey/options", {
        method: "POST",
        cookie: session,
      });
      const { challenge } = (await options.json()) as { challenge: string };
      return app.request("/api/v1/auth/reauth/passkey/verify", {
        method: "POST",
        cookie: `${session}; ${cookieOf(options, "__Host-cb_webauthn")}`,
        json: { response: await sign(challenge) },
      });
    };
    const stranger = await authenticator();
    expect((await confirm((ch) => stranger.sign(ch))).status).toBe(401);
    expect((await confirm((ch) => key.sign(ch))).status).toBe(204);
    const unlocked = await app.request("/api/v1/auth/totp", { method: "POST", cookie: session });
    expect(unlocked.status).toBe(200);
  });

  it("stores the public key and counter only", async () => {
    const app = testApp();
    const { key } = await register(app, await login(app));
    await passkeyLogin(app, (ch) => key.sign(ch));
    const row = await env.DB.prepare("SELECT id, counter FROM auth_passkeys").first();
    expect(row).toEqual({ id: key.id, counter: 1 });
  });
});
