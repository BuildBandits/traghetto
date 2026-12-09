import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MailError, setMailTransportForTests } from "../src/mail/sender";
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
