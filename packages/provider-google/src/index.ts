import {
  type AccessLevel,
  type Calendar,
  checkIdTokenClaims,
  type OAuthAdapter,
  type ProviderContext,
  ProviderError,
  providerErrorFromResponse,
  requestToken,
} from "@calendarbridge/core";
import { decodeJwtPayload } from "@calendarbridge/security";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

const SCOPE = "https://www.googleapis.com/auth/";
const BASE_SCOPES = ["openid", "email", "profile", `${SCOPE}calendar.calendarlist.readonly`];
const EVENT_SCOPE: Record<AccessLevel, string> = {
  read: `${SCOPE}calendar.events.readonly`,
  // Narrowest write scope: events on calendars the user owns.
  readwrite: `${SCOPE}calendar.events.owned`,
};

export const googleOAuth: OAuthAdapter = {
  id: "google",

  scopesFor(access) {
    return [...BASE_SCOPES, EVENT_SCOPE[access]];
  },

  authorizationUrl(req) {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: req.client.clientId,
      response_type: "code",
      redirect_uri: req.redirectUri,
      scope: this.scopesFor(req.access).join(" "),
      state: req.state,
      nonce: req.nonce,
      code_challenge: req.codeChallenge,
      code_challenge_method: "S256",
      access_type: "offline",
      include_granted_scopes: "true",
      // Forces a refresh token on reconnect and shows the account chooser.
      prompt: "consent select_account",
    }).toString();
    return url.toString();
  },

  exchangeCode(fetchFn, client, code, codeVerifier, redirectUri) {
    return requestToken(
      fetchFn,
      TOKEN_URL,
      {
        grant_type: "authorization_code",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      },
      Date.now(),
    );
  },

  refresh(fetchFn, client, refreshToken) {
    return requestToken(
      fetchFn,
      TOKEN_URL,
      {
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: refreshToken,
      },
      Date.now(),
    );
  },

  identityFromIdToken(idToken, clientId, nonce, now) {
    const claims = decodeJwtPayload(idToken);
    checkIdTokenClaims(claims, clientId, nonce, now, (iss) => ISSUERS.has(iss));
    return {
      subject: claims.sub as string,
      ...(typeof claims.email === "string" && { email: claims.email }),
      ...(typeof claims.name === "string" && { displayName: claims.name }),
    };
  },
};

/** Best-effort token revocation when a connection is removed. */
export async function revokeGoogleToken(fetchFn: typeof fetch, token: string): Promise<boolean> {
  const res = await fetchFn(REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  return res.ok;
}

interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole: "freeBusyReader" | "reader" | "writer" | "owner";
  timeZone?: string;
}

/** Lists calendars in the user's calendar list, following nextPageToken. */
export async function listGoogleCalendars(ctx: ProviderContext): Promise<Calendar[]> {
  const calendars: Calendar[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${CALENDAR_API}/users/me/calendarList`);
    url.searchParams.set("maxResults", "250");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
    if (!res.ok) throw await googleError(res, "Google calendar list");
    const body = (await res.json()) as {
      items?: GoogleCalendarListEntry[];
      nextPageToken?: string;
    };
    for (const c of body.items ?? []) {
      calendars.push({
        provider: "google",
        id: c.id,
        name: c.summaryOverride ?? c.summary,
        isPrimary: c.primary === true,
        // calendar.events.owned only allows writes to calendars the user owns.
        canWrite: c.accessRole === "owner",
        ...(c.timeZone && { timeZone: c.timeZone }),
      });
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return calendars;
}

/** Google reports rate limiting as 403 with a reason; map it to rate_limited. */
async function googleError(res: Response, what: string): Promise<ProviderError> {
  if (res.status === 403) {
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as {
      error?: { errors?: { reason?: string }[] };
    };
    const reason = body.error?.errors?.[0]?.reason;
    if (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded") {
      return new ProviderError("rate_limited", `${what} rate limited`, 403);
    }
  }
  return providerErrorFromResponse(res, what);
}
