import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cloudflareSender,
  fromSmtpError,
  MailError,
  setMailTransportForTests,
} from "../src/mail/sender";
import { SmtpError } from "../src/mail/smtp";
import type { OutgoingMail } from "../src/mail/mime";
import { authenticator } from "./authenticator";
import { login, resetDb, testApp } from "./helpers";

afterEach(() => setMailTransportForTests(null));
// The first import of the verification library is slow under vitest; keep it out of test timeouts.
beforeAll(() => import("@simplewebauthn/server"), 60_000);

const smtp = {
  kind: "smtp",
  from: "Traghetto <report@contoso.com>",
  smtp: {
    host: "smtp.example.com",
    port: 465,
    tls: "implicit",
    user: "resend",
    password: "secret-value-1",
  },
};

describe("mail channel", () => {
  let sent: OutgoingMail[];
  beforeEach(async () => {
    await resetDb();
    sent = [];
    setMailTransportForTests(async (m) => {
      sent.push(m);
    });
  });

  it("saves SMTP settings without returning the password, and a test makes it ready", async () => {
    const app = testApp();
    const cookie = await login(app);
    expect(
      (await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp })).status,
    ).toBe(200);
    let status = await (
      await app.request("/api/v1/mail-channel", { cookie })
    ).json<Record<string, unknown>>();
    expect(status).toMatchObject({ kind: "smtp", ready: false, cloudflareAvailable: false });
    expect(JSON.stringify(status)).not.toContain("secret-value-1");
    const row = await env.DB.prepare(
      "SELECT value FROM instance_settings WHERE key = 'mail_smtp'",
    ).first<{ value: string }>();
    expect(row?.value).not.toContain("secret-value-1");

    const test = await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "alice@contoso.com" },
    });
    expect(test.status).toBe(204);
    expect(sent[0]?.to).toBe("alice@contoso.com");
    status = await (await app.request("/api/v1/mail-channel", { cookie })).json();
    expect(status).toMatchObject({ ready: true });
  });

  it("keeps the stored password when saved with an empty one", async () => {
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp });
    await app.request("/api/v1/mail-channel", {
      method: "PUT",
      cookie,
      json: { ...smtp, smtp: { ...smtp.smtp, password: "" } },
    });
    const status = await (
      await app.request("/api/v1/mail-channel", { cookie })
    ).json<{ smtp: { passwordSet: boolean } }>();
    expect(status.smtp.passwordSet).toBe(true);
  });

  it("reports the server error of a failed test and stays not ready", async () => {
    setMailTransportForTests(async () => {
      throw new MailError("auth", "535 5.7.8 bad credentials");
    });
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp });
    const res = await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "alice@contoso.com" },
    });
    expect(res.status).toBe(502);
    expect(await res.text()).toContain("535");
  });

  it("flips ready back to false when a test fails after a success", async () => {
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp });
    const test = () =>
      app.request("/api/v1/mail-channel/test", {
        method: "POST",
        cookie,
        json: { to: "alice@contoso.com" },
      });
    expect((await test()).status).toBe(204);
    const ready = async () =>
      (await (await app.request("/api/v1/mail-channel", { cookie })).json<{ ready: boolean }>())
        .ready;
    expect(await ready()).toBe(true);
    setMailTransportForTests(async () => {
      throw new MailError("auth", "535 5.7.8 bad credentials");
    });
    expect((await test()).status).toBe(502);
    expect(await ready()).toBe(false);
  });

  it("answers 502 without the error text when the stored settings cannot be read", async () => {
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp });
    await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "alice@contoso.com" },
    });
    await env.DB.prepare(
      "UPDATE instance_settings SET value = 'garbage' WHERE key = 'mail_smtp'",
    ).run();
    const res = await app.request("/api/v1/mail-channel/test", {
      method: "POST",
      cookie,
      json: { to: "alice@contoso.com" },
    });
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).toContain("provider_unavailable");
    expect(text).toContain("The stored mail settings could not be read");
    const status = await (
      await app.request("/api/v1/mail-channel", { cookie })
    ).json<{ ready: boolean }>();
    expect(status.ready).toBe(false);
  });

  it("requires a recent sign-in to save and to test", async () => {
    const app = testApp();
    const cookie = await login(app);
    await env.DB.prepare("UPDATE sessions SET created_at = 0").run();
    expect(
      (await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp })).status,
    ).toBe(403);
    expect(
      (
        await app.request("/api/v1/mail-channel/test", {
          method: "POST",
          cookie,
          json: { to: "alice@contoso.com" },
        })
      ).status,
    ).toBe(403);
  });

  it("requires a password when none is stored", async () => {
    const app = testApp();
    const cookie = await login(app);
    const res = await app.request("/api/v1/mail-channel", {
      method: "PUT",
      cookie,
      json: { ...smtp, smtp: { ...smtp.smtp, password: "" } },
    });
    expect(res.status).toBe(400);
  });

  it("accepts only 'Name <addr>' or a bare address as sender", async () => {
    const app = testApp();
    const cookie = await login(app);
    const put = async (from: string) =>
      (
        await app.request("/api/v1/mail-channel", {
          method: "PUT",
          cookie,
          json: { ...smtp, from },
        })
      ).status;
    for (const bad of [
      "Traghetto <report@contoso.com",
      "Traghetto report@contoso.com>",
      "Traghetto report@contoso.com",
      "Doe, Jane <a@contoso.com>",
      'Doe "J" <a@contoso.com>',
    ])
      expect(await put(bad), bad).toBe(400);
    expect(await put("Traghetto <report@contoso.com>")).toBe(200);
    expect(await put("report@contoso.com")).toBe(200);
  });

  it("deletes the stored SMTP secret when switching to Cloudflare", async () => {
    const app = testApp();
    const cookie = await login(app);
    await app.request("/api/v1/mail-channel", { method: "PUT", cookie, json: smtp });
    const e = env as { EMAIL?: unknown };
    e.EMAIL = { send: async () => {} };
    try {
      const res = await app.request("/api/v1/mail-channel", {
        method: "PUT",
        cookie,
        json: { kind: "cloudflare", from: "report@contoso.com" },
      });
      expect(res.status).toBe(200);
    } finally {
      delete e.EMAIL;
    }
    expect(
      await env.DB.prepare("SELECT 1 FROM instance_settings WHERE key = 'mail_smtp'").first(),
    ).toBeNull();
    const back = await app.request("/api/v1/mail-channel", {
      method: "PUT",
      cookie,
      json: { ...smtp, smtp: { ...smtp.smtp, password: "" } },
    });
    expect(back.status).toBe(400);
  });

  it("refuses the Cloudflare channel without the EMAIL binding", async () => {
    const app = testApp();
    const cookie = await login(app);
    const res = await app.request("/api/v1/mail-channel", {
      method: "PUT",
      cookie,
      json: { kind: "cloudflare", from: "report@contoso.com" },
    });
    expect(res.status).toBe(409);
  });

  it("rejects port 25 and header-injecting senders", async () => {
    const app = testApp();
    const cookie = await login(app);
    const put = (json: unknown) =>
      app.request("/api/v1/mail-channel", { method: "PUT", cookie, json });
    expect((await put({ ...smtp, smtp: { ...smtp.smtp, port: 25 } })).status).toBe(400);
    const injected = "Traghetto\r\nBcc: x@contoso.com <report@contoso.com>";
    expect((await put({ ...smtp, from: injected })).status).toBe(400);
  });

  it("members can neither read nor change the channel", async () => {
    const app = testApp();
    const owner = await login(app);
    const inv = await app.request("/api/v1/people/invitations", {
      method: "POST",
      cookie: owner,
      json: { name: "Bob" },
    });
    const token = ((await inv.json()) as { link: string }).link.split("#")[1]!;
    const key = await authenticator();
    const options = await app.request("/api/v1/invitations/register/options", {
      method: "POST",
      json: { token, displayName: "Bob" },
    });
    const { challenge } = (await options.json()) as { challenge: string };
    const cookieOf = (res: Response, name: string) =>
      res.headers
        .getSetCookie()
        .find((c) => c.startsWith(`${name}=`))
        ?.split(";")[0] ?? "";
    const res = await app.request("/api/v1/invitations/register/verify", {
      method: "POST",
      cookie: cookieOf(options, "__Host-cb_webauthn"),
      json: { token, response: key.register(challenge), name: "Phone" },
    });
    const member = cookieOf(res, "__Host-cb_session");
    expect(member).not.toBe("");
    expect((await app.request("/api/v1/mail-channel", { cookie: member })).status).toBe(403);
    expect(
      (await app.request("/api/v1/mail-channel", { method: "PUT", cookie: member, json: smtp }))
        .status,
    ).toBe(403);
  });
});

describe("error classes", () => {
  it("maps SMTP errors", () => {
    const kind = (e: SmtpError) => fromSmtpError(e).kind;
    expect(kind(new SmtpError(0, "closed", "network"))).toBe("temporary");
    expect(kind(new SmtpError(0, "bad reply", "protocol"))).toBe("temporary");
    expect(kind(new SmtpError(0, "Invalid address", "local"))).toBe("config");
    expect(kind(new SmtpError(421, "busy"))).toBe("temporary");
    expect(kind(new SmtpError(535, "auth"))).toBe("auth");
    expect(kind(new SmtpError(550, "no"))).toBe("rejected");
    expect(kind(new SmtpError(552, "size"))).toBe("config");
  });

  it("maps a 5xx at RCPT to rejected (one mailbox, not the channel)", () => {
    expect(fromSmtpError(new SmtpError(552, "mailbox full", undefined, "rcpt")).kind).toBe(
      "rejected",
    );
    expect(fromSmtpError(new SmtpError(552, "size")).kind).toBe("config");
  });

  it("maps a 5xx at MAIL FROM to config (sender problem, not the recipient)", () => {
    for (const code of [550, 553, 554])
      expect(fromSmtpError(new SmtpError(code, "sender", undefined, "mail")).kind).toBe("config");
    expect(fromSmtpError(new SmtpError(535, "auth", undefined, "mail")).kind).toBe("auth");
  });

  it("maps Cloudflare errors", async () => {
    const kindOf = async (err: unknown) => {
      const sender = cloudflareSender(
        {
          send: async () => {
            throw err;
          },
        } as unknown as SendEmail,
        "report@contoso.com",
      );
      return sender
        .send({ to: "alice@contoso.com", subject: "s", text: "t", html: "<p>t</p>" })
        .then(
          () => "none",
          (e: MailError) => (e.retryDelaySeconds ? `${e.kind}+${e.retryDelaySeconds}` : e.kind),
        );
    };
    const coded = (code: string) => Object.assign(new Error("x"), { code });
    expect(await kindOf(coded("E_RECIPIENT_SUPPRESSED"))).toBe("rejected");
    expect(await kindOf(coded("E_SENDER_NOT_VERIFIED"))).toBe("config");
    expect(await kindOf(coded("E_RATE_LIMIT_EXCEEDED"))).toBe("temporary");
    // The daily quota is retried an hour later, not right away.
    expect(await kindOf(coded("E_DAILY_LIMIT_EXCEEDED"))).toBe("temporary+3600");
    expect(await kindOf(coded("E_SOMETHING_NEW"))).toBe("temporary");
    expect(await kindOf(new TypeError("bad"))).toBe("config");
  });
});
