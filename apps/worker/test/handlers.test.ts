import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  env,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { MailError, setMailTransportForTests } from "../src/mail/sender";
import { login, resetDb, testApp } from "./helpers";

beforeEach(resetDb);
afterEach(() => setMailTransportForTests(null));

describe("scheduled and queue handlers", () => {
  it("scheduler tick with no profiles dispatches nothing", async () => {
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_jobs").first("n")).toBe(0);
  });

  it("scheduled still dispatches syncs when the report dispatch throws", async () => {
    // Real failure, not a stub: with the table gone, the dispatch query throws.
    await login(testApp());
    const userId = (await env.DB.prepare("SELECT id FROM users").first<{ id: string }>())!.id;
    await env.DB.prepare(
      `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
       VALUES ('c1', ?1, 'google', 'sub-1', 'read', '', 0, 0)`,
    )
      .bind(userId)
      .run();
    await env.DB.prepare(
      `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
         b_connection_id, b_calendar_id, b_calendar_name, options, enabled, created_at, updated_at)
       VALUES ('p1', ?1, 'P', 'c1', 'a', 'A', 'c1', 'b', 'B', '{}', 1, 0, 0)`,
    )
      .bind(userId)
      .run();
    await env.DB.prepare("ALTER TABLE email_reports RENAME TO email_reports_x").run();
    try {
      const ctx = createExecutionContext();
      await worker.scheduled!(createScheduledController({ cron: "*/5 * * * *" }), env, ctx);
      await waitOnExecutionContext(ctx);
    } finally {
      await env.DB.prepare("ALTER TABLE email_reports_x RENAME TO email_reports").run();
    }
    // The due profile was claimed (next_run_at set) and queued: the sync dispatch ran.
    expect(
      await env.DB.prepare("SELECT next_run_at FROM sync_profiles WHERE id = 'p1'").first(
        "next_run_at",
      ),
    ).not.toBeNull();
  });

  it("queue consumer acknowledges messages for unknown profiles", async () => {
    const batch = createMessageBatch("traghetto-sync", [
      {
        id: "m1",
        timestamp: new Date(),
        attempts: 1,
        body: { profileId: "missing", trigger: "schedule" as const },
      },
    ]);
    const ctx = createExecutionContext();
    await worker.queue!(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m1"]);
  });

  async function reportBatch(userId = "missing") {
    const batch = createMessageBatch("traghetto-sync", [
      {
        id: "r1",
        timestamp: new Date(),
        attempts: 1,
        body: { kind: "report" as const, userId, period: "2026-12-10" },
      },
    ]);
    const ctx = createExecutionContext();
    await worker.queue!(batch, env, ctx);
    return getQueueResult(batch, ctx);
  }

  it("acks a report message that has nothing to send", async () => {
    const result = await reportBatch();
    expect(result.explicitAcks).toEqual(["r1"]);
    expect(result.retryMessages).toEqual([]);
  });

  it("retries a report message after a temporary send failure", async () => {
    const now = Date.now();
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", {
      method: "PUT",
      cookie,
      json: {
        kind: "smtp",
        from: "report@contoso.com",
        smtp: {
          host: "smtp.example.com",
          port: 465,
          tls: "implicit",
          user: "u",
          password: "secret-value-1",
        },
      },
    });
    setMailTransportForTests(async () => {});
    await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "admin@contoso.com" },
    });
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO user_settings (user_id, time_zone, updated_at) SELECT id, 'Europe/Rome', ?1 FROM users",
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO email_reports (user_id, status, frequency, hour, language, address, calendars, created_at, updated_at)
         SELECT id, 'active', 'daily', 7, 'en', 'alice@contoso.com', '[]', ?1, ?1 FROM users`,
      ).bind(now),
    ]);
    const userId = (await env.DB.prepare("SELECT id FROM users").first<{ id: string }>())!.id;
    setMailTransportForTests(async () => {
      throw new MailError("temporary", "421 try later");
    });
    const result = await reportBatch(userId);
    expect(result.retryMessages).toEqual([{ msgId: "r1" }]);
    expect(result.explicitAcks).toEqual([]);
  });
});
