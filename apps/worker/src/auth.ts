import { randomToken, secretEquals, sha256Hex } from "@calendarbridge/security";
import type { LoginResponse } from "@calendarbridge/shared";
import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as z from "zod/mini";
import { type AppContext, type AppEnv, apiError, appOrigin, parseBody, randomId } from "./context";
import { secretsStatus } from "./instance";

export const SESSION_COOKIE = "__Host-cb_session";
/** Holds only the random id of a half-finished password sign-in (ADR 0011). */
export const PENDING_COOKIE = "__Host-cb_pending";
export const PENDING_TTL_MS = 5 * 60 * 1000;
/** Changing sign-in methods needs a session younger than this (ADR 0011). */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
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

function sessionMiddleware(allowEnroll: boolean): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const session = await currentSession(c.env, getCookie(c, SESSION_COOKIE), c.var.deps.now());
    if (!session || (session.scope === "enroll" && !allowEnroll)) {
      return apiError(c, 401, "authentication_required", "Sign in required");
    }
    c.set("userId", session.userId);
    c.set("sessionHash", session.hash);
    c.set("sessionCreatedAt", session.createdAt);
    const now = c.var.deps.now();
    if ((session.lastSeenAt ?? 0) < now - LAST_SEEN_REFRESH_MS) {
      const d = clientDetails(c);
      await c.env.DB.prepare(
        `UPDATE sessions SET last_seen_at = ?, user_agent = ?, ip = ?, country = ?, city = ?
          WHERE token_hash = ?`,
      )
        .bind(now, d.userAgent, d.ip, d.country, d.city, session.hash)
        .run();
    }
    await next();
  };
}

/** Loads a full session from the cookie; responds 401 when absent, expired, revoked or enroll-only. */
export const requireUser = sessionMiddleware(false);

/**
 * Also accepts the enroll-only session of a password sign-in that has no second factor yet.
 * Only for the routes that set up the first factor (ADR 0011).
 */
export const requireUserOrEnrolling = sessionMiddleware(true);

/** After enrolling the first factor, the enroll-only session becomes a full one. */
export async function completeEnrollment(c: AppContext): Promise<void> {
  await c.env.DB.prepare(
    "UPDATE sessions SET scope = 'full', expires_at = ? WHERE token_hash = ? AND scope = 'enroll'",
  )
    .bind(c.var.deps.now() + SESSION_TTL_MS, c.var.sessionHash)
    .run();
}

/**
 * Confirms it is still the user (passkey or code) without signing out: restarts the
 * RECENT_SIGN_IN_MS window, which is measured from the session's created_at.
 */
export async function markReauthenticated(c: AppContext): Promise<void> {
  await c.env.DB.prepare("UPDATE sessions SET created_at = ? WHERE token_hash = ?")
    .bind(c.var.deps.now(), c.var.sessionHash)
    .run();
}

/** After requireUser: only the owner (the person holding ADMIN_PASSWORD). */
export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!(await isOwner(c.env, c.var.userId))) {
    return apiError(c, 403, "authorization_denied", "Only the owner can do this");
  }
  await next();
};

/** After requireUser: refuses sessions older than RECENT_SIGN_IN_MS. */
export const requireRecentSignIn: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.sessionCreatedAt < c.var.deps.now() - RECENT_SIGN_IN_MS) {
    return apiError(c, 403, "reauthentication_required", "Sign in again to change this");
  }
  await next();
};

export async function currentSession(
  env: Env,
  token: string | undefined,
  now: number,
): Promise<{
  userId: string;
  hash: string;
  createdAt: number;
  scope: "full" | "enroll";
  lastSeenAt: number | null;
} | null> {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.user_id, s.created_at, s.scope, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.deleted_at IS NULL`,
  )
    .bind(hash, now)
    .first<{
      user_id: string;
      created_at: number;
      scope: "full" | "enroll";
      last_seen_at: number | null;
    }>();
  return row
    ? {
        userId: row.user_id,
        hash,
        createdAt: row.created_at,
        scope: row.scope,
        lastSeenAt: row.last_seen_at,
      }
    : null;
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

/**
 * Counts a sign-in attempt before it is checked, in one statement, so parallel requests cannot
 * all slip under the limit. False when the client is over the limit. A success clears the count.
 */
export async function allowAttempt(env: Env, clientHash: string, now: number): Promise<boolean> {
  const row = await env.DB.prepare(
    `INSERT INTO login_attempts (client_hash, window_start, failures) VALUES (?1, ?2, 1)
     ON CONFLICT (client_hash) DO UPDATE SET
       failures = CASE WHEN window_start > ?3 THEN failures + 1 ELSE 1 END,
       window_start = CASE WHEN window_start > ?3 THEN window_start ELSE ?2 END
     RETURNING failures`,
  )
    .bind(clientHash, now, now - LOGIN_WINDOW_MS)
    .first<{ failures: number }>();
  return (row?.failures ?? 1) <= LOGIN_MAX_FAILURES;
}

export async function clearFailures(env: Env, client: string): Promise<void> {
  await env.DB.prepare("DELETE FROM login_attempts WHERE client_hash = ?").bind(client).run();
}

/**
 * Failure counter key for a client. Password sign-in (with its second step) uses the bare address;
 * passkey sign-in and step-up have their own counters, so a success there cannot reset the
 * password counter (a member's passkey would otherwise allow unlimited password guesses).
 */
export function clientHash(c: AppContext, scope?: "passkey" | "reauth"): Promise<string> {
  const raw = c.req.header("CF-Connecting-IP") ?? "unknown";
  // IPv6: one counter per /64, so rotating addresses inside one network does not reset it.
  const ip = raw.includes(":") ? ipv6Prefix64(raw) : raw;
  return sha256Hex(scope ? `${scope}:${ip}` : ip);
}

/** The first four groups of an IPv6 address, with "::" expanded. */
export function ipv6Prefix64(ip: string): string {
  const [head = "", tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":");
}

const LAST_SEEN_REFRESH_MS = 10 * 60 * 1000;

/** Where a request comes from: shown to the user in Settings → Sessions. */
function clientDetails(c: AppContext) {
  const cf = (c.req.raw as { cf?: { country?: string; city?: string } }).cf;
  return {
    userAgent: (c.req.header("User-Agent") ?? "").slice(0, 300) || null,
    ip: c.req.header("CF-Connecting-IP") ?? null,
    country: cf?.country ?? null,
    city: cf?.city ?? null,
  };
}

/** Creates a session and sets its cookie. An enroll-only session lasts RECENT_SIGN_IN_MS. */
export async function startSession(
  c: AppContext,
  userId: string,
  scope: "full" | "enroll" = "full",
): Promise<void> {
  const now = c.var.deps.now();
  const token = randomToken(32);
  const ttl = scope === "full" ? SESSION_TTL_MS : RECENT_SIGN_IN_MS;
  const d = clientDetails(c);
  await c.env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, scope,
       user_agent, ip, country, city, last_seen_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?3)`,
  )
    .bind(
      await sha256Hex(token),
      userId,
      now,
      now + ttl,
      scope,
      d.userAgent,
      d.ip,
      d.country,
      d.city,
    )
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

/** Second factors a password sign-in must be followed by; empty when none is enrolled. */
async function secondFactors(env: Env, userId: string): Promise<LoginResponse["secondFactor"]> {
  const row = await env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM auth_totp WHERE user_id = ?1 AND confirmed_at IS NOT NULL) AS totp,
            EXISTS (SELECT 1 FROM auth_passkeys WHERE user_id = ?1) AS passkey`,
  )
    .bind(userId)
    .first<{ totp: number; passkey: number }>();
  const factors: LoginResponse["secondFactor"] = [];
  if (row?.totp) factors.push("totp");
  if (row?.passkey) factors.push("passkey");
  if (factors.length) factors.push("recovery_code");
  return factors;
}

export async function hasSecondFactor(env: Env, userId: string): Promise<boolean> {
  return (await secondFactors(env, userId)).length > 0;
}

export const PASSWORD_SETTING = "password_sign_in";

/** Whether ADMIN_PASSWORD may be used to sign in (the owner can turn it off, ADR 0011). */
export async function passwordSignInEnabled(env: Env): Promise<boolean> {
  const row = await env.DB.prepare("SELECT value FROM instance_settings WHERE key = ?")
    .bind(PASSWORD_SETTING)
    .first<{ value: string }>();
  return row?.value !== "off";
}

export async function isOwner(env: Env, userId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT 1 FROM instance_settings WHERE key = 'owner_user_id' AND value = ?",
  )
    .bind(userId)
    .first();
  return row !== null;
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
    if (!(await passwordSignInEnabled(c.env))) {
      return apiError(c, 403, "authorization_denied", "Password sign-in is turned off");
    }

    const client = await clientHash(c);
    if (!(await allowAttempt(c.env, client, now))) {
      return apiError(c, 429, "rate_limited", "Too many failed attempts. Try again later.");
    }
    if (!(await secretEquals(body.password, c.env.ADMIN_PASSWORD!))) {
      return apiError(c, 401, "authentication_required", "Wrong password");
    }
    const userId = await ownerUserId(c.env, now);
    const factors = await secondFactors(c.env, userId);
    // The count is cleared only when sign-in completes, so the second step shares the same limit.
    if (factors.length) {
      const pending = randomToken(32);
      await c.env.DB.prepare(
        `INSERT INTO auth_challenges (id_hash, user_id, purpose, created_at, expires_at)
         VALUES (?, ?, 'mfa_login', ?, ?)`,
      )
        .bind(await sha256Hex(pending), userId, now, now + PENDING_TTL_MS)
        .run();
      setCookie(c, PENDING_COOKIE, pending, {
        httpOnly: true,
        secure: true,
        sameSite: "Strict",
        path: "/",
        maxAge: PENDING_TTL_MS / 1000,
      });
      return c.json<LoginResponse>({ secondFactor: factors });
    }
    // No second factor yet: the session can only set one up (ADR 0011).
    await clearFailures(c.env, client);
    await startSession(c, userId, "enroll");
    return c.body(null, 204);
  })
  .post("/logout", requireUserOrEnrolling, async (c) => {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?")
      .bind(c.var.deps.now(), c.var.sessionHash)
      .run();
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  });
