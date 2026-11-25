import { randomToken, secretEquals, sha256Hex } from "@calendarbridge/security";
import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as z from "zod/mini";
import { type AppEnv, apiError, appOrigin, parseBody, randomId } from "./context";
import { secretsStatus } from "./instance";

export const SESSION_COOKIE = "__Host-cb_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

/**
 * CSRF guard (ADR 0006): state-changing requests must come from this installation's origin.
 * SameSite=Lax cookies are the first layer; this is the second.
 */
export const requireSameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    if (c.req.header("Origin") !== appOrigin(c)) {
      return apiError(c, 403, "authorization_denied", "Cross-origin request refused");
    }
  }
  await next();
};

/** Loads the session from the cookie; responds 401 when absent, expired or revoked. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await currentSession(c.env, getCookie(c, SESSION_COOKIE), c.var.deps.now());
  if (!session) return apiError(c, 401, "authentication_required", "Sign in required");
  c.set("userId", session.userId);
  c.set("sessionHash", session.hash);
  await next();
};

export async function currentSession(
  env: Env,
  token: string | undefined,
  now: number,
): Promise<{ userId: string; hash: string } | null> {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.deleted_at IS NULL`,
  )
    .bind(hash, now)
    .first<{ user_id: string }>();
  return row ? { userId: row.user_id, hash } : null;
}

async function ownerUserId(env: Env, now: number): Promise<string> {
  const existing = await env.DB.prepare(
    "SELECT value FROM instance_settings WHERE key = 'owner_user_id'",
  ).first<{ value: string }>();
  if (existing) return existing.value;
  const id = randomId();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?1, ?2, ?2)").bind(
      id,
      now,
    ),
    env.DB.prepare(
      "INSERT INTO instance_settings (key, value, updated_at) VALUES ('owner_user_id', ?1, ?2)",
    ).bind(id, now),
  ]);
  return id;
}

/** Returns true when the client is currently locked out. */
async function isLockedOut(env: Env, clientHash: string, now: number): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT window_start, failures FROM login_attempts WHERE client_hash = ?",
  )
    .bind(clientHash)
    .first<{ window_start: number; failures: number }>();
  return !!row && row.window_start > now - LOGIN_WINDOW_MS && row.failures >= LOGIN_MAX_FAILURES;
}

async function recordFailure(env: Env, clientHash: string, now: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO login_attempts (client_hash, window_start, failures) VALUES (?1, ?2, 1)
     ON CONFLICT (client_hash) DO UPDATE SET
       failures = CASE WHEN window_start > ?3 THEN failures + 1 ELSE 1 END,
       window_start = CASE WHEN window_start > ?3 THEN window_start ELSE ?2 END`,
  )
    .bind(clientHash, now, now - LOGIN_WINDOW_MS)
    .run();
}

const LoginBody = z.object({ password: z.string().check(z.minLength(1), z.maxLength(1024)) });

export const authRoutes = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const now = c.var.deps.now();
    if (!secretsStatus(c.env).adminPassword || !secretsStatus(c.env).encryptionKey) {
      return apiError(c, 503, "instance_not_configured", "Required secrets are not configured");
    }
    const body = await parseBody(c, LoginBody);
    if (!body) return apiError(c, 400, "invalid_request", "Password required");

    const clientHash = await sha256Hex(c.req.header("CF-Connecting-IP") ?? "unknown");
    if (await isLockedOut(c.env, clientHash, now)) {
      return apiError(c, 429, "rate_limited", "Too many failed attempts. Try again later.");
    }
    if (!(await secretEquals(body.password, c.env.ADMIN_PASSWORD!))) {
      await recordFailure(c.env, clientHash, now);
      return apiError(c, 401, "authentication_required", "Wrong password");
    }
    await c.env.DB.prepare("DELETE FROM login_attempts WHERE client_hash = ?")
      .bind(clientHash)
      .run();

    const userId = await ownerUserId(c.env, now);
    const token = randomToken(32);
    await c.env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    )
      .bind(await sha256Hex(token), userId, now, now + SESSION_TTL_MS)
      .run();
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_TTL_MS / 1000,
    });
    return c.body(null, 204);
  })
  .post("/logout", requireUser, async (c) => {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?")
      .bind(c.var.deps.now(), c.var.sessionHash)
      .run();
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  });
