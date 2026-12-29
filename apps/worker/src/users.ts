import { randomToken, sha256Hex } from "@traghetto/security";
import type {
  InvitationCreated,
  Me,
  PasskeyCreated,
  PeopleSummary,
  SourceId,
  UserRole,
} from "@traghetto/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import { isOwner, requireOwner, requireRecentSignIn, requireUser, startSession } from "./auth";
import { removeConnection } from "./connections";
import { type AppContext, type AppEnv, apiError, appOrigin, parseBody, randomId } from "./context";
import { issueRecoveryCodes } from "./mfa";
import {
  CredentialBody,
  rpId,
  startCeremony,
  takeCeremony,
  verifiedPasskeyInsert,
  webauthn,
} from "./passkeys";

// Additional users by invitation (ADR 0011). Every user's data is scoped by user_id.

const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
/** Invitations are listed by a prefix of their hash, like sessions. */
const ID_LENGTH = 16;

const DisplayName = z.string().check(z.trim(), z.minLength(1), z.maxLength(60));
const NameBody = z.object({ displayName: DisplayName });
const InviteBody = z.object({ name: z.optional(DisplayName) });
const TokenBody = z.object({ token: z.string().check(z.minLength(20), z.maxLength(100)) });
const RegisterOptionsBody = z.object({
  token: z.string().check(z.minLength(20), z.maxLength(100)),
  displayName: DisplayName,
});
const RegisterVerifyBody = z.extend(CredentialBody, {
  token: z.string().check(z.minLength(20), z.maxLength(100)),
});

const iso = (ms: number) => new Date(ms).toISOString();

async function role(env: Env, userId: string): Promise<UserRole> {
  return (await isOwner(env, userId)) ? "owner" : "member";
}

/** The open invitation for a link token, or null when unknown, used, revoked or expired. */
async function openInvitation(c: AppContext, token: string) {
  return c.env.DB.prepare(
    `SELECT token_hash, name, user_id, expires_at FROM invitations
      WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
  )
    .bind(await sha256Hex(token), c.var.deps.now())
    .first<{
      token_hash: string;
      name: string | null;
      user_id: string | null;
      expires_at: number;
    }>();
}

export const meRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const row = await c.env.DB.prepare("SELECT display_name FROM users WHERE id = ?")
      .bind(c.var.userId)
      .first<{ display_name: string | null }>();
    return c.json<Me>({
      userId: c.var.userId,
      displayName: row?.display_name ?? null,
      role: await role(c.env, c.var.userId),
    });
  })
  .patch("/", async (c) => {
    const body = await parseBody(c, NameBody);
    if (!body) return apiError(c, 400, "invalid_request", "Name must be 1 to 60 characters");
    await c.env.DB.prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?")
      .bind(body.displayName, c.var.deps.now(), c.var.userId)
      .run();
    return c.json<Me>({
      userId: c.var.userId,
      displayName: body.displayName,
      role: await role(c.env, c.var.userId),
    });
  });

/** Owner only: people on this installation and pending invitations. */
export const peopleRoutes = new Hono<AppEnv>()
  .use(requireUser, requireOwner)
  .get("/", async (c) => {
    const [users, invitations, owner] = await Promise.all([
      c.env.DB.prepare(
        "SELECT id, display_name, created_at FROM users WHERE deleted_at IS NULL ORDER BY created_at",
      ).all<{ id: string; display_name: string | null; created_at: number }>(),
      c.env.DB.prepare(
        `SELECT token_hash, name, created_at, expires_at FROM invitations
          WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at`,
      )
        .bind(c.var.deps.now())
        .all<{ token_hash: string; name: string | null; created_at: number; expires_at: number }>(),
      c.env.DB.prepare("SELECT value FROM instance_settings WHERE key = 'owner_user_id'").first<{
        value: string;
      }>(),
    ]);
    return c.json<PeopleSummary>({
      users: users.results.map((u) => ({
        id: u.id,
        displayName: u.display_name,
        role: u.id === owner?.value ? "owner" : "member",
        createdAt: iso(u.created_at),
      })),
      invitations: invitations.results.map((i) => ({
        id: i.token_hash.slice(0, ID_LENGTH),
        name: i.name,
        createdAt: iso(i.created_at),
        expiresAt: iso(i.expires_at),
      })),
    });
  })

  .post("/invitations", requireRecentSignIn, async (c) => {
    const body = await parseBody(c, InviteBody);
    if (!body) return apiError(c, 400, "invalid_request", "Name must be 1 to 60 characters");
    const now = c.var.deps.now();
    const token = randomToken(32);
    await c.env.DB.prepare(
      `INSERT INTO invitations (token_hash, created_by, name, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(await sha256Hex(token), c.var.userId, body.name ?? null, now, now + INVITATION_TTL_MS)
      .run();
    // The token travels in the fragment: browsers never send it to the server or in Referer.
    return c.json<InvitationCreated>(
      { link: `${appOrigin(c)}/invite#${token}`, expiresAt: iso(now + INVITATION_TTL_MS) },
      201,
    );
  })

  .delete("/invitations/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9a-f]{16}$/.test(id)) return apiError(c, 404, "not_found", "Not found");
    const res = await c.env.DB.prepare(
      `UPDATE invitations SET revoked_at = ?
        WHERE substr(token_hash, 1, 16) = ? AND used_at IS NULL AND revoked_at IS NULL`,
    )
      .bind(c.var.deps.now(), id)
      .run();
    return res.meta.changes ? c.body(null, 204) : apiError(c, 404, "not_found", "Not found");
  })

  /**
   * Revokes a member: signs them out everywhere and disconnects their accounts (tokens revoked
   * where the provider allows it; profiles and mappings go with them). Copies already made stay.
   */
  .delete("/users/:id", requireRecentSignIn, async (c) => {
    const id = c.req.param("id");
    if (id === c.var.userId)
      return apiError(c, 400, "invalid_request", "You cannot remove yourself");
    const now = c.var.deps.now();
    const res = await c.env.DB.prepare(
      "UPDATE users SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
      .bind(now, now, id)
      .run();
    if (!res.meta.changes) return apiError(c, 404, "not_found", "Not found");
    await c.env.DB.batch([
      c.env.DB.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      ).bind(now, id),
      c.env.DB.prepare(
        `UPDATE sync_profiles SET enabled = 0, health_status = 'paused', updated_at = ?
          WHERE user_id = ?`,
      ).bind(now, id),
      // deleted_at is a soft delete, so ON DELETE CASCADE never fires: drop the report by hand.
      c.env.DB.prepare("DELETE FROM email_reports WHERE user_id = ?").bind(id),
    ]);
    const { results: conns } = await c.env.DB.prepare(
      "SELECT id, kind AS provider FROM connections WHERE user_id = ?",
    )
      .bind(id)
      .all<{ id: string; provider: SourceId }>();
    for (const conn of conns) await removeConnection(c.env, c.var.deps, id, conn);
    return c.body(null, 204);
  });

/** Public: the invitee opens the link and registers a passkey. No password is ever shared. */
export const invitationRoutes = new Hono<AppEnv>()
  .post("/check", async (c) => {
    const body = await parseBody(c, TokenBody);
    const inv = body && (await openInvitation(c, body.token));
    if (!inv) return apiError(c, 404, "not_found", "This invitation is no longer valid");
    return c.json({ name: inv.name, expiresAt: iso(inv.expires_at) });
  })

  .post("/register/options", async (c) => {
    const body = await parseBody(c, RegisterOptionsBody);
    const inv = body && (await openInvitation(c, body.token));
    if (!body || !inv) return apiError(c, 404, "not_found", "This invitation is no longer valid");
    const now = c.var.deps.now();
    // The user exists from the first attempt, inactive (deleted_at set) until a passkey is saved.
    let userId = inv.user_id;
    if (!userId) {
      userId = randomId();
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO users (id, display_name, created_at, updated_at, deleted_at)
           VALUES (?1, ?2, ?3, ?3, ?3)`,
        ).bind(userId, body.displayName, now),
        c.env.DB.prepare("UPDATE invitations SET user_id = ? WHERE token_hash = ?").bind(
          userId,
          inv.token_hash,
        ),
      ]);
    } else {
      await c.env.DB.prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?")
        .bind(body.displayName, now, userId)
        .run();
    }
    const { generateRegistrationOptions } = await webauthn();
    const options = await generateRegistrationOptions({
      rpName: "Traghetto",
      rpID: rpId(c),
      userName: body.displayName,
      userID: new Uint8Array(new TextEncoder().encode(userId)),
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    await startCeremony(c, "passkey_register", options.challenge, userId);
    return c.json(options);
  })

  .post("/register/verify", async (c) => {
    const body = await parseBody(c, RegisterVerifyBody);
    const ceremony = await takeCeremony(c, "passkey_register");
    const inv = body && (await openInvitation(c, body.token));
    if (!body || !ceremony || !inv || !inv.user_id || inv.user_id !== ceremony.userId) {
      return apiError(c, 400, "invalid_request", "Start again from the invitation link");
    }
    const now = c.var.deps.now();
    const insert = await verifiedPasskeyInsert(c, body, ceremony.challenge, inv.user_id, now);
    if (!insert) return apiError(c, 400, "invalid_request", "Passkey not accepted");
    // Single use: only the request that marks the invitation used activates the user.
    const used = await c.env.DB.prepare(
      `UPDATE invitations SET used_at = ?1 WHERE token_hash = ?2 AND used_at IS NULL
         AND revoked_at IS NULL AND expires_at > ?1`,
    )
      .bind(now, inv.token_hash)
      .run();
    if (used.meta.changes !== 1) {
      return apiError(c, 400, "invalid_request", "This invitation is no longer valid");
    }
    await c.env.DB.batch([
      insert,
      c.env.DB.prepare("UPDATE users SET deleted_at = NULL, updated_at = ? WHERE id = ?").bind(
        now,
        inv.user_id,
      ),
    ]);
    const recoveryCodes = await issueRecoveryCodes(c.env, inv.user_id, now);
    await startSession(c, inv.user_id);
    return c.json<PasskeyCreated>({ recoveryCodes });
  });
