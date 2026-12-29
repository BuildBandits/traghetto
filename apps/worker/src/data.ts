import type { DataExport, ReportCalendar, SourceId } from "@traghetto/shared";
import { Hono } from "hono";
import * as z from "zod/mini";
import pkg from "../package.json";
import { requireRecentSignIn, requireUser } from "./auth";
import { removeConnection } from "./connections";
import { type AppEnv, apiError, parseBody } from "./context";
import { readReport } from "./report/routes";
import { readSettings } from "./settings";

// Settings → Your data: export without secrets, and deletion of the user's synchronization data.

const DeleteBody = z.object({ confirm: z.literal("DELETE") });

export const dataRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/export", async (c) => {
    const userId = c.var.userId;
    const [settings, report, connections, profiles] = await Promise.all([
      readSettings(c.env, userId),
      readReport(c.env, userId),
      c.env.DB.prepare(
        "SELECT kind AS provider, email, display_name, access FROM connections WHERE user_id = ? ORDER BY created_at",
      )
        .bind(userId)
        .all<{
          provider: SourceId;
          email: string | null;
          display_name: string | null;
          access: string;
        }>(),
      // Profile rows hold only names, calendar ids and options; tokens live in oauth_tokens.
      c.env.DB.prepare(
        `SELECT p.name, p.direction, p.enabled, p.sync_interval_minutes, p.options,
                p.a_calendar_id, p.a_calendar_name, p.b_calendar_id, p.b_calendar_name,
                p.window_past_days, p.window_future_days, a.kind AS a_provider, b.kind AS b_provider,
                p.created_at
           FROM sync_profiles p
           JOIN connections a ON a.id = p.a_connection_id
           JOIN connections b ON b.id = p.b_connection_id
          WHERE p.user_id = ? ORDER BY p.created_at`,
      )
        .bind(userId)
        .all<Record<string, unknown>>(),
    ]);
    const body: DataExport = {
      exportedAt: new Date(c.var.deps.now()).toISOString(),
      version: pkg.version,
      settings,
      connections: connections.results.map((r) => ({
        provider: r.provider,
        email: r.email,
        displayName: r.display_name,
        access: r.access,
      })),
      emailReport: report && {
        status: report.status,
        frequency: report.frequency,
        weekday: report.weekday,
        hour: report.hour,
        language: report.language,
        address: report.address,
        calendars: JSON.parse(report.calendars) as ReportCalendar[],
        includeBirthdays: report.include_birthdays === 1,
      },
      profiles: profiles.results.map((p) => ({
        ...p,
        options: typeof p.options === "string" ? (JSON.parse(p.options) as unknown) : p.options,
        enabled: p.enabled === 1,
        created_at: new Date(p.created_at as number).toISOString(),
      })),
    };
    c.header("Content-Disposition", 'attachment; filename="traghetto-export.json"');
    return c.json(body);
  })

  /**
   * Deletes the user's connections (revoking Google grants), profiles, mappings, activity,
   * conflicts and settings. Sign-in methods and the app registrations stay; calendar events stay.
   */
  .post("/delete", requireRecentSignIn, async (c) => {
    const body = await parseBody(c, DeleteBody);
    if (!body) return apiError(c, 400, "invalid_request", "Type DELETE to confirm");
    const userId = c.var.userId;
    const { results } = await c.env.DB.prepare(
      "SELECT id, kind AS provider FROM connections WHERE user_id = ?",
    )
      .bind(userId)
      .all<{ id: string; provider: SourceId }>();
    for (const conn of results) await removeConnection(c.env, c.var.deps, userId, conn);
    await c.env.DB.batch(
      [
        "sync_profiles",
        "sync_runs",
        "sync_conflicts",
        "sync_jobs",
        "user_settings",
        "email_reports",
      ].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(userId)),
    );
    return c.body(null, 204);
  });
