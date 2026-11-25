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

// Default: multi-tenant endpoint (work and school accounts plus personal Microsoft accounts).
// With a tenant ID, the single-tenant endpoint is used and only that directory can sign in.
const authority = (tenantId?: string) =>
  `https://login.microsoftonline.com/${tenantId ?? "common"}/oauth2/v2.0`;
const GRAPH = "https://graph.microsoft.com/v1.0";
const ISSUER = /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/;

const BASE_SCOPES = ["openid", "profile", "offline_access"];
const CALENDAR_SCOPE: Record<AccessLevel, string> = {
  read: "https://graph.microsoft.com/Calendars.Read",
  readwrite: "https://graph.microsoft.com/Calendars.ReadWrite",
};

export const microsoftOAuth: OAuthAdapter = {
  id: "microsoft",

  scopesFor(access) {
    return [...BASE_SCOPES, CALENDAR_SCOPE[access]];
  },

  authorizationUrl(req) {
    const url = new URL(`${authority(req.client.tenantId)}/authorize`);
    url.search = new URLSearchParams({
      client_id: req.client.clientId,
      response_type: "code",
      response_mode: "query",
      redirect_uri: req.redirectUri,
      scope: this.scopesFor(req.access).join(" "),
      state: req.state,
      nonce: req.nonce,
      code_challenge: req.codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return url.toString();
  },

  exchangeCode(fetchFn, client, code, codeVerifier, redirectUri) {
    return requestToken(
      fetchFn,
      `${authority(client.tenantId)}/token`,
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

  // Microsoft rotates refresh tokens: the caller must persist the returned one.
  refresh(fetchFn, client, refreshToken) {
    return requestToken(
      fetchFn,
      `${authority(client.tenantId)}/token`,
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
    // The v2.0 issuer embeds the tenant id, which must match the token's tid claim.
    checkIdTokenClaims(claims, clientId, nonce, now, (iss, c) => {
      const m = ISSUER.exec(iss);
      return m !== null && m[1] === c.tid;
    });
    if (typeof claims.oid !== "string" || typeof claims.tid !== "string") {
      throw new ProviderError("authorization_denied", "ID token lacks tenant or object id");
    }
    const email =
      typeof claims.email === "string"
        ? claims.email
        : typeof claims.preferred_username === "string"
          ? claims.preferred_username
          : undefined;
    return {
      subject: `${claims.tid}:${claims.oid}`,
      ...(email && { email }),
      ...(typeof claims.name === "string" && { displayName: claims.name }),
    };
  },
};

interface GraphCalendar {
  id: string;
  name: string;
  canEdit?: boolean;
  isDefaultCalendar?: boolean;
}

/** Lists the signed-in user's calendars, following @odata.nextLink pages. */
export async function listMicrosoftCalendars(ctx: ProviderContext): Promise<Calendar[]> {
  const calendars: Calendar[] = [];
  let url: string | undefined =
    `${GRAPH}/me/calendars?$select=id,name,canEdit,isDefaultCalendar&$top=100`;
  while (url) {
    // Only follow continuation links that stay on the Graph host (SSRF guard).
    if (!url.startsWith(`${GRAPH}/`)) {
      throw new ProviderError("unexpected_error", "Unexpected Graph continuation URL");
    }
    const res = await ctx.fetch(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
    if (!res.ok) throw providerErrorFromResponse(res, "Microsoft calendar list");
    const body = (await res.json()) as { value: GraphCalendar[]; "@odata.nextLink"?: string };
    for (const c of body.value) {
      calendars.push({
        provider: "microsoft",
        id: c.id,
        name: c.name,
        isPrimary: c.isDefaultCalendar === true,
        canWrite: c.canEdit === true,
      });
    }
    url = body["@odata.nextLink"];
  }
  return calendars;
}
