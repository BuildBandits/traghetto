import { base64UrlDecode, base64UrlEncode, randomToken, sha256Hex } from "@calendarbridge/security";
import type { PasskeyCreated } from "@calendarbridge/shared";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as z from "zod/mini";
import {
  allowAttempt,
  clearFailures,
  clientHash,
  isOwner,
  passwordSignInEnabled,
  PENDING_TTL_MS,
  requireRecentSignIn,
  requireUser,
  requireUserOrEnrolling,
  completeEnrollment,
  markReauthenticated,
  startSession,
} from "./auth";
import { type AppContext, type AppEnv, apiError, appOrigin, parseBody } from "./context";
import { issueRecoveryCodes } from "./mfa";

// Passkeys (WebAuthn), ADR 0011. The verification library is loaded only on these routes.

/** Holds only the random id of a passkey ceremony in progress. */
const CEREMONY_COOKIE = "__Host-cb_webauthn";
export const webauthn = () => import("@simplewebauthn/server");

export const rpId = (c: AppContext) => new URL(appOrigin(c)).hostname;

/** Stores a challenge bound to this browser by a cookie. */
export async function startCeremony(
  c: AppContext,
  purpose: "passkey_login" | "passkey_register",
  challenge: string,
  userId: string | null,
) {
  const now = c.var.deps.now();
  const id = randomToken(32);
  await c.env.DB.prepare(
    `INSERT INTO auth_challenges (id_hash, user_id, purpose, challenge, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(await sha256Hex(id), userId, purpose, challenge, now, now + PENDING_TTL_MS)
    .run();
  setCookie(c, CEREMONY_COOKIE, id, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: PENDING_TTL_MS / 1000,
  });
}

/** Consumes the ceremony of this browser; null when missing, expired or already used. */
export async function takeCeremony(
  c: AppContext,
  purpose: "passkey_login" | "passkey_register",
): Promise<{ challenge: string; userId: string | null } | null> {
  const id = getCookie(c, CEREMONY_COOKIE);
  deleteCookie(c, CEREMONY_COOKIE, { path: "/", secure: true });
  if (!id) return null;
  const now = c.var.deps.now();
  const row = await c.env.DB.prepare(
    `UPDATE auth_challenges SET consumed_at = ?1
      WHERE id_hash = ?2 AND purpose = ?3 AND consumed_at IS NULL AND expires_at > ?1
      RETURNING challenge, user_id`,
  )
    .bind(now, await sha256Hex(id), purpose)
    .first<{ challenge: string; user_id: string | null }>();
  return row ? { challenge: row.challenge, userId: row.user_id } : null;
}

// The browser's credential JSON is checked field by field by the verification library.
export const CredentialBody = z.object({
  response: z.looseObject({ id: z.string(), type: z.literal("public-key") }),
  name: z.optional(z.string().check(z.maxLength(64))),
});

export const passkeyRoutes = new Hono<AppEnv>()
  .post("/passkeys/register/options", requireUserOrEnrolling, requireRecentSignIn, async (c) => {
    const { generateRegistrationOptions } = await webauthn();
    const existing = await c.env.DB.prepare(
      "SELECT id, transports FROM auth_passkeys WHERE user_id = ?",
    )
      .bind(c.var.userId)
      .all<{ id: string; transports: string | null }>();
    const user = await c.env.DB.prepare("SELECT display_name FROM users WHERE id = ?")
      .bind(c.var.userId)
      .first<{ display_name: string | null }>();
    const options = await generateRegistrationOptions({
      rpName: "CalendarBridge",
      rpID: rpId(c),
      userName: user?.display_name ?? `CalendarBridge (${rpId(c)})`,
      userID: new Uint8Array(new TextEncoder().encode(c.var.userId)),
      attestationType: "none",
      excludeCredentials: existing.results.map((p) => ({
        id: p.id,
        ...(p.transports && { transports: JSON.parse(p.transports) as string[] }),
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    await startCeremony(c, "passkey_register", options.challenge, c.var.userId);
    return c.json(options);
  })

  .post("/passkeys/register/verify", requireUserOrEnrolling, requireRecentSignIn, async (c) => {
    const body = await parseBody(c, CredentialBody);
    const ceremony = await takeCeremony(c, "passkey_register");
    if (!body || !ceremony || ceremony.userId !== c.var.userId) {
      return apiError(c, 400, "invalid_request", "Start again");
    }
    const now = c.var.deps.now();
    const insert = await verifiedPasskeyInsert(c, body, ceremony.challenge, c.var.userId, now);
    if (!insert) return apiError(c, 400, "invalid_request", "Passkey not accepted");
    await insert.run();
    await completeEnrollment(c);
    // First second factor without recovery codes yet: issue them now (shown once).
    const left = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM auth_recovery_codes WHERE user_id = ? AND used_at IS NULL",
    )
      .bind(c.var.userId)
      .first<{ n: number }>();
    return c.json<PasskeyCreated>({
      recoveryCodes: left?.n ? null : await issueRecoveryCodes(c.env, c.var.userId, now),
    });
  })

  .delete("/passkeys/:id", requireUser, requireRecentSignIn, async (c) => {
    const { results } = await c.env.DB.prepare("SELECT id FROM auth_passkeys WHERE user_id = ?")
      .bind(c.var.userId)
      .all<{ id: string }>();
    const id = c.req.param("id");
    if (!results.some((p) => p.id === id)) return apiError(c, 404, "not_found", "Not found");
    if (results.length === 1) {
      // Members sign in with passkeys only: their last one stays.
      if (!(await isOwner(c.env, c.var.userId))) {
        return apiError(c, 400, "invalid_request", "Add another passkey before removing this one");
      }
      // The last passkey goes only if password sign-in is on and still has a second factor.
      const totp = await c.env.DB.prepare(
        "SELECT 1 FROM auth_totp WHERE user_id = ? AND confirmed_at IS NOT NULL",
      )
        .bind(c.var.userId)
        .first();
      if (!(await passwordSignInEnabled(c.env))) {
        return apiError(c, 400, "invalid_request", "Turn password sign-in back on first");
      }
      if (!totp) {
        return apiError(c, 400, "invalid_request", "Set up the authenticator app first");
      }
    }
    // Guard again in the statement: a parallel delete of another factor cannot leave none.
    const deleted = await c.env.DB.prepare(
      `DELETE FROM auth_passkeys WHERE id = ?1 AND user_id = ?2
         AND ((SELECT COUNT(*) FROM auth_passkeys WHERE user_id = ?2) > 1
           OR EXISTS (SELECT 1 FROM auth_totp WHERE user_id = ?2 AND confirmed_at IS NOT NULL))`,
    )
      .bind(id, c.var.userId)
      .run();
    if (deleted.meta.changes !== 1) {
      return apiError(c, 409, "invalid_request", "Keep at least one way to sign in");
    }
    return c.body(null, 204);
  })

  /** Passwordless sign-in: discoverable credentials, so no user name is asked first. */
  .post("/passkeys/login/options", async (c) => {
    const { generateAuthenticationOptions } = await webauthn();
    const options = await generateAuthenticationOptions({
      rpID: rpId(c),
      userVerification: "required",
    });
    await startCeremony(c, "passkey_login", options.challenge, null);
    return c.json(options);
  })

  .post("/passkeys/login/verify", async (c) => {
    const userId = await checkAssertion(c, null);
    if (typeof userId !== "string") return userId;
    await startSession(c, userId);
    return c.body(null, 204);
  })

  /** Confirms it is still the signed-in user, to unlock changes to sign-in methods. */
  .post("/reauth/passkey/options", requireUser, async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, transports FROM auth_passkeys WHERE user_id = ?",
    )
      .bind(c.var.userId)
      .all<{ id: string; transports: string | null }>();
    if (!results.length) return apiError(c, 400, "invalid_request", "No passkey");
    const { generateAuthenticationOptions } = await webauthn();
    const options = await generateAuthenticationOptions({
      rpID: rpId(c),
      userVerification: "required",
      allowCredentials: results.map((p) => ({
        id: p.id,
        ...(p.transports && { transports: JSON.parse(p.transports) as string[] }),
      })),
    });
    await startCeremony(c, "passkey_login", options.challenge, c.var.userId);
    return c.json(options);
  })

  .post("/reauth/passkey/verify", requireUser, async (c) => {
    const userId = await checkAssertion(c, c.var.userId);
    if (typeof userId !== "string") return userId;
    await markReauthenticated(c);
    return c.body(null, 204);
  });

/**
 * Verifies a new passkey (attestation) against the ceremony challenge. Returns the statement that
 * stores it for `userId`, to run alone or in a batch, or null when it is not accepted.
 */
export async function verifiedPasskeyInsert(
  c: AppContext,
  body: z.infer<typeof CredentialBody>,
  challenge: string,
  userId: string,
  now: number,
): Promise<D1PreparedStatement | null> {
  const { verifyRegistrationResponse } = await webauthn();
  const result = await verifyRegistrationResponse({
    response: body.response as unknown as Parameters<
      typeof verifyRegistrationResponse
    >[0]["response"],
    expectedChallenge: challenge,
    expectedOrigin: appOrigin(c),
    expectedRPID: rpId(c),
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return null;
  const { credential } = result.registrationInfo;
  return c.env.DB.prepare(
    `INSERT INTO auth_passkeys (id, user_id, public_key, counter, transports, name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    credential.id,
    userId,
    base64UrlEncode(credential.publicKey),
    credential.counter,
    credential.transports ? JSON.stringify(credential.transports) : null,
    body.name?.trim() || "Passkey",
    now,
  );
}

/**
 * Verifies a passkey assertion against this browser's ceremony. With `onlyUserId`, the passkey
 * must belong to that user. Returns the user id, or the error response to send.
 */
async function checkAssertion(c: AppContext, onlyUserId: string | null) {
  const now = c.var.deps.now();
  const client = await clientHash(c, "passkey");
  const body = await parseBody(c, CredentialBody);
  const ceremony = await takeCeremony(c, "passkey_login");
  if (!body || !ceremony || ceremony.userId !== onlyUserId) {
    return apiError(c, 401, "authentication_required", "Sign-in expired. Start again.");
  }
  if (!(await allowAttempt(c.env, client, now))) {
    return apiError(c, 429, "rate_limited", "Too many failed attempts. Try again later.");
  }
  const passkey = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, p.public_key, p.counter, p.transports
       FROM auth_passkeys p JOIN users u ON u.id = p.user_id
      WHERE p.id = ? AND u.deleted_at IS NULL`,
  )
    .bind(body.response.id)
    .first<{
      id: string;
      user_id: string;
      public_key: string;
      counter: number;
      transports: string | null;
    }>();
  const { verifyAuthenticationResponse } = await webauthn();
  const result =
    passkey && (onlyUserId === null || passkey.user_id === onlyUserId)
      ? await verifyAuthenticationResponse({
          response: body.response as unknown as Parameters<
            typeof verifyAuthenticationResponse
          >[0]["response"],
          expectedChallenge: ceremony.challenge,
          expectedOrigin: appOrigin(c),
          expectedRPID: rpId(c),
          credential: {
            id: passkey.id,
            publicKey: base64UrlDecode(passkey.public_key),
            counter: passkey.counter,
            transports: passkey.transports ? (JSON.parse(passkey.transports) as string[]) : [],
          },
          requireUserVerification: true,
        }).catch(() => null)
      : null;
  if (!passkey || !result?.verified) {
    return apiError(c, 401, "authentication_required", "Passkey not accepted");
  }
  await c.env.DB.prepare("UPDATE auth_passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
    .bind(result.authenticationInfo.newCounter, now, passkey.id)
    .run();
  await clearFailures(c.env, client);
  return passkey.user_id;
}
