import type { ApiError, HealthResponse, InstanceStatus } from "@traghetto/shared";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import pkg from "../package.json";
import {
  authRoutes,
  currentSession,
  passwordSignInEnabled,
  requireSameOrigin,
  SESSION_COOKIE,
} from "./auth";
import { type AppEnv, apiError, type Deps } from "./context";
import { icsRoutes } from "./ics/routes";
import { connectionRoutes, oauthCallbackRoutes } from "./connections";
import { secretsStatus } from "./instance";
import { mfaRoutes } from "./mfa";
import { invitationRoutes, meRoutes, peopleRoutes } from "./users";
import { passkeyRoutes } from "./passkeys";
import { settingsRoutes } from "./settings";
import { mailChannelRoutes } from "./mail/channel";
import { dataRoutes } from "./data";
import { reportRoutes } from "./report/routes";
import { setupRoutes } from "./setup";
import { conflictRoutes, profileRoutes, syncRunRoutes } from "./sync/routes";

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>().basePath("/api");

  app.use(secureHeaders());
  app.use(async (c, next) => {
    c.set("deps", deps);
    await next();
    // Personal instances stay out of search results (a courtesy signal, not protection).
    c.header("X-Robots-Tag", "noindex, nofollow");
  });
  app.use("/v1/*", requireSameOrigin);
  app.use("/v1/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  // Public health check: no secrets, bindings or infrastructure details.
  app.get("/health", (c) => c.json<HealthResponse>({ status: "ok", version: pkg.version }));

  // Public: tells the UI whether to show the sign-in form or setup instructions.
  app.get("/v1/status", async (c) => {
    const session = await currentSession(c.env, getCookie(c, SESSION_COOKIE), deps.now()).catch(
      () => null,
    );
    return c.json<InstanceStatus>({
      version: pkg.version,
      secrets: secretsStatus(c.env),
      signedIn: session?.scope === "full",
      enrollmentRequired: session?.scope === "enroll",
      passwordSignIn: await passwordSignInEnabled(c.env).catch(() => true),
    });
  });

  app.route("/v1/auth", authRoutes);
  app.route("/v1/auth", mfaRoutes);
  app.route("/v1/auth", passkeyRoutes);
  app.route("/v1/me", meRoutes);
  app.route("/v1/people", peopleRoutes);
  app.route("/v1/invitations", invitationRoutes);
  app.route("/v1/setup", setupRoutes);
  app.route("/v1/connections", icsRoutes);
  app.route("/v1/connections", connectionRoutes);
  app.route("/v1/oauth", oauthCallbackRoutes);
  app.route("/v1/sync-profiles", profileRoutes);
  // Not "/activity": tracker-blocking extensions block URLs ending in /v1/activity.
  app.route("/v1/sync-runs", syncRunRoutes);
  app.route("/v1/conflicts", conflictRoutes);
  app.route("/v1/settings", settingsRoutes);
  app.route("/v1/mail-channel", mailChannelRoutes);
  app.route("/v1/data", dataRoutes);
  app.route("/v1/report", reportRoutes);

  app.notFound((c) => apiError(c, 404, "not_found", "Not found"));

  app.onError((err, c) => {
    // Message only: never log request bodies, tokens or secrets.
    console.error(JSON.stringify({ event: "unhandled_error", message: err.message }));
    return c.json<ApiError>(
      { error: { category: "unexpected_error", message: "Unexpected error" } },
      500,
    );
  });

  return app;
}
