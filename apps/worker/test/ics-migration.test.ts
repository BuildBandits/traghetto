import { applyD1Migrations, env } from "cloudflare:test";
import { expect, it } from "vitest";

// The connections table has dependants with ON DELETE CASCADE: a migration that rebuilt it would
// delete every profile. This one must leave an installation in use untouched.
it("adds calendar links without losing anything", async () => {
  const migrations = env.TEST_MIGRATIONS;
  const index = migrations.findIndex((m) => m.name.startsWith("0022_"));
  expect(index).toBeGreaterThan(0);

  // Back to an empty database, then up to the version before.
  for (let left = 1, round = 0; left > 0 && round < 10; round++) {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'",
    ).all<{ name: string }>();
    left = results.length;
    for (const { name } of results) {
      await env.DB.prepare(`DROP TABLE "${name}"`)
        .run()
        .catch(() => undefined);
    }
  }
  await applyD1Migrations(env.DB, migrations.slice(0, index));

  await env.DB.batch(
    [
      "INSERT INTO users (id, created_at, updated_at) VALUES ('u', 1, 1)",
      `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
       VALUES ('m', 'u', 'microsoft', 's1', 'readwrite', '', 1, 1), ('g', 'u', 'google', 's2', 'readwrite', '', 1, 1)`,
      "INSERT INTO oauth_tokens (connection_id, refresh_token, updated_at) VALUES ('m', 'x', 1), ('g', 'x', 1)",
      `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
         b_connection_id, b_calendar_id, b_calendar_name, options, created_at, updated_at)
       VALUES ('p', 'u', 'P', 'm', 'a', 'A', 'g', 'b', 'B', '{}', 1, 1)`,
      `INSERT INTO sync_jobs (id, profile_id, user_id, status, created_at, updated_at)
       VALUES ('j', 'p', 'u', 'succeeded', 1, 1)`,
      "INSERT INTO sync_runs (id, profile_id, user_id, trigger, started_at) VALUES ('r', 'p', 'u', 'manual', 1)",
      `INSERT INTO event_mappings (profile_id, source_event_id, dest_event_id, content_hash, source_start, created_at, updated_at)
       VALUES ('p', 'e', 'd', 'h', '2026-12-01', 1, 1)`,
    ].map((sql) => env.DB.prepare(sql)),
  );

  await applyD1Migrations(env.DB, migrations);

  for (const [table, rows] of Object.entries({
    connections: 2,
    oauth_tokens: 2,
    sync_profiles: 1,
    sync_jobs: 1,
    sync_runs: 1,
    event_mappings: 1,
  })) {
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"), table).toBe(rows);
  }
  const { results } = await env.DB.prepare(
    "SELECT provider, kind FROM connections ORDER BY id",
  ).all();
  expect(results).toEqual([
    { provider: "google", kind: "google" },
    { provider: "microsoft", kind: "microsoft" },
  ]);
});
