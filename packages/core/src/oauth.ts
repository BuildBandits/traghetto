import type { ProviderId } from "./model";
import { ProviderError } from "./provider";

export type AccessLevel = "read" | "readwrite";

export interface OAuthClientCredentials {
  clientId: string;
  clientSecret: string;
  /** Microsoft only: restrict sign-in to one directory (tenant GUID). Default: multi-tenant. */
  tenantId?: string;
}

export interface AuthorizationRequest {
  client: OAuthClientCredentials;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  access: AccessLevel;
}

export interface TokenSet {
  accessToken: string;
  /** Absolute expiry, epoch milliseconds. */
  accessExpiresAt: number;
  /** Present on the initial exchange; on refresh only when the provider rotates it. */
  refreshToken?: string;
  /** Scopes the provider reports as granted, space separated. */
  scope?: string;
  idToken?: string;
}

/** Stable account identity derived from a validated ID token. */
export interface ProviderIdentity {
  subject: string;
  email?: string;
  displayName?: string;
}

export interface OAuthAdapter {
  readonly id: ProviderId;
  scopesFor(access: AccessLevel): string[];
  authorizationUrl(req: AuthorizationRequest): string;
  exchangeCode(
    fetchFn: typeof fetch,
    client: OAuthClientCredentials,
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<TokenSet>;
  refresh(
    fetchFn: typeof fetch,
    client: OAuthClientCredentials,
    refreshToken: string,
  ): Promise<TokenSet>;
  /** Validates iss, aud, exp and nonce, then returns the identity. Throws on any mismatch. */
  identityFromIdToken(
    idToken: string,
    clientId: string,
    nonce: string,
    now: number,
  ): ProviderIdentity;
}

/** Thrown when a refresh token is no longer valid; the connection needs reauthentication. */
export class ReauthRequiredError extends ProviderError {
  constructor(message: string) {
    super("authentication_required", message, 400);
    this.name = "ReauthRequiredError";
  }
}

/**
 * POSTs a form to an OAuth token endpoint and normalizes the response.
 * Never includes the response body in errors: it may echo secrets.
 */
export async function requestToken(
  fetchFn: typeof fetch,
  endpoint: string,
  form: Record<string, string>,
  now: number,
): Promise<TokenSet> {
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (body.error === "invalid_grant") throw new ReauthRequiredError("Refresh token rejected");
    if (res.status === 429 || res.status >= 500) {
      throw new ProviderError(
        "provider_unavailable",
        `Token endpoint HTTP ${res.status}`,
        res.status,
      );
    }
    const code = typeof body.error === "string" ? body.error : "unknown_error";
    throw new ProviderError("authorization_denied", `Token endpoint error: ${code}`, res.status);
  }
  if (typeof body.access_token !== "string" || typeof body.expires_in !== "number") {
    throw new ProviderError("unexpected_error", "Token endpoint returned an unexpected payload");
  }
  return {
    accessToken: body.access_token,
    accessExpiresAt: now + body.expires_in * 1000,
    ...(typeof body.refresh_token === "string" && { refreshToken: body.refresh_token }),
    ...(typeof body.scope === "string" && { scope: body.scope }),
    ...(typeof body.id_token === "string" && { idToken: body.id_token }),
  };
}

/** Shared ID token checks. `issuerOk` handles provider-specific issuer formats. */
export function checkIdTokenClaims(
  claims: Record<string, unknown>,
  clientId: string,
  nonce: string,
  now: number,
  issuerOk: (iss: string, claims: Record<string, unknown>) => boolean,
): void {
  const fail = (what: string) => {
    throw new ProviderError("authorization_denied", `ID token ${what} check failed`);
  };
  if (typeof claims.iss !== "string" || !issuerOk(claims.iss, claims)) fail("issuer");
  const aud = claims.aud;
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) fail("audience");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) fail("expiry");
  if (claims.nonce !== nonce) fail("nonce");
  if (typeof claims.sub !== "string" || claims.sub === "") fail("subject");
}
