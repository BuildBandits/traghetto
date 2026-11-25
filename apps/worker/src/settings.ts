import type { UserSettings } from "@calendarbridge/shared";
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
  timeZone: z.string().check(z.minLength(1), z.maxLength(64), z.refine(isValidTimeZone)),
});

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const tz = await c.env.DB.prepare("SELECT time_zone FROM user_settings WHERE user_id = ?")
      .bind(c.var.userId)
      .first<string | null>("time_zone");
    return c.json<UserSettings>({ timeZone: tz ?? null });
  })
  .patch("/", async (c) => {
    const body = await parseBody(c, Body);
    if (!body) return apiError(c, 400, "invalid_request", "Unknown time zone");
    await c.env.DB.prepare(
      `INSERT INTO user_settings (user_id, time_zone, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (user_id) DO UPDATE SET time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
    )
      .bind(c.var.userId, body.timeZone, c.var.deps.now())
      .run();
    return c.json<UserSettings>({ timeZone: body.timeZone });
  });
