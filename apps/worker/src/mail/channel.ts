import type { MailChannelStatus } from "@traghetto/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireOwner, requireRecentSignIn, requireUser } from "../auth";
import { type AppEnv, apiError, parseBody } from "../context";
import { secretBox } from "../instance";
import { cloudflareSender, MailError, type MailSender, smtpSender } from "./sender";

interface StoredChannel {
  kind: "cloudflare" | "smtp";
  from: string;
  ready: boolean;
  checkedAt: number | null;
  smtp?: { host: string; port: number; tls: "implicit" | "starttls"; user: string };
}

const CHANNEL_KEY = "mail_channel";
const SMTP_SECRET_KEY = "mail_smtp";

async function getSetting(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM instance_settings WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

async function putSetting(env: Env, key: string, value: string, now: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO instance_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(key, value, now)
    .run();
}

export async function readChannel(env: Env): Promise<StoredChannel | null> {
  const raw = await getSetting(env, CHANNEL_KEY);
  return raw ? (JSON.parse(raw) as StoredChannel) : null;
}

export async function setChannelReady(env: Env, ready: boolean, now: number): Promise<void> {
  const channel = await readChannel(env);
  if (!channel) return;
  await putSetting(env, CHANNEL_KEY, JSON.stringify({ ...channel, ready, checkedAt: now }), now);
}

/** The configured sender, or null when none (or, with requireReady, not tested yet). */
export async function mailSender(
  env: Env,
  now: Date,
  options: { requireReady?: boolean } = {},
): Promise<MailSender | null> {
  const channel = await readChannel(env);
  if (!channel || (options.requireReady && !channel.ready)) return null;
  if (channel.kind === "cloudflare")
    return env.EMAIL ? cloudflareSender(env.EMAIL, channel.from) : null;
  const sealed = await getSetting(env, SMTP_SECRET_KEY);
  if (!sealed || !channel.smtp) return null;
  let password: string;
  try {
    password = await (await secretBox(env)).decrypt(sealed, "mail", SMTP_SECRET_KEY);
  } catch {
    throw new MailError("config", "The stored SMTP secret could not be read");
  }
  return smtpSender({ ...channel.smtp, password }, channel.from, now);
}

const email = z
  .string()
  .check(z.trim(), z.maxLength(254), z.regex(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/));
// "Name <addr>" or a bare "addr"; the name has no quotes, commas, angle brackets or line breaks.
const mailbox = z
  .string()
  .check(
    z.trim(),
    z.maxLength(254),
    z.regex(
      /^([^\r\n"<>,]{1,80} <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/,
    ),
  );

const Body = z.union([
  z.object({ kind: z.literal("cloudflare"), from: mailbox }),
  z.object({
    kind: z.literal("smtp"),
    from: mailbox,
    smtp: z.object({
      host: z.string().check(z.trim(), z.minLength(3), z.maxLength(253), z.regex(/^[a-z0-9.-]+$/i)),
      port: z.number().check(
        z.int(),
        z.minimum(1),
        z.maximum(65535),
        z.refine((p) => p !== 25),
      ),
      tls: z.enum(["implicit", "starttls"]),
      user: z.string().check(z.trim(), z.minLength(1), z.maxLength(254)),
      // Empty = keep the stored password.
      password: z.string().check(z.maxLength(512)),
    }),
  }),
]);

async function status(env: Env): Promise<MailChannelStatus> {
  const channel = await readChannel(env);
  return {
    cloudflareAvailable: env.EMAIL !== undefined,
    kind: channel?.kind ?? null,
    from: channel?.from ?? null,
    ready: channel?.ready ?? false,
    smtp: channel?.smtp
      ? { ...channel.smtp, passwordSet: (await getSetting(env, SMTP_SECRET_KEY)) !== null }
      : null,
  };
}

export const mailChannelRoutes = new Hono<AppEnv>()
  .use(requireUser, requireOwner)
  .get("/", async (c) => c.json<MailChannelStatus>(await status(c.env)))
  .put("/", requireRecentSignIn, async (c) => {
    const body = await parseBody(c, Body);
    if (!body) return apiError(c, 400, "invalid_request", "Invalid mail settings");
    const now = c.var.deps.now();
    if (body.kind === "cloudflare") {
      if (!c.env.EMAIL)
        return apiError(c, 409, "invalid_request", "The EMAIL binding is not configured");
      await putSetting(
        c.env,
        CHANNEL_KEY,
        JSON.stringify({
          kind: "cloudflare",
          from: body.from,
          ready: false,
          checkedAt: null,
        } satisfies StoredChannel),
        now,
      );
      await c.env.DB.prepare("DELETE FROM instance_settings WHERE key = ?")
        .bind(SMTP_SECRET_KEY)
        .run();
      return c.json<MailChannelStatus>(await status(c.env));
    }
    const { password, ...smtp } = body.smtp;
    if (password) {
      const sealed = await (await secretBox(c.env)).encrypt(password, "mail", SMTP_SECRET_KEY);
      await putSetting(c.env, SMTP_SECRET_KEY, sealed, now);
    } else if ((await getSetting(c.env, SMTP_SECRET_KEY)) === null) {
      return apiError(c, 400, "invalid_request", "SMTP password required");
    }
    await putSetting(
      c.env,
      CHANNEL_KEY,
      JSON.stringify({
        kind: "smtp",
        from: body.from,
        ready: false,
        checkedAt: null,
        smtp,
      } satisfies StoredChannel),
      now,
    );
    return c.json<MailChannelStatus>(await status(c.env));
  })
  .post("/test", requireRecentSignIn, async (c) => {
    const body = await parseBody(c, z.object({ to: email }));
    if (!body) return apiError(c, 400, "invalid_request", "Invalid address");
    const now = c.var.deps.now();
    let sender: MailSender | null;
    try {
      sender = await mailSender(c.env, new Date(now));
    } catch {
      await setChannelReady(c.env, false, now);
      return apiError(c, 502, "provider_unavailable", "The stored mail settings could not be read");
    }
    if (!sender) return apiError(c, 409, "invalid_request", "No mail channel configured");
    try {
      await sender.send({
        to: body.to,
        subject: "Traghetto: test e-mail",
        text: "This test e-mail confirms that Traghetto can send reports.",
        html: "<p>This test e-mail confirms that Traghetto can send reports.</p>",
      });
    } catch (err) {
      await setChannelReady(c.env, false, now);
      const message = err instanceof MailError ? err.message : "Sending failed";
      return apiError(c, 502, "provider_unavailable", message);
    }
    await setChannelReady(c.env, true, now);
    return c.body(null, 204);
  });
