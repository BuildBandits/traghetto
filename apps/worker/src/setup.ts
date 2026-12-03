import type { ProviderId } from "@calendarbridge/core";
import type { OAuthSetupStatus } from "@calendarbridge/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireOwner, requireRecentSignIn, requireUser } from "./auth";
import { type AppEnv, apiError, parseBody } from "./context";
import { redirectUri } from "./connections";
import { deleteOAuthClient, getOAuthClient, saveOAuthClient } from "./instance";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const guid = z.string().check(z.trim(), z.regex(GUID));
// Empty secret on update = keep the stored one (lets users change only the tenant or client ID).
const secret = z.union([
  z.string().check(z.trim(), z.minLength(8), z.maxLength(512), z.regex(/^\S+$/)),
  z.literal(""),
]);

// Format checks catch copy-paste mistakes (e.g. pasting the secret ID instead of the value).
const ClientBody = {
  microsoft: z.object({
    clientId: guid,
    clientSecret: secret,
    // Directory (tenant) ID for single-tenant registrations; empty means multi-tenant.
    tenantId: z.optional(z.union([guid, z.literal("")])),
  }),
  google: z.object({
    clientId: z
      .string()
      .check(z.trim(), z.regex(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/)),
    clientSecret: secret,
  }),
} satisfies Record<ProviderId, z.ZodMiniType>;

const ProviderParam = z.enum(["microsoft", "google"]);

/** Setup wizard API (ADR 0005). Client secrets are write-only. */
export const setupRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/oauth-clients", async (c) => {
    const status = {} as OAuthSetupStatus;
    for (const provider of ["microsoft", "google"] as const) {
      const resolved = await getOAuthClient(c.env, provider);
      status[provider] = {
        configured: resolved !== null,
        source: resolved?.source ?? null,
        clientId: resolved?.client.clientId ?? null,
        tenantId: resolved?.client.tenantId ?? null,
        redirectUri: redirectUri(c, provider),
      };
    }
    return c.json(status);
  })
  .put("/oauth-clients/:provider", requireOwner, requireRecentSignIn, async (c) => {
    const provider = ProviderParam.safeParse(c.req.param("provider"));
    if (!provider.success) return apiError(c, 404, "not_found", "Unknown provider");
    const existing = await getOAuthClient(c.env, provider.data);
    if (existing?.source === "environment") {
      return apiError(c, 409, "invalid_request", "Configured through environment secrets");
    }
    const body = await parseBody(c, ClientBody[provider.data]);
    if (!body) {
      return apiError(c, 400, "invalid_request", "Client ID or client secret has the wrong format");
    }
    const { tenantId, clientId, clientSecret } = body as typeof body & { tenantId?: string };
    const secretToStore = clientSecret || existing?.client.clientSecret;
    if (!secretToStore) return apiError(c, 400, "invalid_request", "Client secret required");
    await saveOAuthClient(
      c.env,
      provider.data,
      { clientId, clientSecret: secretToStore, ...(tenantId && { tenantId }) },
      c.var.deps.now(),
    );
    return c.body(null, 204);
  })
  .delete("/oauth-clients/:provider", requireOwner, requireRecentSignIn, async (c) => {
    const provider = ProviderParam.safeParse(c.req.param("provider"));
    if (!provider.success) return apiError(c, 404, "not_found", "Unknown provider");
    await deleteOAuthClient(c.env, provider.data);
    return c.body(null, 204);
  });
