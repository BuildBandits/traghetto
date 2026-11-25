import { acquireJobLease, releaseJobLease } from "@calendarbridge/database";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

const T0 = 1_000_000;
const TTL = 60_000;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sync_jobs"),
    env.DB.prepare("DELETE FROM sync_profiles"),
    env.DB.prepare("DELETE FROM connections"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('u1', 0, 0)"),
    env.DB.prepare(
      `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
       VALUES ('ca', 'u1', 'microsoft', 'sa', 'read', '', 0, 0),
              ('cb', 'u1', 'google', 'sb', 'readwrite', '', 0, 0)`,
    ),
    env.DB.prepare(
      `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
         b_connection_id, b_calendar_id, b_calendar_name, options, created_at, updated_at)
       VALUES ('p1', 'u1', 'Work to family', 'ca', 'cal-a', 'Work', 'cb', 'cal-b', 'Family', '{}', 0, 0)`,
    ),
    env.DB.prepare(
      `INSERT INTO sync_jobs (id, profile_id, user_id, status, created_at, updated_at)
       VALUES ('j1', 'p1', 'u1', 'queued', 0, 0)`,
    ),
  ]);
});

describe("job leases", () => {
  it("only one owner wins while the lease is valid", async () => {
    expect(await acquireJobLease(env.DB, "j1", "a", T0, TTL)).toBe(true);
    expect(await acquireJobLease(env.DB, "j1", "b", T0 + 1, TTL)).toBe(false);
  });

  it("an expired lease can be taken over", async () => {
    expect(await acquireJobLease(env.DB, "j1", "a", T0, TTL)).toBe(true);
    expect(await acquireJobLease(env.DB, "j1", "b", T0 + TTL + 1, TTL)).toBe(true);
  });

  it("only the owner can release, and a finished job cannot be re-acquired", async () => {
    await acquireJobLease(env.DB, "j1", "a", T0, TTL);
    expect(await releaseJobLease(env.DB, "j1", "b", T0 + 1, "succeeded")).toBe(false);
    expect(await releaseJobLease(env.DB, "j1", "a", T0 + 1, "succeeded")).toBe(true);
    expect(await acquireJobLease(env.DB, "j1", "c", T0 + 2, TTL)).toBe(false);
  });

  it("a deferred job can be resumed", async () => {
    await acquireJobLease(env.DB, "j1", "a", T0, TTL);
    await releaseJobLease(env.DB, "j1", "a", T0 + 1, "deferred");
    expect(await acquireJobLease(env.DB, "j1", "b", T0 + 2, TTL)).toBe(true);
  });

  it("allows only one active job per profile", async () => {
    await expect(
      env.DB.prepare(
        `INSERT INTO sync_jobs (id, profile_id, user_id, status, created_at, updated_at)
         VALUES ('j2', 'p1', 'u1', 'queued', 0, 0)`,
      ).run(),
    ).rejects.toThrow(/UNIQUE/);
  });
});
