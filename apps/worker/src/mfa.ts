import {
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  sha256Hex,
  totpUri,
  verifyTotp,
} from "@calendarbridge/security";
import type {
  RecoveryCodes,
  SessionSummary,
  SignInMethods,
  TotpEnrollment,
} from "@calendarbridge/shared";
import { Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import * as z from "zod/mini";
import {
  allowAttempt,
  clearFailures,
  clientHash,
  hasSecondFactor,
  isOwner,
  PASSWORD_SETTING,
  passwordSignInEnabled,
  PENDING_COOKIE,
  RECENT_SIGN_IN_MS,
  requireRecentSignIn,
  requireUser,
  requireUserOrEnrolling,
  completeEnrollment,
  markReauthenticated,
  startSession,
} from "./auth";
import { type AppEnv, apiError, appOrigin, parseBody } from "./context";
import { secretBox } from "./instance";

// Second factors (ADR 0011): authenticator app (TOTP) and one-time recovery codes.

const aad = (userId: string) => `totp:${userId}`;

/** Wrong codes after which a half-finished password sign-in must start again. */
const MAX_CODE_FAILURES = 5;

const CodeBody = z.object({ code: z.string().check(z.minLength(6), z.maxLength(32)) });

/** Checks a TOTP or recovery code and consumes it. False for a wrong or already used code. */
async function useSecondFactor(env: Env, userId: string, code: string, now: number) {
  const trimmed = code.replace(/\s/g, "");
  if (/^\d{6}$/.test(trimmed)) {
    const row = await env.DB.prepare(
      "SELECT secret, last_step FROM auth_totp WHERE user_id = ? AND confirmed_at IS NOT NULL",
    )
      .bind(userId)
      .first<{ secret: string; last_step: number }>();
    if (!row) return false;
    const secret = await (await secretBox(env)).decrypt(row.secret, "mfa", aad(userId));
    const step = await verifyTotp(secret, trimmed, now, row.last_step);
    if (step === null) return false;
    // Conditional update: two requests racing with the same code cannot both win.
    const res = await env.DB.prepare(
      "UPDATE auth_totp SET last_step = ? WHERE user_id = ? AND last_step < ?",
    )
      .bind(step, userId, step)
      .run();
    return res.meta.changes === 1;
  }
  const hash = await sha256Hex(normalizeRecoveryCode(trimmed));
  const res = await env.DB.prepare(
    `UPDATE auth_recovery_codes SET used_at = ?
      WHERE code_hash = ? AND user_id = ? AND used_at IS NULL`,
  )
    .bind(now, hash, userId)
    .run();
  return res.meta.changes === 1;
}

/** Replaces the user's recovery codes and returns the new ones (shown once). */
export async function issueRecoveryCodes(env: Env, userId: string, now: number): Promise<string[]> {
  const codes = newRecoveryCodes();
  const hashes = await Promise.all(codes.map((c) => sha256Hex(normalizeRecoveryCode(c))));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_recovery_codes WHERE user_id = ?").bind(userId),
    ...hashes.map((h) =>
      env.DB.prepare(
        "INSERT INTO auth_recovery_codes (code_hash, user_id, created_at) VALUES (?, ?, ?)",
      ).bind(h, userId, now),
    ),
  ]);
  return codes;
}

/** Sessions are listed by a prefix of their hash: enough to tell them apart, useless as a token. */
const SESSION_ID_LENGTH = 16;

const PasswordBody = z.object({ enabled: z.boolean() });

export const mfaRoutes = new Hono<AppEnv>()
  /** Second step of a password sign-in: a TOTP code or a recovery code. */
  .post("/login/verify", async (c) => {
    const now = c.var.deps.now();
    const client = await clientHash(c);
    const pending = getCookie(c, PENDING_COOKIE);
    const idHash = pending ? await sha256Hex(pending) : "";
    const challenge = await c.env.DB.prepare(
      `SELECT user_id FROM auth_challenges
        WHERE id_hash = ? AND purpose = 'mfa_login' AND consumed_at IS NULL AND expires_at > ?`,
    )
      .bind(idHash, now)
      .first<{ user_id: string }>();
    if (!challenge) {
      return apiError(c, 401, "authentication_required", "Sign-in expired. Start again.");
    }
    if (!(await allowAttempt(c.env, client, now))) {
      return apiError(c, 429, "rate_limited", "Too many failed attempts. Try again later.");
    }
    const body = await parseBody(c, CodeBody);
    if (!body || !(await useSecondFactor(c.env, challenge.user_id, body.code, now))) {
      // Per sign-in cap too, so many addresses cannot share one password step.
      await c.env.DB.prepare(
        `UPDATE auth_challenges SET failures = failures + 1,
           consumed_at = CASE WHEN failures + 1 >= ?1 THEN ?2 END
          WHERE id_hash = ?3 AND consumed_at IS NULL`,
      )
        .bind(MAX_CODE_FAILURES, now, idHash)
        .run();
      return apiError(c, 401, "authentication_required", "Wrong code");
    }
    const consumed = await c.env.DB.prepare(
      "UPDATE auth_challenges SET consumed_at = ? WHERE id_hash = ? AND consumed_at IS NULL",
    )
      .bind(now, idHash)
      .run();
    if (consumed.meta.changes !== 1) {
      return apiError(c, 401, "authentication_required", "Sign-in expired. Start again.");
    }
    await clearFailures(c.env, client);
    deleteCookie(c, PENDING_COOKIE, { path: "/", secure: true });
    await startSession(c, challenge.user_id);
    return c.body(null, 204);
  })

  .get("/methods", requireUserOrEnrolling, async (c) => {
    const userId = c.var.userId;
    const [totp, codes, passkeys, owner, password] = await Promise.all([
      c.env.DB.prepare("SELECT 1 FROM auth_totp WHERE user_id = ? AND confirmed_at IS NOT NULL")
        .bind(userId)
        .first(),
      c.env.DB.prepare(
        "SELECT COUNT(*) AS n FROM auth_recovery_codes WHERE user_id = ? AND used_at IS NULL",
      )
        .bind(userId)
        .first<{ n: number }>(),
      c.env.DB.prepare(
        `SELECT id, name, created_at, last_used_at FROM auth_passkeys
          WHERE user_id = ? ORDER BY created_at`,
      )
        .bind(userId)
        .all<{ id: string; name: string; created_at: number; last_used_at: number | null }>(),
      isOwner(c.env, userId),
      passwordSignInEnabled(c.env),
    ]);
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return c.json<SignInMethods>({
      totp: totp !== null,
      recoveryCodesLeft: codes?.n ?? 0,
      recentSignIn: c.var.sessionCreatedAt >= c.var.deps.now() - RECENT_SIGN_IN_MS,
      passkeys: passkeys.results.map((p) => ({
        id: p.id,
        name: p.name,
        createdAt: iso(p.created_at)!,
        lastUsedAt: iso(p.last_used_at),
      })),
      // Only the owner signs in with ADMIN_PASSWORD.
      password: owner ? password : null,
    });
  })

  /**
   * Starts authenticator-app setup: a new unconfirmed secret replaces any unconfirmed one. With an
   * app already set up, the new secret waits as pending_secret and the current app keeps working.
   */
  .post("/totp", requireUserOrEnrolling, requireRecentSignIn, async (c) => {
    const userId = c.var.userId;
    const now = c.var.deps.now();
    const existing = await c.env.DB.prepare("SELECT confirmed_at FROM auth_totp WHERE user_id = ?")
      .bind(userId)
      .first<{ confirmed_at: number | null }>();
    const secret = newTotpSecret();
    const sealed = await (await secretBox(c.env)).encrypt(secret, "mfa", aad(userId));
    await (
      existing?.confirmed_at
        ? c.env.DB.prepare("UPDATE auth_totp SET pending_secret = ? WHERE user_id = ?").bind(
            sealed,
            userId,
          )
        : c.env.DB.prepare(
            `INSERT INTO auth_totp (user_id, secret, created_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (user_id) DO UPDATE SET secret = ?2, created_at = ?3, last_step = 0`,
          ).bind(userId, sealed, now)
    ).run();
    const account = new URL(appOrigin(c)).host;
    return c.json<TotpEnrollment>({ secret, uri: totpUri(secret, "CalendarBridge", account) });
  })

  /**
   * Confirms setup with a first code from the new app and issues recovery codes. A replacement
   * swaps in the pending secret and keeps the recovery codes (the response lists none).
   */
  .post("/totp/confirm", requireUserOrEnrolling, requireRecentSignIn, async (c) => {
    const userId = c.var.userId;
    const now = c.var.deps.now();
    const body = await parseBody(c, CodeBody);
    const row = await c.env.DB.prepare(
      `SELECT secret, pending_secret FROM auth_totp
        WHERE user_id = ? AND (confirmed_at IS NULL OR pending_secret IS NOT NULL)`,
    )
      .bind(userId)
      .first<{ secret: string; pending_secret: string | null }>();
    if (!body || !row) return apiError(c, 400, "invalid_request", "Start the setup again");
    const sealed = row.pending_secret ?? row.secret;
    const secret = await (await secretBox(c.env)).decrypt(sealed, "mfa", aad(userId));
    const step = await verifyTotp(secret, body.code.trim(), now, 0);
    if (step === null) return apiError(c, 400, "invalid_request", "Wrong code");
    if (row.pending_secret) {
      // Only if the pending secret is still the one checked (a parallel restart replaces it).
      await c.env.DB.prepare(
        `UPDATE auth_totp SET secret = pending_secret, pending_secret = NULL, confirmed_at = ?1,
            last_step = ?2 WHERE user_id = ?3 AND pending_secret = ?4`,
      )
        .bind(now, step, userId, row.pending_secret)
        .run();
      return c.json<RecoveryCodes>({ recoveryCodes: [] });
    }
    await c.env.DB.prepare("UPDATE auth_totp SET confirmed_at = ?, last_step = ? WHERE user_id = ?")
      .bind(now, step, userId)
      .run();
    await completeEnrollment(c);
    return c.json<RecoveryCodes>({ recoveryCodes: await issueRecoveryCodes(c.env, userId, now) });
  })

  .delete("/totp", requireUser, requireRecentSignIn, async (c) => {
    // Password sign-in always needs a second factor: keep at least one.
    const passkey = await c.env.DB.prepare("SELECT 1 FROM auth_passkeys WHERE user_id = ?")
      .bind(c.var.userId)
      .first();
    if (!passkey) {
      return apiError(c, 400, "invalid_request", "Add a passkey before removing the app");
    }
    await c.env.DB.batch([
      // Guarded in the statement too: a parallel passkey delete cannot leave no factor.
      c.env.DB.prepare(
        `DELETE FROM auth_totp WHERE user_id = ?1
           AND EXISTS (SELECT 1 FROM auth_passkeys WHERE user_id = ?1)`,
      ).bind(c.var.userId),
      c.env.DB.prepare(
        `DELETE FROM auth_recovery_codes WHERE user_id = ?1
           AND NOT EXISTS (SELECT 1 FROM auth_passkeys WHERE user_id = ?1)`,
      ).bind(c.var.userId),
    ]);
    return c.body(null, 204);
  })

  /** Owner only: turn ADMIN_PASSWORD sign-in off (needs a passkey) or back on. */
  .put("/password-sign-in", requireUser, requireRecentSignIn, async (c) => {
    const body = await parseBody(c, PasswordBody);
    if (!body) return apiError(c, 400, "invalid_request", "enabled required");
    if (!(await isOwner(c.env, c.var.userId))) {
      return apiError(c, 403, "authorization_denied", "Only the owner can change this");
    }
    if (!body.enabled) {
      const passkey = await c.env.DB.prepare("SELECT 1 FROM auth_passkeys WHERE user_id = ?")
        .bind(c.var.userId)
        .first();
      if (!passkey) return apiError(c, 400, "invalid_request", "Add a passkey first");
    }
    await c.env.DB.prepare(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3`,
    )
      .bind(PASSWORD_SETTING, body.enabled ? "on" : "off", c.var.deps.now())
      .run();
    return c.body(null, 204);
  })

  .post("/recovery-codes", requireUser, requireRecentSignIn, async (c) => {
    if (!(await hasSecondFactor(c.env, c.var.userId))) {
      return apiError(c, 400, "invalid_request", "Set up a second factor first");
    }
    return c.json<RecoveryCodes>({
      recoveryCodes: await issueRecoveryCodes(c.env, c.var.userId, c.var.deps.now()),
    });
  })

  /** Confirms it is still the signed-in user with a TOTP or recovery code. */
  .post("/reauth/code", requireUser, async (c) => {
    const now = c.var.deps.now();
    const client = await clientHash(c, "reauth");
    if (!(await allowAttempt(c.env, client, now))) {
      return apiError(c, 429, "rate_limited", "Too many failed attempts. Try again later.");
    }
    const body = await parseBody(c, CodeBody);
    if (!body || !(await useSecondFactor(c.env, c.var.userId, body.code, now))) {
      return apiError(c, 401, "authentication_required", "Wrong code");
    }
    await clearFailures(c.env, client);
    await markReauthenticated(c);
    return c.body(null, 204);
  })

  /** The user's active sessions, most recently used first. */
  .get("/sessions", requireUser, async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT token_hash, user_agent, ip, country, city, created_at, last_seen_at FROM sessions
        WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
        ORDER BY COALESCE(last_seen_at, created_at) DESC`,
    )
      .bind(c.var.userId, c.var.deps.now())
      .all<{
        token_hash: string;
        user_agent: string | null;
        ip: string | null;
        country: string | null;
        city: string | null;
        created_at: number;
        last_seen_at: number | null;
      }>();
    return c.json<SessionSummary[]>(
      results.map((s) => ({
        id: s.token_hash.slice(0, SESSION_ID_LENGTH),
        current: s.token_hash === c.var.sessionHash,
        userAgent: s.user_agent,
        ip: s.ip,
        country: s.country,
        city: s.city,
        createdAt: new Date(s.created_at).toISOString(),
        lastSeenAt: new Date(s.last_seen_at ?? s.created_at).toISOString(),
      })),
    );
  })

  /** Signs out one other session. The current one signs out with /logout. */
  .delete("/sessions/:id", requireUser, async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9a-f]+$/.test(id) || id.length !== SESSION_ID_LENGTH) {
      return apiError(c, 404, "not_found", "Not found");
    }
    if (c.var.sessionHash.startsWith(id)) {
      return apiError(c, 400, "invalid_request", "Use sign out for this session");
    }
    const res = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?
        WHERE user_id = ? AND substr(token_hash, 1, ?) = ? AND revoked_at IS NULL`,
    )
      .bind(c.var.deps.now(), c.var.userId, SESSION_ID_LENGTH, id)
      .run();
    if (res.meta.changes === 0) return apiError(c, 404, "not_found", "Not found");
    return c.body(null, 204);
  })

  /** Revokes every session of this user except the current one. */
  .post("/sign-out-others", requireUser, async (c) => {
    await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?
        WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL`,
    )
      .bind(c.var.deps.now(), c.var.userId, c.var.sessionHash)
      .run();
    return c.body(null, 204);
  });
