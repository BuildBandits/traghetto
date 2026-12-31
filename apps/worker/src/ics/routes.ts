import { ProviderError } from "@traghetto/core";
import { readFeed } from "@traghetto/provider-ics";
import { Hono } from "hono";
import * as z from "zod/mini";
import { requireUser } from "../auth";
import { type AppContext, type AppEnv, apiError, parseBody, randomId } from "../context";
import { secretBox } from "../instance";
import { fetchIcs, normalizeIcsUrl } from "./fetch";
import { icsUrlAad } from "./link";

const Link = z.string().check(z.trim(), z.minLength(1), z.maxLength(2048));
const AddBody = z.object({
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(100)),
  url: Link,
});
const ReplaceBody = z.object({ url: Link });

/** Reads the link once: the number of events in it, or the response that says what is wrong. */
async function check(c: AppContext, input: string) {
  const url = normalizeIcsUrl(input);
  if (!url) {
    return { failure: apiError(c, 400, "invalid_request", "Not a public https calendar link") };
  }
  try {
    const now = new Date(c.var.deps.now()).toISOString();
    const text = await fetchIcs(c.var.deps.fetch, url);
    return {
      url,
      events: readFeed(text, { timeMin: now, timeMax: now }, { calendarId: "" }).total,
    };
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    console.warn(
      JSON.stringify({ event: "ics_check_failed", category: err.category, status: err.status }),
    );
    return { failure: apiError(c, 502, err.category, "The calendar link could not be read") };
  }
}

/** Calendar links (ADR 0015), under /api/v1/connections. The link is write-only. */
export const icsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .post("/ics", async (c) => {
    const body = await parseBody(c, AddBody);
    if (!body) return apiError(c, 400, "invalid_request", "A name and a link are required");
    const checked = await check(c, body.url);
    if ("failure" in checked) return checked.failure;
    const id = randomId();
    const now = c.var.deps.now();
    const sealed = await (await secretBox(c.env)).encrypt(checked.url, "ics-url", icsUrlAad(id));
    // provider is a placeholder: the generated column kind is 'ics' (migration 0022).
    await c.env.DB.prepare(
      `INSERT INTO connections (id, user_id, provider, provider_subject, display_name, access,
         granted_scopes, ics_url, created_at, updated_at)
       VALUES (?1, ?2, 'microsoft', ?3, ?4, 'read', '', ?5, ?6, ?6)`,
    )
      .bind(id, c.var.userId, `ics:${id}`, body.name, sealed, now)
      .run();
    return c.json({ id, events: checked.events }, 201);
  })
  // A calendar published again gets a new link. Profiles and copies stay.
  .put("/:id/ics", async (c) => {
    const body = await parseBody(c, ReplaceBody);
    if (!body) return apiError(c, 400, "invalid_request", "A link is required");
    const id = c.req.param("id");
    const conn = await c.env.DB.prepare(
      "SELECT id FROM connections WHERE id = ? AND user_id = ? AND kind = 'ics'",
    )
      .bind(id, c.var.userId)
      .first();
    if (!conn) return apiError(c, 404, "not_found", "Calendar link not found");
    const checked = await check(c, body.url);
    if ("failure" in checked) return checked.failure;
    const now = c.var.deps.now();
    const sealed = await (await secretBox(c.env)).encrypt(checked.url, "ics-url", icsUrlAad(id));
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE connections SET ics_url = ?, updated_at = ? WHERE id = ?").bind(
        sealed,
        now,
        id,
      ),
      // Profiles that failed or stopped on the old link run at the next tick.
      c.env.DB.prepare(
        `UPDATE sync_profiles SET health_status = 'unknown', health_reason = NULL, next_run_at = ?1,
           updated_at = ?1
          WHERE a_connection_id = ?2 AND user_id = ?3
            AND health_reason IN ('feed_unavailable', 'feed_invalid', 'empty_feed_confirmation')`,
      ).bind(now, id, c.var.userId),
    ]);
    return c.json({ events: checked.events });
  });
