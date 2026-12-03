import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authenticator } from "./authenticator";
import { login, PASSWORD, resetDb, testApp } from "./helpers";

beforeEach(resetDb);
// The first import of the verification library is slow under vitest; keep it out of test timeouts.
beforeAll(() => import("@simplewebauthn/server"), 60_000);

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

  it("a passkey sign-in does not reset the count of wrong passwords", async () => {
    const app = testApp();
    const session = await login(app);
    const { key } = await register(app, session);
    for (let i = 0; i < 4; i++) {
      await app.request("/api/v1/auth/login", { method: "POST", json: { password: "bad" } });
    }
    expect((await passkeyLogin(app, (ch) => key.sign(ch))).status).toBe(204);
    await app.request("/api/v1/auth/login", { method: "POST", json: { password: "bad" } });
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(res.status).toBe(429);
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
