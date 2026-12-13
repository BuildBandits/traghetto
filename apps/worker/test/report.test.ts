import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingMail } from "../src/mail/mime";
import { setMailTransportForTests } from "../src/mail/sender";
import { login, resetDb, testApp } from "./helpers";

async function readyChannel(app: ReturnType<typeof testApp>, cookie: string) {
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
}

async function connection(userId: string) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO connections (id, user_id, provider, provider_subject, email, access, granted_scopes, created_at, updated_at)
     VALUES ('c1', ?1, 'google', 'sub-1', 'alice@contoso.com', 'read', '', ?2, ?2)`,
  )
    .bind(userId, now)
    .run();
}

const body = {
  frequency: "daily",
  weekday: null,
  hour: 7,
  language: "en",
  address: "alice@contoso.com",
  calendars: [{ connectionId: "c1", calendarId: "primary", name: "Home" }],
};

describe("report settings", () => {
  let sent: OutgoingMail[];
  let clock: number;
  beforeEach(async () => {
    await resetDb();
    clock = Date.now();
    sent = [];
    setMailTransportForTests(async (m) => {
      sent.push(m);
    });
  });

  async function setup() {
    const app = testApp(undefined, () => clock);
    const cookie = await login(app);
    const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    await connection(user!.id);
    await app.request("/api/v1/settings", {
      method: "PATCH",
      cookie,
      json: { timeZone: "Europe/Rome" },
    });
    return { app, cookie };
  }

  afterEach(() => setMailTransportForTests(null));

  it("is off and not offered until the channel is ready", async () => {
    const { app, cookie } = await setup();
    const r = await (await app.request("/api/v1/report", { cookie })).json();
    expect(r).toMatchObject({ status: "off", channelReady: false, channelConfigured: false });
    expect(
      (await app.request("/api/v1/report", { method: "PUT", cookie, json: body })).status,
    ).toBe(409);
  });

  it("tells a saved but untested channel apart from a missing one", async () => {
    const { app, cookie } = await setup();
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
    const r = await (await app.request("/api/v1/report", { cookie })).json();
    expect(r).toMatchObject({ channelReady: false, channelConfigured: true });
  });

  it("sends a code and activates on the right code", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    sent = [];
    const put = await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect(put.status).toBe(200);
    expect((await put.json<{ status: string }>()).status).toBe("pending");
    const code = /\b(\d{6})\b/.exec(sent[0]!.text)![1]!;
    expect(sent[0]!.to).toBe("alice@contoso.com");
    const wrong = await app.request("/api/v1/report/confirm", {
      method: "POST",
      cookie,
      json: { code: code === "000000" ? "111111" : "000000" },
    });
    expect(wrong.status).toBe(400);
    const ok = await app.request("/api/v1/report/confirm", {
      method: "POST",
      cookie,
      json: { code },
    });
    expect(ok.status).toBe(200);
    expect((await ok.json<{ status: string }>()).status).toBe("active");
  });

  it("locks the code after five wrong attempts", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    for (let i = 0; i < 5; i++) {
      await app.request("/api/v1/report/confirm", {
        method: "POST",
        cookie,
        json: { code: "999999" },
      });
    }
    const code = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    const res = await app.request("/api/v1/report/confirm", {
      method: "POST",
      cookie,
      json: { code },
    });
    expect(res.status).toBe(429);
  });

  it("refuses calendars of other users and more than ten", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    const foreign = { ...body, calendars: [{ connectionId: "other", calendarId: "x", name: "X" }] };
    expect(
      (await app.request("/api/v1/report", { method: "PUT", cookie, json: foreign })).status,
    ).toBe(400);
    const many = {
      ...body,
      calendars: Array.from({ length: 11 }, (_, i) => ({
        connectionId: "c1",
        calendarId: `c${i}`,
        name: `C${i}`,
      })),
    };
    expect(
      (await app.request("/api/v1/report", { method: "PUT", cookie, json: many })).status,
    ).toBe(400);
  });

  it("saves the birthday choice and keeps it when a later save leaves it out", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    const read = async () =>
      (
        await (
          await app.request("/api/v1/report", { cookie })
        ).json<{ includeBirthdays: boolean }>()
      ).includeBirthdays;
    expect(await read()).toBe(false);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect(await read()).toBe(false);
    await app.request("/api/v1/report", {
      method: "PUT",
      cookie,
      json: { ...body, includeBirthdays: true },
    });
    expect(await read()).toBe(true);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: { ...body, hour: 9 } });
    expect(await read()).toBe(true);
  });

  it("keeps the status when only the hour changes, and DELETE turns it off", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    const code = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    await app.request("/api/v1/report/confirm", { method: "POST", cookie, json: { code } });
    const changed = await app.request("/api/v1/report", {
      method: "PUT",
      cookie,
      json: { ...body, hour: 9 },
    });
    expect((await changed.json<{ status: string }>()).status).toBe("active");
    await app.request("/api/v1/report", { method: "DELETE", cookie });
    expect(
      (await (await app.request("/api/v1/report", { cookie })).json<{ status: string }>()).status,
    ).toBe("off");
  });

  it("resets confirmation state on a new address, keeps it on other changes, reactivates when suspended", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    const code = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    await app.request("/api/v1/report/confirm", { method: "POST", cookie, json: { code } });
    await env.DB.prepare(
      "UPDATE email_reports SET last_sent_period = '2026-12-01', confirm_attempts = 3",
    ).run();
    const row = () =>
      env.DB.prepare(
        "SELECT status, confirm_code_hash, confirm_attempts, last_sent_period FROM email_reports",
      ).first<{
        status: string;
        confirm_code_hash: string | null;
        confirm_attempts: number;
        last_sent_period: string | null;
      }>();
    await app.request("/api/v1/report", { method: "PUT", cookie, json: { ...body, hour: 9 } });
    expect(await row()).toMatchObject({
      status: "active",
      confirm_code_hash: null,
      last_sent_period: "2026-12-01",
    });
    await env.DB.prepare(
      "UPDATE email_reports SET status = 'suspended', suspended_reason = 'x'",
    ).run();
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect(await row()).toMatchObject({ status: "active", last_sent_period: "2026-12-01" });
    sent = [];
    clock += 61_000;
    await app.request("/api/v1/report", {
      method: "PUT",
      cookie,
      json: { ...body, address: "bob@contoso.com" },
    });
    expect(sent[0]!.to).toBe("bob@contoso.com");
    const after = await row();
    expect(after).toMatchObject({ status: "pending", confirm_attempts: 0, last_sent_period: null });
    expect(after!.confirm_code_hash?.length).toBe(64);
  });

  it("resends a code at most once a minute", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect((await app.request("/api/v1/report/resend", { method: "POST", cookie })).status).toBe(
      429,
    );
    clock += 61_000;
    sent = [];
    expect((await app.request("/api/v1/report/resend", { method: "POST", cookie })).status).toBe(
      204,
    );
    expect(sent).toHaveLength(1);
  });

  it("does not activate with a code that was replaced while confirming", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    const codeA = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    clock += 61_000;
    await app.request("/api/v1/report", {
      method: "PUT",
      cookie,
      json: { ...body, address: "bob@contoso.com" },
    });
    const res = await app.request("/api/v1/report/confirm", {
      method: "POST",
      cookie,
      json: { code: codeA },
    });
    expect(res.status).not.toBe(200);
    const row = await env.DB.prepare("SELECT status, address FROM email_reports").first();
    expect(row).toMatchObject({ status: "pending", address: "bob@contoso.com" });
  });

  it("rate-limits address changes to one per minute", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    const put = (address: string) =>
      app.request("/api/v1/report", { method: "PUT", cookie, json: { ...body, address } });
    expect((await put("alice@contoso.com")).status).toBe(200);
    expect((await put("bob@contoso.com")).status).toBe(429);
    clock += 61_000;
    expect((await put("bob@contoso.com")).status).toBe(200);
  });

  it("does not let DELETE then PUT dodge the code-mail limit", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect((await app.request("/api/v1/report", { method: "DELETE", cookie })).status).toBe(429);
    clock += 61_000;
    expect((await app.request("/api/v1/report", { method: "DELETE", cookie })).status).toBe(204);
  });

  it("lets an hour-only change through and does not block a resend after a minute", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    clock += 61_000;
    const hourOnly = await app.request("/api/v1/report", {
      method: "PUT",
      cookie,
      json: { ...body, hour: 9 },
    });
    expect(hourOnly.status).toBe(200);
    expect((await app.request("/api/v1/report/resend", { method: "POST", cookie })).status).toBe(
      204,
    );
  });
  it("sends a report now without moving the schedule, at most once every 5 minutes", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    const now = () => app.request("/api/v1/report/send-now", { method: "POST", cookie });
    expect((await now()).status).toBe(400); // no report yet
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    expect((await now()).status).toBe(400); // pending, not confirmed
    const code = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    await app.request("/api/v1/report/confirm", { method: "POST", cookie, json: { code } });

    const queued: unknown[] = [];
    const real = env.SYNC_QUEUE.send;
    env.SYNC_QUEUE.send = async (m: unknown) => {
      queued.push(m);
      return {} as QueueSendResponse;
    };
    try {
      expect((await now()).status).toBe(202);
      expect((await now()).status).toBe(429);
      clock += 5 * 60_000 + 1;
      expect((await now()).status).toBe(202);
    } finally {
      env.SYNC_QUEUE.send = real;
    }
    const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    expect(queued).toHaveLength(2);
    expect(queued[0]).toMatchObject({ kind: "report", userId: user!.id });
    expect((queued[0] as { period: string }).period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const row = await env.DB.prepare("SELECT last_sent_period FROM email_reports").first<{
      last_sent_period: string | null;
    }>();
    expect(row!.last_sent_period).toBeNull();
  });

  it("gives the next send time of an active report and previews it without sending", async () => {
    const { app, cookie } = await setup();
    await readyChannel(app, cookie);
    const preview = () => app.request("/api/v1/report/preview", { cookie });
    expect((await preview()).status).toBe(400); // off
    await app.request("/api/v1/report", { method: "PUT", cookie, json: body });
    const code = /\b(\d{6})\b/.exec(sent.at(-1)!.text)![1]!;
    const active = await (
      await app.request("/api/v1/report/confirm", { method: "POST", cookie, json: { code } })
    ).json<{ nextAt: number | null; lastSentAt: number | null }>();
    expect(active.lastSentAt).toBeNull();
    expect(active.nextAt).toBeGreaterThanOrEqual(clock);
    expect(active.nextAt).toBeLessThanOrEqual(clock + 86_400_000);

    sent = [];
    const r = await preview();
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toMatch(/^text\/html/);
    expect(r.headers.get("Content-Security-Policy")).toContain("sandbox");
    const html = await r.text();
    expect(html).toContain("<title>Traghetto: ");
    // The test connection has no token: its calendar is listed as not readable.
    expect(html).toContain("Home");
    expect(sent).toHaveLength(0);
  });
});
