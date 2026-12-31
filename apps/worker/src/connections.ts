import {
  type AccessLevel,
  type OAuthAdapter,
  type ProviderId,
  type SourceId,
  ProviderError,
  ReauthRequiredError,
} from "@traghetto/core";
import { googleOAuth, listGoogleCalendars, revokeGoogleToken } from "@traghetto/provider-google";
import { listMicrosoftCalendars, microsoftOAuth } from "@traghetto/provider-microsoft";
import { createPkcePair, randomToken, sha256Hex } from "@traghetto/security";
import type { CalendarSummary, ConnectionSummary } from "@traghetto/shared";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import * as z from "zod/mini";
import { currentSession, requireUser, SESSION_COOKIE } from "./auth";
import {
  type AppContext,
  type AppEnv,
  apiError,
  appOrigin,
  type Deps,
  parseBody,
  randomId,
} from "./context";
import { getOAuthClient, secretBox } from "./instance";

const OAUTH_TRANSACTION_TTL_MS = 10 * 60 * 1000;
const REFRESH_LEASE_MS = 30 * 1000;
const ACCESS_TOKEN_SKEW_MS = 60 * 1000;

export const adapters: Record<ProviderId, OAuthAdapter> = {
  microsoft: microsoftOAuth,
  google: googleOAuth,
};

const listCalendarsFor = { microsoft: listMicrosoftCalendars, google: listGoogleCalendars };

const ProviderParam = z.enum(["microsoft", "google"]);

export function redirectUri(c: AppContext, provider: ProviderId): string {
  return `${appOrigin(c)}/api/v1/oauth/${provider}/callback`;
}

const tokenAad = (connectionId: string) => `oauth_tokens:${connectionId}`;

/** Scope names compared without the Microsoft Graph resource prefix. */
const normalizeScope = (s: string) =>
  s.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();

function missingScopes(required: string[], granted: string | undefined): string[] {
  // Without a scope field the provider granted exactly what was requested (RFC 6749 5.1).
  if (granted === undefined) return [];
  const have = new Set(granted.split(" ").map(normalizeScope));
  // Only calendar scopes matter: providers echo identity scopes in different forms
  // (Google returns userinfo.* URLs), and users can untick calendar boxes on Google's consent page.
  return required.filter((s) => /calendar/i.test(s) && !have.has(normalizeScope(s)));
}

function accountsRedirect(c: AppContext, params: Record<string, string>) {
  return c.redirect(`${appOrigin(c)}/accounts?${new URLSearchParams(params)}`, 302);
}

/** Authenticated routes under /api/v1/connections. */
export const connectionRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, kind AS provider, display_name, email, access, status, created_at
         FROM connections WHERE user_id = ? ORDER BY created_at`,
    )
      .bind(c.var.userId)
      .all<{
        id: string;
        provider: SourceId;
        display_name: string | null;
        email: string | null;
        access: AccessLevel;
        status: ConnectionSummary["status"];
        created_at: number;
      }>();
    return c.json<ConnectionSummary[]>(
      results.map((r) => ({
        id: r.id,
        provider: r.provider,
        displayName: r.display_name,
        email: r.email,
        access: r.access,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    );
  })
  .post("/:provider/authorize", async (c) => {
    const provider = ProviderParam.safeParse(c.req.param("provider"));
    if (!provider.success) return apiError(c, 404, "not_found", "Unknown provider");
    const body = await parseBody(c, z.object({ access: z.enum(["read", "readwrite"]) }));
    if (!body) return apiError(c, 400, "invalid_request", "access must be read or readwrite");

    const resolved = await getOAuthClient(c.env, provider.data);
    if (!resolved) {
      return apiError(c, 409, "instance_not_configured", "OAuth client is not set up yet");
    }
    const now = c.var.deps.now();
    const state = randomToken(32);
    const nonce = randomToken(16);
    const pkce = await createPkcePair();
    const redirect = redirectUri(c, provider.data);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM oauth_transactions WHERE expires_at < ?").bind(now),
      c.env.DB.prepare(
        `INSERT INTO oauth_transactions
           (state_hash, user_id, provider, access, code_verifier, nonce, redirect_uri, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        await sha256Hex(state),
        c.var.userId,
        provider.data,
        body.access,
        pkce.verifier,
        nonce,
        redirect,
        now,
        now + OAUTH_TRANSACTION_TTL_MS,
      ),
    ]);
    const authorizationUrl = adapters[provider.data].authorizationUrl({
      client: resolved.client,
      redirectUri: redirect,
      state,
      nonce,
      codeChallenge: pkce.challenge,
      access: body.access,
    });
    return c.json({ authorizationUrl });
  })
  .delete("/:id", async (c) => {
    const conn = await c.env.DB.prepare(
      "SELECT id, kind AS provider FROM connections WHERE id = ? AND user_id = ?",
    )
      .bind(c.req.param("id"), c.var.userId)
      .first<{ id: string; provider: SourceId }>();
    if (!conn) return apiError(c, 404, "not_found", "Connection not found");
    await removeConnection(c.env, c.var.deps, c.var.userId, conn);
    return c.body(null, 204);
  })
  // Read-only pauses the profiles that write here. Write access needs write scopes already granted
  // (any connection made with write access); otherwise 409 and the client starts a new sign-in.
  .post("/:id/access", async (c) => {
    const body = await parseBody(c, z.object({ access: z.enum(["read", "readwrite"]) }));
    if (!body) return apiError(c, 400, "invalid_request", "access must be read or readwrite");
    const id = c.req.param("id");
    const conn = await c.env.DB.prepare(
      "SELECT kind AS provider, granted_scopes FROM connections WHERE id = ? AND user_id = ?",
    )
      .bind(id, c.var.userId)
      .first<{ provider: SourceId; granted_scopes: string }>();
    if (!conn) return apiError(c, 404, "not_found", "Connection not found");
    if (conn.provider === "ics") {
      return apiError(c, 400, "invalid_request", "A calendar link is always read-only");
    }
    if (
      body.access === "readwrite" &&
      missingScopes(adapters[conn.provider].scopesFor("readwrite"), conn.granted_scopes).length > 0
    ) {
      return apiError(
        c,
        409,
        "authorization_denied",
        "Sign in to the account to grant write access",
      );
    }
    const now = c.var.deps.now();
    await c.env.DB.prepare("UPDATE connections SET access = ?, updated_at = ? WHERE id = ?")
      .bind(body.access, now, id)
      .run();
    if (body.access === "read") await pauseWritersThrough(c.env, c.var.userId, id, now);
    return c.body(null, 204);
  })
  .get("/:id/calendars", async (c) => {
    const conn = await c.env.DB.prepare(
      "SELECT id, kind AS provider, status, display_name FROM connections WHERE id = ? AND user_id = ?",
    )
      .bind(c.req.param("id"), c.var.userId)
      .first<{ id: string; provider: SourceId; status: string; display_name: string | null }>();
    if (!conn) return apiError(c, 404, "not_found", "Connection not found");
    if (conn.provider === "ics") {
      // The connection is the calendar.
      return c.json<CalendarSummary[]>([
        {
          provider: "ics",
          id: conn.id,
          name: conn.display_name ?? "",
          isPrimary: true,
          canWrite: false,
        },
      ]);
    }
    if (conn.status !== "active") {
      return apiError(c, 409, "authentication_required", "Reconnect this account first");
    }
    try {
      const accessToken = await getAccessToken(c.env, c.var.deps, conn.id, conn.provider);
      const calendars = await listCalendarsFor[conn.provider]({
        accessToken,
        fetch: c.var.deps.fetch,
      });
      return c.json(calendars);
    } catch (err) {
      return providerFailure(c, err, conn.id);
    }
  });

/** OAuth redirect target. Not under requireUser: it redirects to the UI instead of returning 401. */
export const oauthCallbackRoutes = new Hono<AppEnv>().get("/:provider/callback", async (c) => {
  const provider = ProviderParam.safeParse(c.req.param("provider"));
  if (!provider.success) return apiError(c, 404, "not_found", "Unknown provider");
  const fail = (category: string, detail?: string) => {
    console.warn(
      JSON.stringify({ event: "oauth_callback_failed", provider: provider.data, category, detail }),
    );
    return accountsRedirect(c, { oauth_error: category, ...(detail && { detail }) });
  };

  const { state, code, error, error_description: description } = c.req.query();
  if (error) {
    // Keep only well-formed codes (OAuth error + Microsoft AADSTS code); never echo free text.
    const oauthCode = /^[a-z_]{1,64}$/.test(error) ? error : "unknown";
    const aadsts = /\b(AADSTS\d{4,8})\b/.exec(description ?? "")?.[1];
    const detail = aadsts ? `${oauthCode} ${aadsts}` : oauthCode;
    return fail(error === "access_denied" ? "authorization_denied" : "provider_error", detail);
  }
  if (!state || !code) return fail("invalid_request");

  const now = c.var.deps.now();
  const session = await currentSession(c.env, getCookie(c, SESSION_COOKIE), now);
  if (!session) return fail("authentication_required");

  // Single use: consume the transaction atomically, bound to provider and signed-in user.
  const tx = await c.env.DB.prepare(
    `UPDATE oauth_transactions SET consumed_at = ?1
      WHERE state_hash = ?2 AND provider = ?3 AND consumed_at IS NULL AND expires_at > ?1
      RETURNING user_id, access, code_verifier, nonce, redirect_uri`,
  )
    .bind(now, await sha256Hex(state), provider.data)
    .first<{
      user_id: string;
      access: AccessLevel;
      code_verifier: string;
      nonce: string;
      redirect_uri: string;
    }>();
  if (!tx || tx.user_id !== session.userId) return fail("invalid_state");

  const resolved = await getOAuthClient(c.env, provider.data);
  if (!resolved) return fail("instance_not_configured");
  const adapter = adapters[provider.data];

  try {
    const tokens = await adapter.exchangeCode(
      c.var.deps.fetch,
      resolved.client,
      code,
      tx.code_verifier,
      tx.redirect_uri,
    );
    if (!tokens.idToken || !tokens.refreshToken) return fail("unexpected_error");
    const identity = adapter.identityFromIdToken(
      tokens.idToken,
      resolved.client.clientId,
      tx.nonce,
      now,
    );
    const missing = missingScopes(adapter.scopesFor(tx.access), tokens.scope);
    if (missing.length > 0) return fail("missing_permissions");

    const existing = await c.env.DB.prepare(
      "SELECT id FROM connections WHERE user_id = ? AND provider = ? AND provider_subject = ?",
    )
      .bind(session.userId, provider.data, identity.subject)
      .first<{ id: string }>();
    const connectionId = existing?.id ?? randomId();
    const box = await secretBox(c.env);
    const aad = tokenAad(connectionId);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO connections
           (id, user_id, provider, provider_subject, display_name, email, access, granted_scopes,
            status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?9)
         ON CONFLICT (user_id, provider, provider_subject) DO UPDATE SET
           display_name = excluded.display_name, email = excluded.email, access = excluded.access,
           granted_scopes = excluded.granted_scopes, status = 'active', updated_at = excluded.updated_at`,
      ).bind(
        connectionId,
        session.userId,
        provider.data,
        identity.subject,
        identity.displayName ?? null,
        identity.email ?? null,
        tx.access,
        tokens.scope ?? adapter.scopesFor(tx.access).join(" "),
        now,
      ),
      c.env.DB.prepare(
        `INSERT INTO oauth_tokens (connection_id, refresh_token, access_token, access_expires_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (connection_id) DO UPDATE SET
           refresh_token = excluded.refresh_token, access_token = excluded.access_token,
           access_expires_at = excluded.access_expires_at, refresh_lease_owner = NULL,
           refresh_lease_expires_at = NULL, updated_at = excluded.updated_at`,
      ).bind(
        connectionId,
        await box.encrypt(tokens.refreshToken, "oauth-token", aad),
        await box.encrypt(tokens.accessToken, "oauth-token", aad),
        tokens.accessExpiresAt,
        now,
      ),
    ]);
    if (tx.access === "read") await pauseWritersThrough(c.env, session.userId, connectionId, now);
    // Profiles waiting for this account to reconnect can run again.
    await c.env.DB.prepare(
      `UPDATE sync_profiles SET health_status = 'unknown', health_reason = NULL, updated_at = ?1
        WHERE user_id = ?2 AND health_status = 'reauth_required'
          AND (a_connection_id = ?3 OR b_connection_id = ?3)`,
    )
      .bind(now, session.userId, connectionId)
      .run();
    return accountsRedirect(c, { connected: provider.data });
  } catch (err) {
    return fail(err instanceof ProviderError ? err.category : "unexpected_error");
  }
});

/**
 * Returns a valid access token, refreshing it under a D1 lease so concurrent invocations
 * never refresh the same connection at once (ADR 0004).
 */
export async function getAccessToken(
  env: Env,
  deps: Deps,
  connectionId: string,
  provider: ProviderId,
): Promise<string> {
  const now = deps.now();
  const box = await secretBox(env);
  const aad = tokenAad(connectionId);
  const row = await env.DB.prepare(
    "SELECT refresh_token, access_token, access_expires_at FROM oauth_tokens WHERE connection_id = ?",
  )
    .bind(connectionId)
    .first<{
      refresh_token: string;
      access_token: string | null;
      access_expires_at: number | null;
    }>();
  if (!row) throw new ReauthRequiredError("No tokens stored");
  if (row.access_token && (row.access_expires_at ?? 0) > now + ACCESS_TOKEN_SKEW_MS) {
    return box.decrypt(row.access_token, "oauth-token", aad);
  }

  const owner = randomId();
  const leased = await env.DB.prepare(
    `UPDATE oauth_tokens SET refresh_lease_owner = ?1, refresh_lease_expires_at = ?2
      WHERE connection_id = ?3 AND (refresh_lease_expires_at IS NULL OR refresh_lease_expires_at < ?4)
      RETURNING refresh_token, access_token, access_expires_at`,
  )
    .bind(owner, now + REFRESH_LEASE_MS, connectionId, now)
    .first<typeof row>();
  if (!leased) {
    throw new ProviderError(
      "provider_unavailable",
      "Token refresh already in progress; retry shortly",
    );
  }

  if (leased.access_token && (leased.access_expires_at ?? 0) > now + ACCESS_TOKEN_SKEW_MS) {
    // Another invocation refreshed meanwhile: use its token and free the lease.
    await env.DB.prepare(
      "UPDATE oauth_tokens SET refresh_lease_owner = NULL, refresh_lease_expires_at = NULL WHERE connection_id = ? AND refresh_lease_owner = ?",
    )
      .bind(connectionId, owner)
      .run();
    return box.decrypt(leased.access_token, "oauth-token", aad);
  }
  const resolved = await getOAuthClient(env, provider);
  if (!resolved) throw new ProviderError("authorization_denied", "OAuth client is not set up");
  try {
    const refreshToken = await box.decrypt(leased.refresh_token, "oauth-token", aad);
    const tokens = await adapters[provider].refresh(deps.fetch, resolved.client, refreshToken);
    await env.DB.prepare(
      `UPDATE oauth_tokens SET access_token = ?1, access_expires_at = ?2,
         refresh_token = COALESCE(?3, refresh_token), refresh_lease_owner = NULL,
         refresh_lease_expires_at = NULL, updated_at = ?4
       WHERE connection_id = ?5 AND refresh_lease_owner = ?6`,
    )
      .bind(
        await box.encrypt(tokens.accessToken, "oauth-token", aad),
        tokens.accessExpiresAt,
        tokens.refreshToken ? await box.encrypt(tokens.refreshToken, "oauth-token", aad) : null,
        now,
        connectionId,
        owner,
      )
      .run();
    return tokens.accessToken;
  } catch (err) {
    await env.DB.prepare(
      `UPDATE oauth_tokens SET refresh_lease_owner = NULL, refresh_lease_expires_at = NULL
        WHERE connection_id = ? AND refresh_lease_owner = ?`,
    )
      .bind(connectionId, owner)
      .run();
    if (err instanceof ReauthRequiredError) {
      await env.DB.prepare(
        "UPDATE connections SET status = 'reauth_required', updated_at = ? WHERE id = ?",
      )
        .bind(now, connectionId)
        .run();
    }
    throw err;
  }
}

async function providerFailure(c: AppContext, err: unknown, connectionId: string) {
  if (err instanceof ProviderError) {
    if (err.category === "authentication_required") {
      await c.env.DB.prepare(
        "UPDATE connections SET status = 'reauth_required', updated_at = ? WHERE id = ?",
      )
        .bind(c.var.deps.now(), connectionId)
        .run();
      return apiError(c, 409, "authentication_required", "Reconnect this account");
    }
    console.warn(
      JSON.stringify({ event: "provider_call_failed", category: err.category, status: err.status }),
    );
    const status =
      err.category === "rate_limited" ? 429 : err.category === "authorization_denied" ? 403 : 502;
    return apiError(c, status, err.category, "The provider request failed");
  }
  throw err;
}

/**
 * Revokes a connection's Google grant (best effort) and deletes it. Tokens, profiles using it and
 * their mappings go with it (ON DELETE CASCADE). External calendar events are never touched.
 */
export async function removeConnection(
  env: Env,
  deps: Deps,
  userId: string,
  conn: { id: string; provider: SourceId },
): Promise<void> {
  const shared = await env.DB.prepare(
    `SELECT 1 FROM connections c JOIN connections o ON o.provider = c.provider
       AND o.provider_subject = c.provider_subject AND o.id <> c.id WHERE c.id = ?`,
  )
    .bind(conn.id)
    .first();
  // Google revokes the whole grant of this app: skip it while another user still relies on it.
  if (conn.provider === "google" && !shared) {
    try {
      const row = await env.DB.prepare(
        "SELECT refresh_token FROM oauth_tokens WHERE connection_id = ?",
      )
        .bind(conn.id)
        .first<{ refresh_token: string }>();
      if (row) {
        const box = await secretBox(env);
        const token = await box.decrypt(row.refresh_token, "oauth-token", tokenAad(conn.id));
        await revokeGoogleToken(deps.fetch, token);
      }
    } catch {
      console.warn(JSON.stringify({ event: "google_revoke_failed", connectionId: conn.id }));
    }
  }
  await env.DB.prepare("DELETE FROM connections WHERE id = ? AND user_id = ?")
    .bind(conn.id, userId)
    .run();
}

/** A read-only account: profiles that write through it stop until it has write access again. */
async function pauseWritersThrough(
  env: AppEnv["Bindings"],
  userId: string,
  connectionId: string,
  now: number,
): Promise<void> {
  await env.DB.prepare(
    `UPDATE sync_profiles SET enabled = 0, health_status = 'paused', health_reason = 'read_only',
       updated_at = ?1
      WHERE user_id = ?2 AND (b_connection_id = ?3
        OR (direction = 'bidirectional' AND a_connection_id = ?3))`,
  )
    .bind(now, userId, connectionId)
    .run();
}
