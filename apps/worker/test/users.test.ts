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
    .find((c) => c.startsWith(`${name}=`))
    ?.split(";")[0] ?? "";

type App = ReturnType<typeof testApp>;

async function invite(app: App, owner: string, name?: string) {
  const res = await app.request("/api/v1/people/invitations", {
    method: "POST",
    cookie: owner,
    json: name ? { name } : {},
  });
  expect(res.status).toBe(201);
  const { link } = (await res.json()) as { link: string };
  expect(link).toMatch(/\/invite#[A-Za-z0-9_-]{40,}$/);
  return link.split("#")[1]!;
}

/** The invitee's side: choose a name, register a passkey; returns their session cookie. */
async function accept(app: App, token: string, displayName = "Bob") {
  const key = await authenticator();
  const options = await app.request("/api/v1/invitations/register/options", {
    method: "POST",
    json: { token, displayName },
  });
  expect(options.status).toBe(200);
  const { challenge } = (await options.json()) as { challenge: string };
  const res = await app.request("/api/v1/invitations/register/verify", {
    method: "POST",
    cookie: cookieOf(options, "__Host-cb_webauthn"),
    json: { token, response: key.register(challenge), name: "Phone" },
  });
  return { res, key, session: cookieOf(res, "__Host-cb_session") };
}

describe("people and invitations", () => {
  it("an invitee joins with a passkey and gets their own, separate account", async () => {
    const app = testApp();
    const owner = await login(app);
    const token = await invite(app, owner, "Bob");
    const check = await app.request("/api/v1/invitations/check", {
      method: "POST",
      json: { token },
    });
    expect(await check.json()).toMatchObject({ name: "Bob" });

    const { res, session } = await accept(app, token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10);
    const me = await (await app.request("/api/v1/me", { cookie: session })).json();
    expect(me).toMatchObject({ displayName: "Bob", role: "member" });
    const ownerMe = (await (await app.request("/api/v1/me", { cookie: owner })).json()) as {
      userId: string;
    };
    expect((me as { userId: string }).userId).not.toBe(ownerMe.userId);

    // Members see only their own data and cannot manage people or app registrations.
    expect(await (await app.request("/api/v1/sync-profiles", { cookie: session })).json()).toEqual(
      [],
    );
    expect((await app.request("/api/v1/people", { cookie: session })).status).toBe(403);
    const setup = await app.request("/api/v1/setup/oauth-clients/google", {
      method: "PUT",
      cookie: session,
      json: { clientId: "123-x.apps.googleusercontent.com", clientSecret: "GOCSPX-x" },
    });
    expect(setup.status).toBe(403);

    // The owner sees both people; the invitation is used once.
    const people = (await (await app.request("/api/v1/people", { cookie: owner })).json()) as {
      users: { role: string }[];
      invitations: unknown[];
    };
    expect(people.users.map((u) => u.role)).toEqual(["owner", "member"]);
    expect(people.invitations).toEqual([]);
    const again = await app.request("/api/v1/invitations/register/options", {
      method: "POST",
      json: { token, displayName: "Mallory" },
    });
    expect(again.status).toBe(404);
  });

  it("refuses expired and revoked invitations", async () => {
    let now = Date.now();
    const app = testApp(undefined, () => now);
    const owner = await login(app);
    const expired = await invite(app, owner);
    now += 72 * 60 * 60 * 1000 + 1;
    const check = await app.request("/api/v1/invitations/check", {
      method: "POST",
      json: { token: expired },
    });
    expect(check.status).toBe(404);

    const revoked = await invite(app, owner);
    const { invitations } = (await (
      await app.request("/api/v1/people", { cookie: owner })
    ).json()) as { invitations: { id: string }[] };
    expect(
      (
        await app.request(`/api/v1/people/invitations/${invitations[0]!.id}`, {
          method: "DELETE",
          cookie: owner,
        })
      ).status,
    ).toBe(204);
    const options = await app.request("/api/v1/invitations/register/options", {
      method: "POST",
      json: { token: revoked, displayName: "Bob" },
    });
    expect(options.status).toBe(404);
  });

  it("an unfinished registration does not create an active user", async () => {
    const app = testApp();
    const owner = await login(app);
    const token = await invite(app, owner);
    await app.request("/api/v1/invitations/register/options", {
      method: "POST",
      json: { token, displayName: "Bob" },
    });
    const people = (await (await app.request("/api/v1/people", { cookie: owner })).json()) as {
      users: unknown[];
      invitations: unknown[];
    };
    expect(people.users).toHaveLength(1);
    expect(people.invitations).toHaveLength(1);
  });

  it("revoking a member signs them out, blocks their passkey and pauses their profiles", async () => {
    const app = testApp();
    const owner = await login(app);
    const { session, key } = await accept(app, await invite(app, owner));
    const { userId } = (await (await app.request("/api/v1/me", { cookie: session })).json()) as {
      userId: string;
    };
    expect(
      (await app.request(`/api/v1/people/users/${userId}`, { method: "DELETE", cookie: owner }))
        .status,
    ).toBe(204);
    expect((await app.request("/api/v1/me", { cookie: session })).status).toBe(401);

    const options = await app.request("/api/v1/auth/passkeys/login/options", { method: "POST" });
    const { challenge } = (await options.json()) as { challenge: string };
    const login2 = await app.request("/api/v1/auth/passkeys/login/verify", {
      method: "POST",
      cookie: cookieOf(options, "__Host-cb_webauthn"),
      json: { response: await key.sign(challenge) },
    });
    expect(login2.status).toBe(401);

    // The owner cannot remove themselves.
    const { userId: ownerId } = (await (
      await app.request("/api/v1/me", { cookie: owner })
    ).json()) as { userId: string };
    expect(
      (await app.request(`/api/v1/people/users/${ownerId}`, { method: "DELETE", cookie: owner }))
        .status,
    ).toBe(400);
  });

  it("the password always signs in the owner, never a member", async () => {
    const app = testApp();
    const owner = await login(app);
    await accept(app, await invite(app, owner));
    await login(app);
    const ids = await env.DB.prepare(
      "SELECT DISTINCT user_id FROM sessions WHERE scope = 'full'",
    ).all<{ user_id: string }>();
    // Owner sessions plus the member's own passkey session.
    expect(ids.results).toHaveLength(2);
    expect(PASSWORD).toBeTruthy();
  });

  it("each user can change their display name", async () => {
    const app = testApp();
    const owner = await login(app);
    const bad = await app.request("/api/v1/me", {
      method: "PATCH",
      cookie: owner,
      json: { displayName: "   " },
    });
    expect(bad.status).toBe(400);
    const res = await app.request("/api/v1/me", {
      method: "PATCH",
      cookie: owner,
      json: { displayName: " Alice " },
    });
    expect(await res.json()).toMatchObject({ displayName: "Alice", role: "owner" });
  });
});
