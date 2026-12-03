import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { login, PASSWORD, resetDb, testApp } from "./helpers";
import { ipv6Prefix64 } from "../src/auth";

beforeEach(resetDb);

describe("owner authentication", () => {
  it("reports instance status without signing in", async () => {
    const res = await testApp().request("/api/v1/status");
    expect(await res.json()).toMatchObject({
      secrets: { encryptionKey: true, adminPassword: true },
      signedIn: false,
    });
  });

  it("rejects a wrong password and protects API routes", async () => {
    const app = testApp();
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: "nope" },
    });
    expect(res.status).toBe(401);
    expect((await app.request("/api/v1/me")).status).toBe(401);
  });

  it("signs in with a secure session cookie stored only as a hash", async () => {
    const app = testApp();
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(res.status).toBe(204);
    const setCookie = res.headers.get("Set-Cookie")!;
    expect(setCookie).toMatch(/^__Host-cb_session=/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);

    const token = setCookie.split(";")[0]!.split("=")[1]!;
    const stored = await env.DB.prepare("SELECT token_hash FROM sessions").all<{
      token_hash: string;
    }>();
    expect(stored.results).toHaveLength(1);
    expect(stored.results[0]!.token_hash).not.toBe(token);

    // No second factor yet: the session can only set one up (ADR 0011).
    const cookie = setCookie.split(";")[0]!;
    expect((await app.request("/api/v1/me", { cookie })).status).toBe(401);
    expect(await (await app.request("/api/v1/status", { cookie })).json()).toMatchObject({
      signedIn: false,
      enrollmentRequired: true,
    });
    expect((await app.request("/api/v1/auth/methods", { cookie })).status).toBe(200);
  });

  it("reuses the same owner across logins", async () => {
    const app = testApp();
    const a = await (await app.request("/api/v1/me", { cookie: await login(app) })).json();
    const b = await (await app.request("/api/v1/me", { cookie: await login(app) })).json();
    expect(a).toEqual(b);
  });

  it("logout revokes the session", async () => {
    const app = testApp();
    const cookie = await login(app);
    expect((await app.request("/api/v1/auth/logout", { method: "POST", cookie })).status).toBe(204);
    expect((await app.request("/api/v1/me", { cookie })).status).toBe(401);
  });

  it("locks out after five failures, even for the right password", async () => {
    const app = testApp();
    for (let i = 0; i < 5; i++) {
      await app.request("/api/v1/auth/login", { method: "POST", json: { password: "bad" } });
    }
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
    });
    expect(res.status).toBe(429);
  });

  it("parallel wrong passwords cannot exceed the limit", async () => {
    const app = testApp();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        app.request("/api/v1/auth/login", { method: "POST", json: { password: "bad" } }),
      ),
    );
    const checked = results.filter((r) => r.status === 401).length;
    expect(checked).toBeLessThanOrEqual(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(12 - checked);
  });

  it("lockout expires after the window", async () => {
    let now = 1_000_000;
    const app = testApp(undefined, () => now);
    for (let i = 0; i < 5; i++) {
      await app.request("/api/v1/auth/login", { method: "POST", json: { password: "bad" } });
    }
    now += 16 * 60 * 1000;
    expect(
      (await app.request("/api/v1/auth/login", { method: "POST", json: { password: PASSWORD } }))
        .status,
    ).toBe(204);
  });

  it("refuses state-changing requests from another origin", async () => {
    const app = testApp();
    const res = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    const noOrigin = await app.request("/api/v1/auth/login", {
      method: "POST",
      json: { password: PASSWORD },
      headers: { Origin: "" },
    });
    expect(noOrigin.status).toBe(403);
  });
});

describe("ipv6Prefix64", () => {
  it("keeps the first four groups, with :: expanded", () => {
    expect(ipv6Prefix64("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
    expect(ipv6Prefix64("2001:DB8::1")).toBe("2001:db8:0:0");
    expect(ipv6Prefix64("2001:0db8:0001:0002::")).toBe("2001:db8:1:2");
    expect(ipv6Prefix64("::1")).toBe("0:0:0:0");
  });
});
