import { localParts, nextReportAt } from "@traghetto/core";
import type { ReportCalendar, ReportJobMessage, ReportSettings } from "@traghetto/shared";
import { sha256Hex } from "@traghetto/security";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireUser } from "../auth";
import { type AppEnv, apiError, parseBody } from "../context";
import { mailSender, readChannel } from "../mail/channel";
import { readSettings } from "../settings";
import { buildReport } from "./jobs";

const CODE_TTL_MS = 30 * 60_000;
const MAX_ATTEMPTS = 5;
const RESEND_GAP_MS = 60_000;
// Manual "send now": one request per user every 5 minutes (the daily send quota is shared).
const SEND_NOW_GAP_MS = 5 * 60_000;

// Bound to the user so a hash from one account is useless in another.
const codeHash = (userId: string, code: string) => sha256Hex(`${userId}:${code}`);
// The code mail is sent right after confirm_expires_at is set, so this is its send time.
const codeSentAt = (row: ReportRow) => (row.confirm_expires_at ?? 0) - CODE_TTL_MS;
export const MAX_REPORT_CALENDARS = 10;

export interface ReportRow {
  user_id: string;
  status: "pending" | "active" | "suspended";
  frequency: "daily" | "weekly";
  weekday: number | null;
  hour: number;
  language: "en" | "it";
  address: string;
  confirm_code_hash: string | null;
  confirm_expires_at: number | null;
  confirm_attempts: number;
  calendars: string;
  include_birthdays: number;
  last_sent_period: string | null;
  last_report_at: number | null;
  suspended_reason: string | null;
  manual_requested_at: number | null;
  updated_at: number;
}

export async function readReport(env: Env, userId: string): Promise<ReportRow | null> {
  return env.DB.prepare("SELECT * FROM email_reports WHERE user_id = ?")
    .bind(userId)
    .first<ReportRow>();
}

async function view(env: Env, row: ReportRow | null, now: number): Promise<ReportSettings> {
  const channel = await readChannel(env);
  const channelReady = channel?.ready ?? false;
  const channelConfigured = channel !== null;
  if (!row) {
    return {
      status: "off",
      frequency: "daily",
      weekday: null,
      hour: 7,
      language: "en",
      address: null,
      calendars: [],
      includeBirthdays: false,
      suspendedReason: null,
      channelReady,
      channelConfigured,
      lastSentAt: null,
      nextAt: null,
    };
  }
  const { timeZone } = await readSettings(env, row.user_id);
  const nextAt =
    row.status === "active" && channelReady && timeZone
      ? nextReportAt(
          {
            frequency: row.frequency,
            weekday: row.weekday,
            hour: row.hour,
            lastSentPeriod: row.last_sent_period,
          },
          timeZone,
          now,
        )
      : null;
  return {
    status: row.status,
    frequency: row.frequency,
    weekday: row.weekday,
    hour: row.hour,
    language: row.language,
    address: row.address,
    calendars: JSON.parse(row.calendars) as ReportCalendar[],
    includeBirthdays: row.include_birthdays === 1,
    suspendedReason: row.suspended_reason,
    channelReady,
    channelConfigured,
    lastSentAt: row.last_report_at,
    nextAt,
  };
}

const Body = z.object({
  frequency: z.enum(["daily", "weekly"]),
  weekday: z.nullable(z.number().check(z.int(), z.minimum(1), z.maximum(7))),
  hour: z.number().check(z.int(), z.minimum(0), z.maximum(23)),
  language: z.enum(["en", "it"]),
  address: z
    .string()
    .check(z.trim(), z.maxLength(254), z.regex(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/)),
  calendars: z
    .array(
      z.object({
        connectionId: z.string().check(z.maxLength(64)),
        calendarId: z.string().check(z.minLength(1), z.maxLength(512)),
        name: z.string().check(z.maxLength(200)),
      }),
    )
    .check(z.minLength(1), z.maxLength(MAX_REPORT_CALENDARS)),
  // Absent: keep the saved choice (off for a new report).
  includeBirthdays: z.optional(z.boolean()),
});

// Rejection sampling: a plain modulo would make some codes slightly more likely.
const CODE_LIMIT = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
function newCode(): string {
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= CODE_LIMIT);
  return String(buf[0]! % 1_000_000).padStart(6, "0");
}

async function sendCode(
  env: Env,
  now: number,
  to: string,
  language: "en" | "it",
  code: string,
): Promise<void> {
  const sender = await mailSender(env, new Date(now), { requireReady: true });
  if (!sender) throw new Error("No mail channel");
  const text =
    language === "it"
      ? `Il tuo codice per attivare il report di Traghetto è ${code}. Scade tra 30 minuti.`
      : `Your code to turn on the Traghetto report is ${code}. It expires in 30 minutes.`;
  await sender.send({
    to,
    subject:
      language === "it" ? "Traghetto: conferma l'indirizzo" : "Traghetto: confirm your address",
    text,
    html: `<p>${text}</p>`,
  });
}

export const reportRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) =>
    c.json<ReportSettings>(
      await view(c.env, await readReport(c.env, c.var.userId), c.var.deps.now()),
    ),
  )
  .put("/", async (c) => {
    const body = await parseBody(c, Body);
    if (!body || (body.frequency === "weekly") !== (body.weekday !== null)) {
      return apiError(c, 400, "invalid_request", "Invalid report settings");
    }
    if (!(await readChannel(c.env))?.ready)
      return apiError(c, 409, "invalid_request", "No mail channel is ready");
    if (!(await readSettings(c.env, c.var.userId)).timeZone)
      return apiError(c, 409, "invalid_request", "Set a time zone first");
    const ids = [...new Set(body.calendars.map((x) => x.connectionId))];
    const { results } = await c.env.DB.prepare(
      `SELECT id FROM connections WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
    )
      .bind(c.var.userId, ...ids)
      .all<{ id: string }>();
    if (results.length !== ids.length)
      return apiError(c, 400, "invalid_request", "Unknown calendar");

    const now = c.var.deps.now();
    const current = await readReport(c.env, c.var.userId);
    const addressChanged = current?.address.toLowerCase() !== body.address.toLowerCase();
    if (addressChanged && current && now - codeSentAt(current) < RESEND_GAP_MS)
      return apiError(c, 429, "rate_limited", "Wait a minute");
    const code = addressChanged ? newCode() : null;
    const status = addressChanged
      ? "pending"
      : current!.status === "suspended"
        ? "active"
        : current!.status;
    await c.env.DB.prepare(
      `INSERT INTO email_reports (user_id, status, frequency, weekday, hour, language, address,
         confirm_code_hash, confirm_expires_at, confirm_attempts, calendars, include_birthdays,
         last_sent_period, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?12, NULL, ?11, ?11)
       ON CONFLICT (user_id) DO UPDATE SET status = excluded.status, frequency = excluded.frequency,
         weekday = excluded.weekday, hour = excluded.hour, language = excluded.language,
         address = excluded.address, calendars = excluded.calendars,
         include_birthdays = excluded.include_birthdays,
         suspended_reason = NULL, updated_at = excluded.updated_at,
         confirm_code_hash = COALESCE(excluded.confirm_code_hash, email_reports.confirm_code_hash),
         confirm_expires_at = COALESCE(excluded.confirm_expires_at, email_reports.confirm_expires_at),
         confirm_attempts = CASE WHEN excluded.confirm_code_hash IS NULL THEN email_reports.confirm_attempts ELSE 0 END,
         last_sent_period = CASE WHEN excluded.confirm_code_hash IS NULL THEN email_reports.last_sent_period ELSE NULL END`,
    )
      .bind(
        c.var.userId,
        status,
        body.frequency,
        body.weekday,
        body.hour,
        body.language,
        body.address,
        code ? await codeHash(c.var.userId, code) : null,
        code ? now + CODE_TTL_MS : null,
        JSON.stringify(body.calendars),
        now,
        (body.includeBirthdays ?? current?.include_birthdays === 1) ? 1 : 0,
      )
      .run();
    if (code) {
      try {
        await sendCode(c.env, now, body.address, body.language, code);
      } catch {
        return apiError(
          c,
          502,
          "provider_unavailable",
          "The confirmation e-mail could not be sent",
        );
      }
    }
    return c.json<ReportSettings>(
      await view(c.env, await readReport(c.env, c.var.userId), c.var.deps.now()),
    );
  })
  .post("/confirm", async (c) => {
    const body = await parseBody(c, z.object({ code: z.string().check(z.regex(/^\d{6}$/)) }));
    const row = await readReport(c.env, c.var.userId);
    if (!body || !row || row.status !== "pending" || !row.confirm_code_hash) {
      return apiError(c, 400, "invalid_request", "Nothing to confirm");
    }
    const now = c.var.deps.now();
    if (row.confirm_attempts >= MAX_ATTEMPTS || (row.confirm_expires_at ?? 0) < now) {
      return apiError(c, 429, "rate_limited", "Code expired or too many attempts: send a new one");
    }
    // Count the attempt atomically before comparing (parallel guesses).
    const counted = await c.env.DB.prepare(
      "UPDATE email_reports SET confirm_attempts = confirm_attempts + 1 WHERE user_id = ? AND confirm_code_hash = ? AND confirm_attempts < ?",
    )
      .bind(c.var.userId, row.confirm_code_hash, MAX_ATTEMPTS)
      .run();
    if (counted.meta.changes === 0) {
      // Either the attempts ran out or the code was replaced after we read the row.
      const fresh = await readReport(c.env, c.var.userId);
      return fresh?.confirm_code_hash === row.confirm_code_hash
        ? apiError(c, 429, "rate_limited", "Too many attempts")
        : apiError(c, 409, "invalid_request", "The address changed: confirm the new code");
    }
    if ((await codeHash(c.var.userId, body.code)) !== row.confirm_code_hash) {
      return apiError(c, 400, "invalid_request", "Wrong code");
    }
    const activated = await c.env.DB.prepare(
      "UPDATE email_reports SET status = 'active', confirm_code_hash = NULL, confirm_expires_at = NULL, updated_at = ? WHERE user_id = ? AND confirm_code_hash = ?",
    )
      .bind(now, c.var.userId, row.confirm_code_hash)
      .run();
    if (activated.meta.changes === 0)
      return apiError(c, 409, "invalid_request", "The address changed: confirm the new code");
    return c.json<ReportSettings>(
      await view(c.env, await readReport(c.env, c.var.userId), c.var.deps.now()),
    );
  })
  .post("/resend", async (c) => {
    const row = await readReport(c.env, c.var.userId);
    if (!row || row.status !== "pending")
      return apiError(c, 400, "invalid_request", "Nothing to confirm");
    const now = c.var.deps.now();
    if (now - codeSentAt(row) < RESEND_GAP_MS)
      return apiError(c, 429, "rate_limited", "Wait a minute");
    const code = newCode();
    await c.env.DB.prepare(
      "UPDATE email_reports SET confirm_code_hash = ?, confirm_expires_at = ?, confirm_attempts = 0, updated_at = ? WHERE user_id = ?",
    )
      .bind(await codeHash(c.var.userId, code), now + CODE_TTL_MS, now, c.var.userId)
      .run();
    try {
      await sendCode(c.env, now, row.address, row.language, code);
    } catch {
      return apiError(c, 502, "provider_unavailable", "The confirmation e-mail could not be sent");
    }
    return c.body(null, 204);
  })
  .get("/preview", async (c) => {
    // Reads the calendars on demand, like the scheduled send; nothing is stored or sent.
    const row = await readReport(c.env, c.var.userId);
    if (!row) return apiError(c, 400, "invalid_request", "The report is off");
    const { timeZone } = await readSettings(c.env, c.var.userId);
    if (!timeZone) return apiError(c, 409, "invalid_request", "Set a time zone first");
    const period = localParts(c.var.deps.now(), timeZone).date;
    const { mail } = await buildReport(c.env, c.var.deps, row, period, timeZone);
    // Shown in a sandboxed iframe: inline styles and images only, never scripts.
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https:; sandbox",
    );
    return c.html(
      `<!doctype html><html><head><meta charset="utf-8"><title>${mail.subject.replace(/[&<>"']/g, "")}</title></head>` +
        `<body style="margin:0;padding:16px;background:#fff">${mail.html}</body></html>`,
    );
  })
  .post("/send-now", async (c) => {
    // Same content as the scheduled report for today; last_sent_period is left alone.
    const row = await readReport(c.env, c.var.userId);
    if (!row || row.status !== "active")
      return apiError(c, 400, "invalid_request", "The report is not active");
    if (!(await readChannel(c.env))?.ready)
      return apiError(c, 409, "invalid_request", "No mail channel is ready");
    const { timeZone } = await readSettings(c.env, c.var.userId);
    if (!timeZone) return apiError(c, 409, "invalid_request", "Set a time zone first");
    const now = c.var.deps.now();
    // Conditional claim: parallel clicks enqueue one report.
    const claimed = await c.env.DB.prepare(
      "UPDATE email_reports SET manual_requested_at = ?1 WHERE user_id = ?2 AND (manual_requested_at IS NULL OR manual_requested_at <= ?3)",
    )
      .bind(now, c.var.userId, now - SEND_NOW_GAP_MS)
      .run();
    if (claimed.meta.changes === 0) return apiError(c, 429, "rate_limited", "Wait a few minutes");
    try {
      await c.env.SYNC_QUEUE.send({
        kind: "report",
        userId: c.var.userId,
        period: localParts(now, timeZone).date,
      } satisfies ReportJobMessage);
    } catch {
      await c.env.DB.prepare("UPDATE email_reports SET manual_requested_at = ?1 WHERE user_id = ?2")
        .bind(row.manual_requested_at, c.var.userId)
        .run();
      return apiError(c, 502, "provider_unavailable", "The report could not be queued");
    }
    return c.body(null, 202);
  })
  .delete("/", async (c) => {
    // Deleting and re-creating must not dodge the 1-per-minute limit on confirmation mails.
    const row = await readReport(c.env, c.var.userId);
    if (row?.status === "pending" && c.var.deps.now() - codeSentAt(row) < RESEND_GAP_MS)
      return apiError(c, 429, "rate_limited", "Wait a minute");
    await c.env.DB.prepare("DELETE FROM email_reports WHERE user_id = ?").bind(c.var.userId).run();
    return c.body(null, 204);
  });
