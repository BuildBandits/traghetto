import { createSecretBox } from "@traghetto/security";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { dispatchDueProfiles } from "../src/sync/jobs";
import { login, resetDb, stubFetch, testApp } from "./helpers";

beforeEach(resetDb);

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

/** A Microsoft and a Google connection with a profile between them, and some activity. */
async function seed(app: ReturnType<typeof testApp>, cookie: string) {
  const { userId } = (await (await app.request("/api/v1/me", { cookie })).json()) as {
    userId: string;
  };
  const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
  for (const [id, provider] of [
    ["conn-ms", "microsoft"],
    ["conn-g", "google"],
  ] as const) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO connections (id, user_id, provider, provider_subject, email, access, granted_scopes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'readwrite', '', ?, ?)`,
      ).bind(id, userId, provider, `sub-${id}`, `alice@contoso.com`, NOW, NOW),
      env.DB.prepare(
        "INSERT INTO oauth_tokens (connection_id, refresh_token, updated_at) VALUES (?, ?, ?)",
      ).bind(id, await box.encrypt(`secret-rt-${id}`, "oauth-token", `oauth_tokens:${id}`), NOW),
    ]);
  }
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
         b_connection_id, b_calendar_id, b_calendar_name, options, created_at, updated_at)
       VALUES ('p1', ?, 'Work to family', 'conn-ms', 'cal-a', 'Calendar', 'conn-g', 'cal-b', 'Family', '{"prefix":""}', ?, ?)`,
    ).bind(userId, NOW, NOW),
    env.DB.prepare(
      `INSERT INTO sync_runs (id, profile_id, user_id, trigger, started_at) VALUES
         ('r-old', 'p1', ?1, 'manual', ?2), ('r-new', 'p1', ?1, 'manual', ?3)`,
    ).bind(userId, NOW - 10 * DAY, NOW - DAY),
  ]);
  return userId;
}

describe("your data", () => {
  it("exports settings, connections and profiles without tokens", async () => {
    const app = testApp(undefined, () => NOW);
    const cookie = await login(app);
    await seed(app, cookie);
    const res = await app.request("/api/v1/data/export", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("traghetto-export.json");
    const text = await res.text();
    expect(text).not.toContain("secret-rt");
    expect(text).not.toContain("v1.k1.");
    const body = JSON.parse(text);
    expect(body.connections).toHaveLength(2);
    expect(body.profiles[0]).toMatchObject({ name: "Work to family", options: { prefix: "" } });
    expect(body.emailReport).toBeNull();
  });

  it("exports the e-mail report without the code, and deletes it", async () => {
    const app = testApp(undefined, () => NOW);
    const cookie = await login(app);
    const userId = await seed(app, cookie);
    await env.DB.prepare(
      `INSERT INTO email_reports (user_id, status, frequency, weekday, hour, language, address,
         confirm_code_hash, confirm_expires_at, confirm_attempts, calendars, created_at, updated_at)
       VALUES (?, 'pending', 'daily', NULL, 7, 'en', 'alice@contoso.com', 'hash-value-1', ?, 2,
         '[{"connectionId":"conn-g","calendarId":"primary","name":"Home"}]', ?, ?)`,
    )
      .bind(userId, NOW + 1000, NOW, NOW)
      .run();
    const text = await (await app.request("/api/v1/data/export", { cookie })).text();
    expect(text).not.toContain("hash-value-1");
    expect(text).not.toContain("confirm");
    expect(JSON.parse(text).emailReport).toEqual({
      status: "pending",
      frequency: "daily",
      weekday: null,
      hour: 7,
      language: "en",
      address: "alice@contoso.com",
      calendars: [{ connectionId: "conn-g", calendarId: "primary", name: "Home" }],
      includeBirthdays: false,
    });
    const del = await app.request("/api/v1/data/delete", {
      method: "POST",
      cookie,
      json: { confirm: "DELETE" },
    });
    expect(del.status).toBe(204);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM email_reports").first<{
      n: number;
    }>();
    expect(n!.n).toBe(0);
  });

  it("deletes connections, profiles and activity, revoking Google, after confirmation", async () => {
    const revoked: string[] = [];
    const fetchFn = stubFetch({
      "https://oauth2.googleapis.com/revoke": async (req) => {
        revoked.push(await req.text());
        return new Response(null, { status: 200 });
      },
    });
    const app = testApp(fetchFn, () => NOW);
    const cookie = await login(app);
    await seed(app, cookie);
    const unconfirmed = await app.request("/api/v1/data/delete", {
      method: "POST",
      cookie,
      json: { confirm: "yes" },
    });
    expect(unconfirmed.status).toBe(400);
    const res = await app.request("/api/v1/data/delete", {
      method: "POST",
      cookie,
      json: { confirm: "DELETE" },
    });
    expect(res.status).toBe(204);
    expect(revoked).toHaveLength(1);
    for (const t of ["connections", "oauth_tokens", "sync_profiles", "sync_runs"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>();
      expect(row!.n, t).toBe(0);
    }
    // Still signed in: sign-in methods are not part of the deleted data.
    expect((await app.request("/api/v1/me", { cookie })).status).toBe(200);
  });

  it("keeps activity for the chosen number of days", async () => {
    const app = testApp(undefined, () => NOW);
    const cookie = await login(app);
    await seed(app, cookie);
    const patch = await app.request("/api/v1/settings", {
      method: "PATCH",
      cookie,
      json: { activityRetentionDays: 7 },
    });
    expect(await patch.json()).toEqual({ timeZone: null, activityRetentionDays: 7 });
    expect(
      (
        await app.request("/api/v1/settings", {
          method: "PATCH",
          cookie,
          json: { activityRetentionDays: 8 },
        })
      ).status,
    ).toBe(400);
    await dispatchDueProfiles(env, NOW);
    const { results } = await env.DB.prepare("SELECT id FROM sync_runs").all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["r-new"]);
    // The same cleanup removes ended sessions; the active one stays.
    await env.DB.prepare("UPDATE sessions SET revoked_at = 1 WHERE token_hash = 'x'").run();
    const ended = await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>();
    expect(ended!.n).toBe(1);
  });
});
