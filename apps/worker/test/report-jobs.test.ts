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

  it("does not dispatch for a revoked (soft-deleted) user", async () => {
    await env.DB.prepare("UPDATE users SET deleted_at = ? WHERE id = ?").bind(NOW, userId).run();
    expect(await dispatchDueReports(env, NOW)).toBe(0);
  });

  it("does not count conflicts from before activation in the first report", async () => {
    await env.DB.prepare(
      `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
         b_connection_id, b_calendar_id, b_calendar_name, options, created_at, updated_at)
       VALUES ('p2', ?1, 'Side', 'c1', 'a', 'A', 'c1', 'b', 'B', '{}', ?2, ?2)`,
    )
      .bind(userId, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field, resolution, created_at)
       VALUES ('old', 'p2', ?, 'a', 'b', 'a', 'title', 'pending', ?)`,
    )
      .bind(userId, NOW - 10_000_000)
      .run();
    await run(EMPTY);
    expect(sent[0]!.text).not.toMatch(/new conflict/i);
  });

  it("includes a calendar link, and says when part of it could not be read", async () => {
    const link = "https://calendar.contoso.com/secret-token/calendar.ics";
    const event = (uid: string, start: string) =>
      ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:Subject ${uid}`, start, "END:VEVENT"].join("\r\n");
    const feed = (...events: string[]) =>
      ["BEGIN:VCALENDAR", ...events, "END:VCALENDAR", ""].join("\r\n");
    const good = event("one", "DTSTART:20261210T090000Z");
    const odd = event("two", "DTSTART;TZID=Mars:20261210T110000");
    const app = testApp(stubFetch({ [link]: () => new Response(feed(good)) }), () => NOW);
    const cookie = await login(app);
    const added = await app.request("/api/v1/connections/ics", {
      method: "POST",
      cookie,
      json: { name: "Office", url: link },
    });
    const { id } = (await added.json()) as { id: string };
    await env.DB.prepare("UPDATE email_reports SET calendars = ?")
      .bind(JSON.stringify([{ connectionId: id, calendarId: id, name: "Office" }]))
      .run();

    await run({ [link]: () => new Response(feed(good)) });
    expect(sent[0]!.text).toContain("Subject one");
    const complete = sent[0]!.text;
    await env.DB.prepare("UPDATE email_reports SET last_sent_period = NULL").run();
    await run({ [link]: () => new Response(feed(good, odd)) });
    expect(sent[1]!.text).toContain("Subject one");
    expect(sent[1]!.text).not.toContain("Subject two");
    expect(sent[1]!.text.length).toBeGreaterThan(complete.length);
    expect(sent.map((m) => m.text).join()).not.toContain("secret-token");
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

  it("leaves Google birthdays out unless the report includes them, then shows their title", async () => {
    const events = {
      [`${GOOGLE}calendar/v3/calendars/primary/events`]: () =>
        Response.json({
          items: [
            {
              id: "b1",
              status: "confirmed",
              summary: "Alice's birthday",
              eventType: "birthday",
              visibility: "private",
              transparency: "transparent",
              start: { date: "2026-12-10" },
              end: { date: "2026-12-11" },
            },
          ],
        }),
    };
    await run(events);
    expect(sent[0]!.text).not.toContain("Alice");
    expect(sent[0]!.text).not.toContain("Busy");
    await env.DB.prepare("UPDATE email_reports SET include_birthdays = 1").run();
    await run(events);
    expect(sent[1]!.text).toContain("Alice's birthday");
    expect(sent[1]!.text).not.toContain("Busy");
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

  it("stays within the subrequest budget when a provider pages forever", async () => {
    const cals = Array.from({ length: 10 }, (_, i) => ({
      connectionId: "c1",
      calendarId: `cal${i + 1}`,
      name: `Cal${i + 1}`,
    }));
    await env.DB.prepare("UPDATE email_reports SET calendars = ?").bind(JSON.stringify(cals)).run();
    const fetchFn = stubFetch({
      [GOOGLE]: () => Response.json({ items: [], nextPageToken: "more" }),
    });
    await processReportMessage(env, { fetch: fetchFn, now: () => NOW }, msg());
    expect(fetchFn.calls.length).toBeLessThanOrEqual(40);
    expect(sent).toHaveLength(1);
    const text = sent[0]!.text;
    // Read in part (pages left over) versus never read (budget gone): both are named.
    expect(text).toMatch(/Possibly incomplete \(too many events to read\): Cal1, /);
    expect(text).toMatch(/Not included \(could not be read\): .*Cal10/);
  });

  it("retries (temporary) on a send error that is not a MailError", async () => {
    setMailTransportForTests(async () => {
      throw new Error("socket reset");
    });
    const err = await run(EMPTY).catch((e) => e);
    expect(err).toBeInstanceOf(MailError);
    expect(err.kind).toBe("temporary");
  });

  it("rethrows a D1 error from the channel read instead of marking the channel broken", async () => {
    await env.DB.prepare("ALTER TABLE instance_settings RENAME TO instance_settings_x").run();
    try {
      await expect(run(EMPTY)).rejects.toThrow();
    } finally {
      await env.DB.prepare("ALTER TABLE instance_settings_x RENAME TO instance_settings").run();
    }
    const channel = await env.DB.prepare(
      "SELECT value FROM instance_settings WHERE key = 'mail_channel'",
    ).first<{ value: string }>();
    expect(JSON.parse(channel!.value).ready).toBe(true);
  });

  it("does not dispatch when the channel is not ready", async () => {
    await env.DB.prepare(
      "UPDATE instance_settings SET value = json_set(value, '$.ready', json('false')) WHERE key = 'mail_channel'",
    ).run();
    expect(await dispatchDueReports(env, NOW)).toBe(0);
  });

  it("does not dispatch for a user without a time zone", async () => {
    await env.DB.prepare("UPDATE user_settings SET time_zone = NULL").run();
    expect(await dispatchDueReports(env, NOW)).toBe(0);
  });

  it("continues with the next user when enqueueing fails after the claim", async () => {
    const real = env.SYNC_QUEUE.send;
    env.SYNC_QUEUE.send = async () => {
      throw new Error("queue down");
    };
    try {
      expect(await dispatchDueReports(env, NOW)).toBe(0);
    } finally {
      env.SYNC_QUEUE.send = real;
    }
  });

  it("sends the other users' reports when one enqueue fails", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, display_name, created_at, updated_at) VALUES ('u2', 'Bob', ?1, ?1)",
      ).bind(NOW),
      env.DB.prepare(
        "INSERT INTO user_settings (user_id, time_zone, updated_at) VALUES ('u2', 'Europe/Rome', ?)",
      ).bind(NOW),
      env.DB.prepare(
        `INSERT INTO email_reports (user_id, status, frequency, weekday, hour, language, address, calendars, created_at, updated_at)
         VALUES ('u2', 'active', 'daily', NULL, 7, 'en', 'bob@contoso.com', '[]', ?1, ?1)`,
      ).bind(NOW),
    ]);
    const real = env.SYNC_QUEUE.send;
    const queued: unknown[] = [];
    let calls = 0;
    env.SYNC_QUEUE.send = async (m: unknown) => {
      if (calls++ === 0) throw new Error("queue down");
      queued.push(m);
      return {} as QueueSendResponse;
    };
    try {
      expect(await dispatchDueReports(env, NOW)).toBe(1);
    } finally {
      env.SYNC_QUEUE.send = real;
    }
    expect(calls).toBe(2);
    expect(queued).toHaveLength(1);
    // Both periods stay claimed: the failed one is not sent twice by the next tick.
    const { results } = await env.DB.prepare("SELECT last_sent_period FROM email_reports").all();
    expect(results.every((r) => r.last_sent_period === "2026-12-10")).toBe(true);
  });

  it("sets last_report_at after a successful send", async () => {
    await run(EMPTY);
    const row = await env.DB.prepare("SELECT last_report_at FROM email_reports").first<{
      last_report_at: number;
    }>();
    expect(row?.last_report_at).toBe(NOW);
  });

  it("reports degraded and reauth profiles and conflicts since the last report", async () => {
    await env.DB.prepare("UPDATE email_reports SET last_report_at = ?")
      .bind(NOW - 1000)
      .run();
    const prof = (id: string, name: string, status: string) =>
      env.DB.prepare(
        `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
           b_connection_id, b_calendar_id, b_calendar_name, options, health_status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'c1', ?1, 'A', 'c1', ?1, 'B', '{}', ?4, ?5, ?5)`,
      ).bind(id, userId, name, status, NOW);
    const conflict = (id: string, at: number) =>
      env.DB.prepare(
        `INSERT INTO sync_conflicts (id, profile_id, user_id, a_event_id, b_event_id, origin, field, resolution, created_at)
         VALUES (?, 'p2', ?, 'a', 'b', 'a', 'title', 'pending', ?)`,
      ).bind(id, userId, at);
    await env.DB.batch([
      prof("p1", "Work", "degraded"),
      prof("p2", "Side", "reauth_required"),
      conflict("k1", NOW - 5000),
      conflict("k2", NOW - 10),
      conflict("k3", NOW - 5),
    ]);
    await run(EMPTY);
    expect(sent[0]!.text).toContain("Work has errors");
    expect(sent[0]!.text).toContain("Side needs a reconnect");
    expect(sent[0]!.text).toContain("2 new conflicts");
  });

  it("throws on a temporary failure so the queue retries", async () => {
    setMailTransportForTests(async () => {
      throw new MailError("temporary", "421 try later");
    });
    await expect(run(EMPTY)).rejects.toBeInstanceOf(MailError);
  });
});
