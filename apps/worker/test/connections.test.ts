import { fakeJwt } from "@calendarbridge/core/test-utils";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { login, ORIGIN, resetDb, stubFetch, testApp } from "./helpers";

const GOOGLE_CLIENT = {
  clientId: "123-abc.apps.googleusercontent.com",
  clientSecret: "GOCSPX-test-secret-value",
};
const MS_CLIENT = {
  clientId: "00000000-0000-0000-0000-00000000c1d0",
  clientSecret: "ms-test-secret-value",
};
const TENANT = "00000000-0000-0000-0000-000000000001";

beforeEach(resetDb);

async function setupGoogle(app: ReturnType<typeof testApp>, cookie: string) {
  const res = await app.request("/api/v1/setup/oauth-clients/google", {
    method: "PUT",
    cookie,
    json: GOOGLE_CLIENT,
  });
  expect(res.status).toBe(204);
}

/** Runs authorize, then returns the state and nonce the provider would receive. */
async function authorize(app: ReturnType<typeof testApp>, cookie: string, provider: string) {
  const res = await app.request(`/api/v1/connections/${provider}/authorize`, {
    method: "POST",
    cookie,
    json: { access: "readwrite" },
  });
  expect(res.status).toBe(200);
  const { authorizationUrl } = (await res.json()) as { authorizationUrl: string };
  const p = new URL(authorizationUrl).searchParams;
  return { state: p.get("state")!, nonce: p.get("nonce")!, redirectUri: p.get("redirect_uri")! };
}

function googleTokenEndpoint(nonce: () => string, scope?: string) {
  return {
    "https://oauth2.googleapis.com/token": async (req: Request) => {
      const form = new URLSearchParams(await req.text());
      if (form.get("grant_type") === "refresh_token") {
        return Response.json({ access_token: "at-refreshed", expires_in: 3600 });
      }
      return Response.json({
        access_token: "at-1",
        refresh_token: "rt-google-secret",
        expires_in: 3600,
        scope:
          scope ??
          "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.owned",
        id_token: fakeJwt({
          iss: "https://accounts.google.com",
          aud: GOOGLE_CLIENT.clientId,
          exp: Math.floor(Date.now() / 1000) + 3600,
          nonce: nonce(),
          sub: "google-sub-1",
          email: "alice@example.com",
        }),
      });
    },
  };
}

describe("setup wizard", () => {
  it("shows redirect URIs and never returns client secrets", async () => {
    const app = testApp();
    const cookie = await login(app);
    await setupGoogle(app, cookie);

    const status = await (await app.request("/api/v1/setup/oauth-clients", { cookie })).json();
    expect(status).toEqual({
      microsoft: {
        configured: false,
        source: null,
        clientId: null,
        tenantId: null,
        redirectUri: `${ORIGIN}/api/v1/oauth/microsoft/callback`,
      },
      google: {
        configured: true,
        source: "wizard",
        clientId: GOOGLE_CLIENT.clientId,
        tenantId: null,
        redirectUri: `${ORIGIN}/api/v1/oauth/google/callback`,
      },
    });
    expect(JSON.stringify(status)).not.toContain(GOOGLE_CLIENT.clientSecret);

    const raw = await env.DB.prepare("SELECT value FROM instance_settings WHERE key = ?")
      .bind("oauth_client:google")
      .first<{ value: string }>();
    expect(raw!.value).toMatch(/^v1\.k1\./);
    expect(raw!.value).not.toContain(GOOGLE_CLIENT.clientSecret);
  });

  it("rejects malformed client IDs", async () => {
    const app = testApp();
    const cookie = await login(app);
    const res = await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: { clientId: "not-a-guid", clientSecret: MS_CLIENT.clientSecret },
    });
    expect(res.status).toBe(400);
  });

  it("requires sign-in", async () => {
    const res = await testApp().request("/api/v1/setup/oauth-clients/google", {
      method: "PUT",
      json: GOOGLE_CLIENT,
    });
    expect(res.status).toBe(401);
  });
});

describe("OAuth connection flow", () => {
  it("refuses to start before the OAuth client is configured", async () => {
    const app = testApp();
    const cookie = await login(app);
    const res = await app.request("/api/v1/connections/google/authorize", {
      method: "POST",
      cookie,
      json: { access: "read" },
    });
    expect(res.status).toBe(409);
  });

  it("connects Google, stores encrypted tokens and lists calendars", async () => {
    let nonce = "";
    const fetchFn = stubFetch({
      ...googleTokenEndpoint(() => nonce),
      "https://www.googleapis.com/calendar/v3/users/me/calendarList": (req) => {
        expect(req.headers.get("Authorization")).toBe("Bearer at-1");
        return Response.json({
          items: [{ id: "fam", summary: "Family", accessRole: "owner" }],
        });
      },
    });
    const app = testApp(fetchFn);
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    nonce = auth.nonce;
    expect(auth.redirectUri).toBe(`${ORIGIN}/api/v1/oauth/google/callback`);

    const cb = await app.request(
      `/api/v1/oauth/google/callback?state=${auth.state}&code=the-code`,
      { cookie },
    );
    expect(cb.status).toBe(302);
    expect(cb.headers.get("Location")).toBe(`${ORIGIN}/accounts?connected=google`);

    const exchange = new URLSearchParams(await fetchFn.calls[0]!.text());
    expect(exchange.get("code")).toBe("the-code");
    expect(exchange.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const tokens = await env.DB.prepare(
      "SELECT refresh_token, access_token FROM oauth_tokens",
    ).first<{
      refresh_token: string;
      access_token: string;
    }>();
    expect(tokens!.refresh_token).not.toContain("rt-google-secret");
    expect(tokens!.access_token).not.toContain("at-1");

    const list = (await (await app.request("/api/v1/connections", { cookie })).json()) as {
      id: string;
    }[];
    expect(list).toMatchObject([
      { provider: "google", email: "alice@example.com", access: "readwrite", status: "active" },
    ]);

    const cals = await app.request(`/api/v1/connections/${list[0]!.id}/calendars`, { cookie });
    expect(await cals.json()).toEqual([
      { provider: "google", id: "fam", name: "Family", isPrimary: false, canWrite: true },
    ]);
  });

  it("rejects a replayed or unknown state", async () => {
    let nonce = "";
    const app = testApp(stubFetch(googleTokenEndpoint(() => nonce)));
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    nonce = auth.nonce;
    const url = `/api/v1/oauth/google/callback?state=${auth.state}&code=c`;
    expect((await app.request(url, { cookie })).headers.get("Location")).toContain("connected=");
    expect((await app.request(url, { cookie })).headers.get("Location")).toContain(
      "oauth_error=invalid_state",
    );
    expect(
      (
        await app.request("/api/v1/oauth/google/callback?state=forged&code=c", { cookie })
      ).headers.get("Location"),
    ).toContain("oauth_error=invalid_state");
  });

  it("refuses a callback without the session that started it", async () => {
    const app = testApp(stubFetch({}));
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    const res = await app.request(`/api/v1/oauth/google/callback?state=${auth.state}&code=c`);
    expect(res.headers.get("Location")).toContain("oauth_error=authentication_required");
  });

  it("refuses an expired transaction", async () => {
    let now = Date.now();
    const app = testApp(stubFetch({}), () => now);
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    now += 11 * 60 * 1000;
    const res = await app.request(`/api/v1/oauth/google/callback?state=${auth.state}&code=c`, {
      cookie,
    });
    expect(res.headers.get("Location")).toContain("oauth_error=invalid_state");
  });

  it("refuses a grant where the user unticked calendar permissions", async () => {
    let nonce = "";
    const app = testApp(stubFetch(googleTokenEndpoint(() => nonce, "openid email")));
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    nonce = auth.nonce;
    const res = await app.request(`/api/v1/oauth/google/callback?state=${auth.state}&code=c`, {
      cookie,
    });
    expect(res.headers.get("Location")).toContain("oauth_error=missing_permissions");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM connections").first("n")).toBe(0);
  });

  it("connects Microsoft with tenant-scoped identity", async () => {
    let nonce = "";
    const fetchFn = stubFetch({
      "https://login.microsoftonline.com/common/oauth2/v2.0/token": () =>
        Response.json({
          access_token: "ms-at",
          refresh_token: "ms-rt",
          expires_in: 3600,
          scope: "https://graph.microsoft.com/Calendars.ReadWrite openid profile",
          id_token: fakeJwt({
            iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
            aud: MS_CLIENT.clientId,
            exp: Math.floor(Date.now() / 1000) + 3600,
            nonce,
            sub: "pairwise",
            tid: TENANT,
            oid: "00000000-0000-0000-0000-0000000000a1",
            preferred_username: "alice@contoso.com",
          }),
        }),
    });
    const app = testApp(fetchFn);
    const cookie = await login(app);
    await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: MS_CLIENT,
    });
    const auth = await authorize(app, cookie, "microsoft");
    nonce = auth.nonce;
    const res = await app.request(`/api/v1/oauth/microsoft/callback?state=${auth.state}&code=c`, {
      cookie,
    });
    expect(res.headers.get("Location")).toContain("connected=microsoft");
    const row = await env.DB.prepare("SELECT provider_subject, email FROM connections").first();
    expect(row).toEqual({
      provider_subject: `${TENANT}:00000000-0000-0000-0000-0000000000a1`,
      email: "alice@contoso.com",
    });
  });
});

describe("token refresh and disconnection", () => {
  async function connectedGoogle(fetchRoutes: Parameters<typeof stubFetch>[0], now: () => number) {
    let nonce = "";
    const fetchFn = stubFetch({ ...googleTokenEndpoint(() => nonce), ...fetchRoutes });
    const app = testApp(fetchFn, now);
    const cookie = await login(app);
    await setupGoogle(app, cookie);
    const auth = await authorize(app, cookie, "google");
    nonce = auth.nonce;
    await app.request(`/api/v1/oauth/google/callback?state=${auth.state}&code=c`, { cookie });
    const [conn] = (await (await app.request("/api/v1/connections", { cookie })).json()) as {
      id: string;
    }[];
    return { app, cookie, id: conn!.id, fetchFn };
  }

  it("refreshes an expired access token before calling the provider", async () => {
    let now = Date.now();
    const { app, cookie, id } = await connectedGoogle(
      {
        "https://www.googleapis.com/calendar/v3/users/me/calendarList": (req) => {
          expect(req.headers.get("Authorization")).toBe("Bearer at-refreshed");
          return Response.json({ items: [] });
        },
      },
      () => now,
    );
    now += 2 * 60 * 60 * 1000;
    const res = await app.request(`/api/v1/connections/${id}/calendars`, { cookie });
    expect(res.status).toBe(200);
  });

  it("marks the connection for reauthentication when the refresh token is revoked", async () => {
    let now = Date.now();
    const { app, cookie, id } = await connectedGoogle({}, () => now);
    // Override the token endpoint for refresh: simulate a revoked grant.
    const revoked = testApp(
      stubFetch({
        "https://oauth2.googleapis.com/token": () =>
          Response.json({ error: "invalid_grant" }, { status: 400 }),
      }),
      () => now,
    );
    now += 2 * 60 * 60 * 1000;
    const res = await revoked.request(`/api/v1/connections/${id}/calendars`, { cookie });
    expect(res.status).toBe(409);
    const list = (await (await app.request("/api/v1/connections", { cookie })).json()) as {
      status: string;
    }[];
    expect(list[0]!.status).toBe("reauth_required");
  });

  it("disconnects, revokes at Google and deletes tokens", async () => {
    const { app, cookie, id, fetchFn } = await connectedGoogle(
      { "https://oauth2.googleapis.com/revoke": () => new Response(null, { status: 200 }) },
      () => Date.now(),
    );
    const res = await app.request(`/api/v1/connections/${id}`, { method: "DELETE", cookie });
    expect(res.status).toBe(204);
    const revoke = fetchFn.calls.find((r) => r.url.endsWith("/revoke"))!;
    expect(new URLSearchParams(await revoke.text()).get("token")).toBe("rt-google-secret");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_tokens").first("n")).toBe(0);
  });

  it("does not expose another user's connection", async () => {
    const { id } = await connectedGoogle({}, () => Date.now());
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('u2', ?1, ?1)").bind(
        now,
      ),
      env.DB.prepare(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 'u2', ?, ?)",
      ).bind(
        // sha256("other-session-token")
        await crypto.subtle
          .digest("SHA-256", new TextEncoder().encode("other-session-token"))
          .then((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")),
        now,
        now + 60_000,
      ),
    ]);
    const other = testApp();
    const cookie = "__Host-cb_session=other-session-token";
    expect((await other.request(`/api/v1/connections/${id}/calendars`, { cookie })).status).toBe(
      404,
    );
    expect(
      (await other.request(`/api/v1/connections/${id}`, { method: "DELETE", cookie })).status,
    ).toBe(404);
    expect(await (await other.request("/api/v1/connections", { cookie })).json()).toEqual([]);
  });
});

describe("provider errors on the callback", () => {
  it("passes only the OAuth and AADSTS codes, never free text", async () => {
    const app = testApp();
    const cookie = await login(app);
    const res = await app.request(
      "/api/v1/oauth/microsoft/callback?error=invalid_request&error_description=" +
        encodeURIComponent("AADSTS50194: Application <script>x</script> is not multi-tenant"),
      { cookie },
    );
    const location = new URL(res.headers.get("Location")!);
    expect(location.searchParams.get("oauth_error")).toBe("provider_error");
    expect(location.searchParams.get("detail")).toBe("invalid_request AADSTS50194");
  });
});

describe("Microsoft single-tenant setup", () => {
  it("stores a tenant ID, keeps the saved secret when left empty, and uses the tenant endpoint", async () => {
    const tokenCalls: string[] = [];
    let nonce = "";
    const fetchFn = stubFetch({
      [`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`]: async (req) => {
        tokenCalls.push(new URLSearchParams(await req.text()).get("client_secret")!);
        return Response.json({
          access_token: "ms-at",
          refresh_token: "ms-rt",
          expires_in: 3600,
          scope: "https://graph.microsoft.com/Calendars.Read openid profile",
          id_token: fakeJwt({
            iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
            aud: MS_CLIENT.clientId,
            exp: Math.floor(Date.now() / 1000) + 3600,
            nonce,
            sub: "s",
            tid: TENANT,
            oid: "00000000-0000-0000-0000-0000000000a1",
          }),
        });
      },
    });
    const app = testApp(fetchFn);
    const cookie = await login(app);
    await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: MS_CLIENT,
    });
    // Second save: add the tenant, leave the secret empty.
    const update = await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: { clientId: MS_CLIENT.clientId, clientSecret: "", tenantId: TENANT },
    });
    expect(update.status).toBe(204);
    const status = (await (
      await app.request("/api/v1/setup/oauth-clients", { cookie })
    ).json()) as {
      microsoft: { tenantId: string };
    };
    expect(status.microsoft.tenantId).toBe(TENANT);

    const res = await app.request("/api/v1/connections/microsoft/authorize", {
      method: "POST",
      cookie,
      json: { access: "read" },
    });
    const authUrl = new URL(((await res.json()) as { authorizationUrl: string }).authorizationUrl);
    expect(authUrl.pathname).toBe(`/${TENANT}/oauth2/v2.0/authorize`);
    nonce = authUrl.searchParams.get("nonce")!;
    const cb = await app.request(
      `/api/v1/oauth/microsoft/callback?state=${authUrl.searchParams.get("state")}&code=c`,
      { cookie },
    );
    expect(cb.headers.get("Location")).toContain("connected=microsoft");
    expect(tokenCalls).toEqual([MS_CLIENT.clientSecret]);
  });

  it("rejects a malformed tenant ID and an empty secret on first setup", async () => {
    const app = testApp();
    const cookie = await login(app);
    const bad = await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: { ...MS_CLIENT, tenantId: "contoso" },
    });
    expect(bad.status).toBe(400);
    const empty = await app.request("/api/v1/setup/oauth-clients/microsoft", {
      method: "PUT",
      cookie,
      json: { clientId: MS_CLIENT.clientId, clientSecret: "" },
    });
    expect(empty.status).toBe(400);
  });
});
