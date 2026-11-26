import { ACTIVITY_RETENTION_DAYS, type UserSettings } from "@calendarbridge/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireUser } from "./auth";
import { type AppEnv, apiError, parseBody } from "./context";

/** True if the runtime's ICU data knows this IANA zone. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const Body = z.object({
  timeZone: z.optional(
    z.string().check(z.minLength(1), z.maxLength(64), z.refine(isValidTimeZone)),
  ),
  activityRetentionDays: z.optional(z.union(ACTIVITY_RETENTION_DAYS.map((d) => z.literal(d)))),
});

export async function readSettings(env: Env, userId: string): Promise<UserSettings> {
  const row = await env.DB.prepare(
    "SELECT time_zone, activity_retention_days FROM user_settings WHERE user_id = ?",
  )
    .bind(userId)
    .first<{
      time_zone: string | null;
      activity_retention_days: UserSettings["activityRetentionDays"];
    }>();
  return {
    timeZone: row?.time_zone ?? null,
    activityRetentionDays: row?.activity_retention_days ?? 30,
  };
}

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => c.json<UserSettings>(await readSettings(c.env, c.var.userId)))
  .patch("/", async (c) => {
    const body = await parseBody(c, Body);
    if (!body) return apiError(c, 400, "invalid_request", "Invalid settings");
    const current = await readSettings(c.env, c.var.userId);
    const next: UserSettings = {
      timeZone: body.timeZone ?? current.timeZone,
      activityRetentionDays: body.activityRetentionDays ?? current.activityRetentionDays,
    };
    await c.env.DB.prepare(
      `INSERT INTO user_settings (user_id, time_zone, activity_retention_days, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (user_id) DO UPDATE SET time_zone = excluded.time_zone,
         activity_retention_days = excluded.activity_retention_days, updated_at = excluded.updated_at`,
    )
      .bind(c.var.userId, next.timeZone, next.activityRetentionDays, c.var.deps.now())
      .run();
    return c.json<UserSettings>(next);
  });
