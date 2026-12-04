import { base32Decode, totpCode, TOTP_STEP_SECONDS } from "@calendarbridge/security";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { login, PASSWORD, resetDb, testApp } from "./helpers";

beforeEach(resetDb);

const codeAt = (secret: string, ms: number) =>
  totpCode(base32Decode(secret), Math.floor(ms / 1000 / TOTP_STEP_SECONDS));

/** Signs in, enrolls the authenticator app, returns its secret and the recovery codes. */
async function enroll(app: ReturnType<typeof testApp>, now: () => number, cookie?: string) {
  cookie ??= await login(app);
  const setup = await app.request("/api/v1/auth/totp", { method: "POST", cookie });
  expect(setup.status).toBe(200);
  const { secret, uri } = (await setup.json()) as { secret: string; uri: string };
  expect(uri).toMatch(/^otpauth:\/\/totp\/CalendarBridge:/);
  const confirm = await app.request("/api/v1/auth/totp/confirm", {
    method: "POST",
    cookie,
    json: { code: await codeAt(secret, now()) },
  });
  expect(confirm.status).toBe(200);
  const { recoveryCodes } = (await confirm.json()) as { recoveryCodes: string[] };
  expect(recoveryCodes).toHaveLength(10);
  return { cookie, secret, recoveryCodes };
}

function sessionCookie(res: Response): string {
  return res.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-cb_session="))!
    .split(";")[0]!;
}

async function passwordStep(app: ReturnType<typeof testApp>) {
  const res = await app.request("/api/v1/auth/login", {
    method: "POST",
    json: { password: PASSWORD },
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ secondFactor: ["totp", "recovery_code"] });
  expect(res.headers.get("Set-Cookie")).not.toMatch(/cb_session/);
  return res.headers.get("Set-Cookie")!.split(";")[0]!;
}

describe("second factor", () => {
  it("stores the secret sealed and requires a code after the password", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { secret } = await enroll(app, () => now);
    const stored = await env.DB.prepare("SELECT secret FROM auth_totp").first<{ secret: string }>();
    expect(stored!.secret).not.toContain(secret);

    now += 2 * TOTP_STEP_SECONDS * 1000;
    const pending = await passwordStep(app);
    const wrong = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: pending,
      json: { code: "000000" },
    });
    expect(wrong.status).toBe(401);
    const ok = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: pending,
      json: { code: await codeAt(secret, now) },
    });
    expect(ok.status).toBe(204);
    const session = sessionCookie(ok);
    expect((await app.request("/api/v1/me", { cookie: session })).status).toBe(200);

    // The pending sign-in is single-use, and the same code cannot be used twice.
    const again = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: pending,
      json: { code: await codeAt(secret, now) },
    });
    expect(again.status).toBe(401);
    const reuse = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: await codeAt(secret, now) },
    });
    expect(reuse.status).toBe(401);
  });

  it("accepts each recovery code once", async () => {
    const now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { recoveryCodes } = await enroll(app, () => now);
    const code = recoveryCodes[0]!.toUpperCase();
    const ok = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code },
    });
    expect(ok.status).toBe(204);
    const session = sessionCookie(ok);
    const methods = await (await app.request("/api/v1/auth/methods", { cookie: session })).json();
    expect(methods).toMatchObject({ totp: true, recoveryCodesLeft: 9 });
    const reuse = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code },
    });
    expect(reuse.status).toBe(401);
  });

  it("expires the pending sign-in after 5 minutes", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { secret } = await enroll(app, () => now);
    now += 60_000;
    const pending = await passwordStep(app);
    now += 5 * 60_000 + 1;
    const res = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: pending,
      json: { code: await codeAt(secret, now) },
    });
    expect(res.status).toBe(401);
  });

  it("counts the password step and wrong codes toward one lockout", async () => {
    const now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    await enroll(app, () => now);
    const pending = await passwordStep(app);
    for (let i = 0; i < 4; i++) {
      await app.request("/api/v1/auth/login/verify", {
        method: "POST",
        cookie: pending,
        json: { code: "123456" },
      });
    }
    // A correct password does not reset the count while the second step is unfinished.
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(res.status).toBe(429);
  });

  it("ends a password sign-in after five wrong codes", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { secret } = await enroll(app, () => now);
    const pending = await passwordStep(app);
    for (let i = 0; i < 4; i++) {
      await app.request("/api/v1/auth/login/verify", {
        method: "POST",
        cookie: pending,
        json: { code: "123456" },
      });
    }
    // Another address (the per-client limit does not apply), same half-finished sign-in.
    const verify = (code: string) =>
      app.request("/api/v1/auth/login/verify", {
        method: "POST",
        cookie: pending,
        headers: { "CF-Connecting-IP": "192.0.2.7" },
        json: { code },
      });
    expect((await verify("123456")).status).toBe(401);
    now += 60_000;
    const res = await verify(await codeAt(secret, now));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { message: "Sign-in expired. Start again." } });
  });

  it("needs a recent sign-in to change sign-in methods", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const cookie = await login(app);
    now += 16 * 60_000;
    const res = await app.request("/api/v1/auth/totp", { method: "POST", cookie });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { category: "reauthentication_required" } });
    const methods = await (await app.request("/api/v1/auth/methods", { cookie })).json();
    expect(methods).toMatchObject({ totp: false, recoveryCodesLeft: 0, recentSignIn: false });
  });

  it("first password sign-in must set up the app before anything else", async () => {
    const now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    const cookie = sessionCookie(res);
    expect((await app.request("/api/v1/sync-profiles", { cookie })).status).toBe(401);
    expect(
      (await app.request("/api/v1/auth/sign-out-others", { method: "POST", cookie })).status,
    ).toBe(401);
    await enroll(app, () => now, cookie);
    expect((await app.request("/api/v1/sync-profiles", { cookie })).status).toBe(200);
    expect(await (await app.request("/api/v1/status", { cookie })).json()).toMatchObject({
      signedIn: true,
      enrollmentRequired: false,
    });
  });

  it("the enroll-only session expires after 15 minutes", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    now += 15 * 60_000 + 1;
    const methods = await app.request("/api/v1/auth/methods", { cookie: sessionCookie(res) });
    expect(methods.status).toBe(401);
  });

  it("replaces the app: the old one works until the new one is confirmed", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { cookie, secret: oldSecret, recoveryCodes } = await enroll(app, () => now);
    const start = await app.request("/api/v1/auth/totp", { method: "POST", cookie });
    expect(start.status).toBe(200);
    const { secret: newSecret } = (await start.json()) as { secret: string };
    expect(newSecret).not.toBe(oldSecret);

    // Not confirmed yet: the old app still signs in, the new one does not.
    now += 2 * TOTP_STEP_SECONDS * 1000;
    const notYet = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: await codeAt(newSecret, now) },
    });
    expect(notYet.status).toBe(401);
    const old = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: await codeAt(oldSecret, now) },
    });
    expect(old.status).toBe(204);

    // A code from the old app does not confirm the new one.
    now += 2 * TOTP_STEP_SECONDS * 1000;
    const wrong = await app.request("/api/v1/auth/totp/confirm", {
      method: "POST",
      cookie,
      json: { code: await codeAt(oldSecret, now) },
    });
    expect(wrong.status).toBe(400);
    const confirm = await app.request("/api/v1/auth/totp/confirm", {
      method: "POST",
      cookie,
      json: { code: await codeAt(newSecret, now) },
    });
    expect(confirm.status).toBe(200);
    expect(await confirm.json()).toEqual({ recoveryCodes: [] });

    // Now only the new app signs in, and the recovery codes still work.
    now += 2 * TOTP_STEP_SECONDS * 1000;
    const oldAfter = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: await codeAt(oldSecret, now) },
    });
    expect(oldAfter.status).toBe(401);
    const newAfter = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: await codeAt(newSecret, now) },
    });
    expect(newAfter.status).toBe(204);
    const recovery = await app.request("/api/v1/auth/login/verify", {
      method: "POST",
      cookie: await passwordStep(app),
      json: { code: recoveryCodes[0] },
    });
    expect(recovery.status).toBe(204);
  });

  it("keeps at least one second factor", async () => {
    const now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { cookie } = await enroll(app, () => now);
    expect((await app.request("/api/v1/auth/totp", { method: "DELETE", cookie })).status).toBe(400);
  });

  it("a code confirms the user in place to unlock changes", async () => {
    let now = 1_800_000_000_000;
    const app = testApp(undefined, () => now);
    const { cookie, secret } = await enroll(app, () => now);
    now += 16 * 60_000;
    expect(
      (await app.request("/api/v1/auth/recovery-codes", { method: "POST", cookie })).status,
    ).toBe(403);
    const wrong = await app.request("/api/v1/auth/reauth/code", {
      method: "POST",
      cookie,
      json: { code: "000000" },
    });
    expect(wrong.status).toBe(401);
    const ok = await app.request("/api/v1/auth/reauth/code", {
      method: "POST",
      cookie,
      json: { code: await codeAt(secret, now) },
    });
    expect(ok.status).toBe(204);
    expect(
      (await app.request("/api/v1/auth/recovery-codes", { method: "POST", cookie })).status,
    ).toBe(200);
  });

  it("lists sessions with where they are used from and signs out one of them", async () => {
    const app = testApp();
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
    const a = await login(app);
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
      headers: { "User-Agent": ua, "CF-Connecting-IP": "192.0.2.10" },
    });
    const b = sessionCookie(res);
    await env.DB.prepare("UPDATE sessions SET scope = 'full'").run();

    const list = (await (await app.request("/api/v1/auth/sessions", { cookie: a })).json()) as {
      id: string;
      current: boolean;
      userAgent: string | null;
      ip: string | null;
    }[];
    expect(list).toHaveLength(2);
    const other = list.find((s) => !s.current)!;
    expect(other).toMatchObject({ userAgent: ua, ip: "192.0.2.10" });
    expect(other.id).toMatch(/^[0-9a-f]{16}$/);
    const current = list.find((s) => s.current)!;

    expect(
      (await app.request(`/api/v1/auth/sessions/${current.id}`, { method: "DELETE", cookie: a }))
        .status,
    ).toBe(400);
    expect(
      (await app.request(`/api/v1/auth/sessions/${other.id}`, { method: "DELETE", cookie: a }))
        .status,
    ).toBe(204);
    expect((await app.request("/api/v1/me", { cookie: b })).status).toBe(401);
    expect((await app.request("/api/v1/me", { cookie: a })).status).toBe(200);
  });

  it("signs out every other session", async () => {
    const app = testApp();
    const a = await login(app);
    const b = await login(app);
    expect(
      (await app.request("/api/v1/auth/sign-out-others", { method: "POST", cookie: a })).status,
    ).toBe(204);
    expect((await app.request("/api/v1/me", { cookie: a })).status).toBe(200);
    expect((await app.request("/api/v1/me", { cookie: b })).status).toBe(401);
  });
});
