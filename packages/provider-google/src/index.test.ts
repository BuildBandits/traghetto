import { fakeJwt, queuedFetch } from "@calendarbridge/core/test-utils";
import { describe, expect, it } from "vitest";
import { googleOAuth, listGoogleCalendars } from "./index";

const CLIENT = { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "s" };
const NOW = 1_800_000_000_000;

const claims = (over: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT.clientId,
  exp: NOW / 1000 + 3600,
  nonce: "n1",
  sub: "1234567890",
  email: "alice@example.com",
  ...over,
});

describe("Google OAuth", () => {
  it("requests offline access, PKCE and narrow scopes", () => {
    const p = new URL(
      googleOAuth.authorizationUrl({
        client: CLIENT,
        redirectUri: "https://cb.example.com/api/v1/oauth/google/callback",
        state: "st",
        nonce: "n1",
        codeChallenge: "ch",
        access: "readwrite",
      }),
    ).searchParams;
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("code_challenge_method")).toBe("S256");
    // No incremental auth: a read-only reconnect must not keep an earlier write grant.
    expect(p.get("include_granted_scopes")).toBeNull();
    expect(p.get("scope")?.split(" ")).toEqual([
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.owned",
    ]);
    expect(googleOAuth.scopesFor("read")).toContain(
      "https://www.googleapis.com/auth/calendar.events.readonly",
    );
  });

  it("uses sub as the stable identity and accepts both issuer forms", () => {
    for (const iss of ["https://accounts.google.com", "accounts.google.com"]) {
      expect(
        googleOAuth.identityFromIdToken(fakeJwt(claims({ iss })), CLIENT.clientId, "n1", NOW),
      ).toEqual({ subject: "1234567890", email: "alice@example.com" });
    }
  });

  it("rejects a token for another client or nonce", () => {
    expect(() =>
      googleOAuth.identityFromIdToken(fakeJwt(claims({ aud: "x" })), CLIENT.clientId, "n1", NOW),
    ).toThrow(/audience/);
    expect(() =>
      googleOAuth.identityFromIdToken(fakeJwt(claims()), CLIENT.clientId, "other", NOW),
    ).toThrow(/nonce/);
  });

  it("does not leak the error body of a failed exchange", async () => {
    const fetchFn = queuedFetch([
      Response.json(
        { error: "invalid_client", error_description: "secret s3cr3t is wrong" },
        { status: 401 },
      ),
    ]);
    const err = await googleOAuth
      .exchangeCode(fetchFn, CLIENT, "c", "v", "https://r")
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("Token endpoint error: invalid_client");
  });
});

describe("Google calendar discovery", () => {
  it("pages through the calendar list and marks only owned calendars writable", async () => {
    const fetchFn = queuedFetch([
      Response.json({
        items: [
          { id: "primary@example.com", summary: "Alice", primary: true, accessRole: "owner" },
        ],
        nextPageToken: "p2",
      }),
      Response.json({
        items: [
          { id: "fam", summary: "Family", summaryOverride: "Famiglia", accessRole: "writer" },
        ],
      }),
    ]);
    const cals = await listGoogleCalendars({ accessToken: "at", fetch: fetchFn });
    expect(cals.map((c) => [c.name, c.isPrimary, c.canWrite])).toEqual([
      ["Alice", true, true],
      ["Famiglia", false, false],
    ]);
    expect(new URL(fetchFn.calls[1]!.url).searchParams.get("pageToken")).toBe("p2");
  });

  it("maps 403 rateLimitExceeded to rate_limited", async () => {
    const fetchFn = queuedFetch([
      Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 }),
    ]);
    await expect(listGoogleCalendars({ accessToken: "at", fetch: fetchFn })).rejects.toMatchObject({
      category: "rate_limited",
    });
  });
});
