import { fakeJwt, queuedFetch } from "@calendarbridge/core/test-utils";
import { describe, expect, it } from "vitest";
import { listMicrosoftCalendars, microsoftOAuth } from "./index";

const TENANT = "00000000-0000-0000-0000-000000000001";
const CLIENT = { clientId: "00000000-0000-0000-0000-00000000c1d0", clientSecret: "s" };
const NOW = 1_800_000_000_000;

const claims = (over: Record<string, unknown> = {}) => ({
  iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
  aud: CLIENT.clientId,
  exp: NOW / 1000 + 3600,
  nonce: "n1",
  sub: "pairwise-sub",
  tid: TENANT,
  oid: "00000000-0000-0000-0000-0000000000a1",
  preferred_username: "alice@contoso.com",
  name: "Alice",
  ...over,
});

describe("Microsoft OAuth", () => {
  it("builds an authorization URL with PKCE, nonce and least-privilege scopes", () => {
    const url = new URL(
      microsoftOAuth.authorizationUrl({
        client: CLIENT,
        redirectUri: "https://cb.example.com/api/v1/oauth/microsoft/callback",
        state: "st",
        nonce: "n1",
        codeChallenge: "ch",
        access: "read",
      }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    );
    const p = url.searchParams;
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("state")).toBe("st");
    expect(p.get("nonce")).toBe("n1");
    expect(p.get("scope")).toBe(
      "openid profile offline_access https://graph.microsoft.com/Calendars.Read",
    );
    expect(microsoftOAuth.scopesFor("readwrite")).toContain(
      "https://graph.microsoft.com/Calendars.ReadWrite",
    );
  });

  it("derives identity from tenant and object id", () => {
    const id = microsoftOAuth.identityFromIdToken(fakeJwt(claims()), CLIENT.clientId, "n1", NOW);
    expect(id).toEqual({
      subject: `${TENANT}:00000000-0000-0000-0000-0000000000a1`,
      email: "alice@contoso.com",
      displayName: "Alice",
    });
  });

  it.each([
    ["issuer tenant differs from tid", { tid: "00000000-0000-0000-0000-000000000002" }],
    ["wrong audience", { aud: "other" }],
    ["wrong nonce", { nonce: "n2" }],
    ["expired", { exp: NOW / 1000 - 3600 }],
    ["foreign issuer", { iss: "https://evil.example/v2.0" }],
  ])("rejects an ID token with %s", (_name, over) => {
    expect(() =>
      microsoftOAuth.identityFromIdToken(fakeJwt(claims(over)), CLIENT.clientId, "n1", NOW),
    ).toThrow(/check failed/);
  });

  it("maps invalid_grant on refresh to reauthentication", async () => {
    const fetchFn = queuedFetch([Response.json({ error: "invalid_grant" }, { status: 400 })]);
    await expect(microsoftOAuth.refresh(fetchFn, CLIENT, "rt")).rejects.toMatchObject({
      name: "ReauthRequiredError",
      category: "authentication_required",
    });
  });

  it("sends the code verifier and returns the rotated refresh token", async () => {
    const fetchFn = queuedFetch([
      Response.json({ access_token: "at", expires_in: 3600, refresh_token: "rt2", scope: "x" }),
    ]);
    const tokens = await microsoftOAuth.exchangeCode(
      fetchFn,
      CLIENT,
      "code",
      "verifier",
      "https://r",
    );
    expect(tokens.refreshToken).toBe("rt2");
    const form = new URLSearchParams(await fetchFn.calls[0]!.text());
    expect(form.get("code_verifier")).toBe("verifier");
    expect(form.get("grant_type")).toBe("authorization_code");
  });
});

describe("Microsoft calendar discovery", () => {
  it("follows nextLink pages and maps fields", async () => {
    const fetchFn = queuedFetch([
      Response.json({
        value: [{ id: "c1", name: "Calendar", canEdit: true, isDefaultCalendar: true }],
        "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars?$skip=1",
      }),
      Response.json({ value: [{ id: "c2", name: "Shared", canEdit: false }] }),
    ]);
    const cals = await listMicrosoftCalendars({ accessToken: "at", fetch: fetchFn });
    expect(cals).toEqual([
      { provider: "microsoft", id: "c1", name: "Calendar", isPrimary: true, canWrite: true },
      { provider: "microsoft", id: "c2", name: "Shared", isPrimary: false, canWrite: false },
    ]);
    expect(fetchFn.calls[0]!.headers.get("Authorization")).toBe("Bearer at");
  });

  it("refuses continuation links to another host", async () => {
    const fetchFn = queuedFetch([
      Response.json({ value: [], "@odata.nextLink": "https://evil.example/steal" }),
    ]);
    await expect(listMicrosoftCalendars({ accessToken: "at", fetch: fetchFn })).rejects.toThrow(
      /continuation/,
    );
    expect(fetchFn.calls).toHaveLength(1);
  });

  it("maps 429 to rate_limited with Retry-After", async () => {
    const fetchFn = queuedFetch([
      new Response("", { status: 429, headers: { "Retry-After": "30" } }),
    ]);
    await expect(
      listMicrosoftCalendars({ accessToken: "at", fetch: fetchFn }),
    ).rejects.toMatchObject({ category: "rate_limited", retryAfterSeconds: 30 });
  });
});

describe("single-tenant registrations", () => {
  const tenantClient = { ...CLIENT, tenantId: TENANT };

  it("uses the tenant endpoint for authorize, code exchange and refresh", async () => {
    const url = new URL(
      microsoftOAuth.authorizationUrl({
        client: tenantClient,
        redirectUri: "https://r",
        state: "s",
        nonce: "n",
        codeChallenge: "c",
        access: "read",
      }),
    );
    expect(url.pathname).toBe(`/${TENANT}/oauth2/v2.0/authorize`);

    const fetchFn = queuedFetch([
      Response.json({ access_token: "a", expires_in: 60, refresh_token: "r" }),
      Response.json({ access_token: "b", expires_in: 60 }),
    ]);
    await microsoftOAuth.exchangeCode(fetchFn, tenantClient, "code", "v", "https://r");
    await microsoftOAuth.refresh(fetchFn, tenantClient, "r");
    expect(fetchFn.calls.map((r) => new URL(r.url).pathname)).toEqual([
      `/${TENANT}/oauth2/v2.0/token`,
      `/${TENANT}/oauth2/v2.0/token`,
    ]);
  });

  it("keeps the multi-tenant endpoint without a tenant", () => {
    const url = new URL(
      microsoftOAuth.authorizationUrl({
        client: CLIENT,
        redirectUri: "https://r",
        state: "s",
        nonce: "n",
        codeChallenge: "c",
        access: "read",
      }),
    );
    expect(url.pathname).toBe("/common/oauth2/v2.0/authorize");
  });
});
