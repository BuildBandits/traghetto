import { createSecretBox } from "@traghetto/security";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingMail } from "../src/mail/mime";
import { MailError, setMailTransportForTests } from "../src/mail/sender";
import { dispatchDueReports, processReportMessage } from "../src/report/jobs";
import { login, resetDb, stubFetch, testApp } from "./helpers";

// 2026-12-10 07:30 in Rome.
const NOW = Date.parse("2026-12-10T06:30:00Z");
const GOOGLE = "https://www.googleapis.com/";
const EMPTY = { [GOOGLE]: () => Response.json({ items: [] }) };

afterEach(() => setMailTransportForTests(null));

describe("report jobs", () => {
  let sent: OutgoingMail[];
  let userId: string;
  const msg = () => ({ kind: "report" as const, userId, period: "2026-12-10" });
  const run = (routes: Parameters<typeof stubFetch>[0]) =>
    processReportMessage(env, { fetch: stubFetch(routes), now: () => NOW }, msg());

  beforeEach(async () => {
    await resetDb();
    sent = [];
    setMailTransportForTests(async (m) => {
      sent.push(m);
    });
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
    await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "admin@contoso.com" },
    });
    sent.length = 0;
    userId = (await env.DB.prepare("SELECT id FROM users").first<{ id: string }>())!.id;
    await env.DB.prepare(
      "INSERT INTO user_settings (user_id, time_zone, updated_at) VALUES (?, 'Europe/Rome', ?)",
    )
      .bind(userId, NOW)
      .run();
    const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
    const aad = "oauth_tokens:c1";
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
         VALUES ('c1', ?, 'google', 'sub-1', 'read', '', ?, ?)`,
      ).bind(userId, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO oauth_tokens (connection_id, refresh_token, access_token, access_expires_at, updated_at)
         VALUES ('c1', ?, ?, ?, ?)`,
      ).bind(
        await box.encrypt("rt", "oauth-token", aad),
        await box.encrypt("at", "oauth-token", aad),
        NOW + 3_600_000,
        NOW,
      ),
      env.DB.prepare(
        `INSERT INTO email_reports (user_id, status, frequency, weekday, hour, language, address, calendars, created_at, updated_at)
         VALUES (?, 'active', 'daily', NULL, 7, 'en', 'alice@contoso.com', ?, ?, ?)`,
      ).bind(
        userId,
        JSON.stringify([{ connectionId: "c1", calendarId: "primary", name: "Home" }]),
        NOW,
        NOW,
      ),
    ]);
  });

  it("dispatches a due report once per period", async () => {
    expect(await dispatchDueReports(env, NOW)).toBe(1);
    expect(await dispatchDueReports(env, NOW + 60_000)).toBe(0);
    const row = await env.DB.prepare("SELECT last_sent_period FROM email_reports").first<{
      last_sent_period: string;
    }>();
    expect(row?.last_sent_period).toBe("2026-12-10");
  });

  it("reads the calendars, drops copies and sends one e-mail", async () => {
    await run({
      [`${GOOGLE}calendar/v3/calendars/primary/events`]: () =>
        Response.json({
          items: [
            {
              id: "e1",
              status: "confirmed",
              summary: "Planning",
              start: { dateTime: "2026-12-10T09:00:00Z" },
              end: { dateTime: "2026-12-10T10:00:00Z" },
            },
            {
              id: "e2",
              status: "confirmed",
              summary: "Copy",
              start: { dateTime: "2026-12-10T11:00:00Z" },
              end: { dateTime: "2026-12-10T12:00:00Z" },
              extendedProperties: {
                private: { calendarbridgeProfile: "p1", calendarbridgeSource: "x" },
              },
            },
          ],
        }),
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("Planning");
    expect(sent[0]!.text).not.toContain("Copy");
  });

  it("sends without an unreadable calendar and says so", async () => {
    await run({ [GOOGLE]: () => new Response("{}", { status: 401 }) });
    expect(sent[0]!.text).toContain("Home");
    expect(sent[0]!.text).toContain("could not be read");
  });

  it("suspends the report when the address is rejected", async () => {
    setMailTransportForTests(async () => {
      throw new MailError("rejected", "550 no such user");
    });
    await run(EMPTY);
    const row = await env.DB.prepare("SELECT status, suspended_reason FROM email_reports").first();
    expect(row).toMatchObject({ status: "suspended", suspended_reason: "rejected" });
  });

  it("marks the channel not ready on an auth failure", async () => {
    setMailTransportForTests(async () => {
      throw new MailError("auth", "535 bad credentials");
    });
    await run(EMPTY);
    const channel = await env.DB.prepare(
      "SELECT value FROM instance_settings WHERE key = 'mail_channel'",
    ).first<{ value: string }>();
    expect(JSON.parse(channel!.value).ready).toBe(false);
  });

  it("marks the channel not ready when the stored secret cannot be read", async () => {
    await env.DB.prepare(
      "UPDATE instance_settings SET value = 'garbage' WHERE key = 'mail_smtp'",
    ).run();
    await run(EMPTY);
    expect(sent).toHaveLength(0);
    const channel = await env.DB.prepare(
      "SELECT value FROM instance_settings WHERE key = 'mail_channel'",
    ).first<{ value: string }>();
    expect(JSON.parse(channel!.value).ready).toBe(false);
  });

  it("throws on a temporary failure so the queue retries", async () => {
    setMailTransportForTests(async () => {
      throw new MailError("temporary", "421 try later");
    });
    await expect(run(EMPTY)).rejects.toBeInstanceOf(MailError);
  });
});
