import { describe, expect, it, vi } from "vitest";
import { buildMime } from "../src/mail/mime";
import { sendSmtp, SmtpError, type SocketLike } from "../src/mail/smtp";

const mail = {
  from: "Traghetto <report@contoso.com>",
  to: "alice@contoso.com",
  subject: "Traghetto: i tuoi appuntamenti di oggi e domani",
  text: "Ciao\n.\nfine",
  html: "<p>Ciao</p>",
};

describe("buildMime", () => {
  it("builds a multipart/alternative UTF-8 message with CRLF and an encoded subject", () => {
    const raw = buildMime({ ...mail, messageIdDomain: "contoso.com", date: new Date(0) });
    expect(raw).toContain("Subject: =?UTF-8?B?");
    expect(raw).toContain("Content-Type: multipart/alternative;");
    expect(raw).toContain("Content-Transfer-Encoding: base64");
    expect(raw.split("\r\n").every((l) => l.length <= 998)).toBe(true);
    expect(raw).not.toMatch(/[^\r]\n/);
  });
  it("folds a long subject into encoded-words and round-trips it", () => {
    const subject =
      "Traghetto: i tuoi appuntamenti di oggi e domani, già confermati per la società è più";
    const raw = buildMime({ ...mail, subject, messageIdDomain: "contoso.com", date: new Date(0) });
    const head = raw.split("\r\n\r\n")[0]!;
    const full = /Subject: (?:=\?UTF-8\?B\?[^?]+\?=(?:\r\n )?)+/.exec(head)![0];
    expect(full.split("\r\n").every((l) => l.length <= 78)).toBe(true);
    const block = full.slice("Subject: ".length);
    const words = [...block.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    expect(words.length).toBeGreaterThan(1);
    expect(words.every((w) => w[0].length <= 75)).toBe(true);
    const bytes = Uint8Array.from(
      words.flatMap((w) => [...atob(w[1]!)].map((c) => c.charCodeAt(0))),
    );
    expect(new TextDecoder().decode(bytes)).toBe(subject);
  });
  it("encodes a non-ASCII display name as an encoded-word", () => {
    const raw = buildMime({
      ...mail,
      from: "Società <report@contoso.com>",
      messageIdDomain: "contoso.com",
      date: new Date(0),
    });
    expect(raw).toContain(`From: =?UTF-8?B?${btoa("Societ\xC3\xA0")}?= <report@contoso.com>`);
  });
  it("refuses CR or LF in from, to and subject (header injection)", () => {
    const base = { ...mail, messageIdDomain: "contoso.com", date: new Date(0) };
    for (const k of ["from", "to", "subject"] as const) {
      expect(() => buildMime({ ...base, [k]: "x\r\nBcc: evil@example.com" })).toThrow();
      expect(() => buildMime({ ...base, [k]: "x\ny" })).toThrow();
    }
  });
});

/** Fake SMTP server: replies to each client line from a script; records what it received. */
function fakeServer(replies: Record<string, string>, greeting = "220 smtp.example.com ESMTP") {
  const received: string[] = [];
  const enc = new TextEncoder();
  let push!: (s: string) => void;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      push = (s) => c.enqueue(enc.encode(`${s}\r\n`));
      push(greeting);
    },
  });
  let buffer = "";
  let inData = false;
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      buffer += new TextDecoder().decode(chunk);
      let i: number;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        received.push(line);
        if (inData) {
          if (line === ".") {
            inData = false;
            push(replies["."] ?? "250 queued");
          }
          continue;
        }
        const verb = line.split(" ")[0]!.toUpperCase();
        if (verb === "DATA") inData = true;
        push(replies[verb] ?? "250 ok");
      }
    },
  });
  const socket: SocketLike = { readable, writable, close: async () => {}, startTls: () => socket };
  return { socket, received };
}

const config = {
  host: "smtp.example.com",
  port: 465,
  tls: "implicit" as const,
  user: "resend",
  password: "secret-value",
};

describe("sendSmtp", () => {
  it("authenticates and sends the envelope", async () => {
    const { socket, received } = fakeServer({
      EHLO: "250-smtp.example.com\r\n250 AUTH PLAIN LOGIN",
      AUTH: "235 ok",
      DATA: "354 go",
    });
    await sendSmtp(config, mail, () => socket, new Date(0));
    expect(received[0]).toMatch(/^EHLO /);
    expect(received).toContain(`AUTH PLAIN ${btoa("\0resend\0secret-value")}`);
    expect(received).toContain("MAIL FROM:<report@contoso.com>");
    expect(received).toContain("RCPT TO:<alice@contoso.com>");
    expect(received.at(-1)).toBe("QUIT");
  });
  it("encodes a non-ASCII password as UTF-8 in AUTH PLAIN", async () => {
    const { socket, received } = fakeServer({
      EHLO: "250 AUTH PLAIN",
      AUTH: "235 ok",
      DATA: "354 go",
    });
    await sendSmtp({ ...config, password: "pässword" }, mail, () => socket, new Date(0));
    const bytes = new TextEncoder().encode("\0resend\0pässword");
    expect(received).toContain(`AUTH PLAIN ${btoa(String.fromCharCode(...bytes))}`);
  });
  it("gives up when the whole session runs past its deadline", async () => {
    // Greets, then never answers: only the session deadline (not the 15 s read timeout) ends it.
    const enc = new TextEncoder();
    const socket: SocketLike = {
      readable: new ReadableStream({ start: (c) => c.enqueue(enc.encode("220 hi\r\n")) }),
      writable: new WritableStream(),
      close: async () => {},
      startTls: () => socket,
    };
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start);
    try {
      const sending = sendSmtp(config, mail, () => socket, new Date(0)).catch((e) => e);
      clock.mockImplementation(() => start + 61_000);
      const err = await sending;
      expect(err).toBeInstanceOf(SmtpError);
      expect((err as SmtpError).message).toBe("SMTP server timed out");
    } finally {
      clock.mockRestore();
    }
  });
  it("throws SmtpError with the reply code when the login is refused", async () => {
    const { socket } = fakeServer({ EHLO: "250 AUTH PLAIN", AUTH: "535 5.7.8 bad credentials" });
    const err = await sendSmtp(config, mail, () => socket, new Date(0)).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect((err as SmtpError).code).toBe(535);
  });
  it("marks a refused RCPT TO with the rcpt stage", async () => {
    const { socket } = fakeServer({
      EHLO: "250 AUTH PLAIN",
      AUTH: "235 ok",
      RCPT: "550 no such user",
    });
    const err = await sendSmtp(config, mail, () => socket, new Date(0)).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect(err).toMatchObject({ code: 550, stage: "rcpt" });
    const other = fakeServer({ EHLO: "250 AUTH PLAIN", AUTH: "535 bad" });
    const e2 = await sendSmtp(config, mail, () => other.socket, new Date(0)).catch((e) => e);
    expect((e2 as SmtpError).stage).toBeUndefined();
  });
  it("marks a refused MAIL FROM with the mail stage", async () => {
    const { socket } = fakeServer({
      EHLO: "250 AUTH PLAIN",
      AUTH: "235 ok",
      MAIL: "550 no sender",
    });
    const err = await sendSmtp(config, mail, () => socket, new Date(0)).catch((e) => e);
    expect(err).toMatchObject({ code: 550, stage: "mail" });
  });
  it("upgrades with STARTTLS on port 587", async () => {
    const { socket, received } = fakeServer({
      EHLO: "250-smtp.example.com\r\n250 STARTTLS",
      STARTTLS: "220 go",
      AUTH: "235 ok",
      DATA: "354 go",
    });
    let upgraded = false;
    socket.startTls = () => {
      upgraded = true;
      return socket;
    };
    await sendSmtp({ ...config, port: 587, tls: "starttls" }, mail, () => socket, new Date(0));
    expect(upgraded).toBe(true);
    expect(received.filter((l) => l.startsWith("EHLO"))).toHaveLength(2);
  });
  it("rejects a malformed recipient before opening a connection", async () => {
    let opened = false;
    const open = () => {
      opened = true;
      return fakeServer({}).socket;
    };
    for (const to of [
      "alice@contoso.com>\r\nRCPT TO:<x@external.example",
      "alice contoso.com",
      "no-at-sign",
    ]) {
      const err = await sendSmtp(config, { ...mail, to }, open, new Date(0)).catch((e) => e);
      expect(err).toBeInstanceOf(SmtpError);
      expect((err as SmtpError).code).toBe(0);
    }
    expect(opened).toBe(false);
  });
  it("rejects a malformed reply code as a protocol error", async () => {
    const { socket } = fakeServer({}, "hello there");
    const err = await sendSmtp(config, mail, () => socket, new Date(0)).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect((err as SmtpError).code).toBe(0);
  });
  it("stops before AUTH when STARTTLS is refused", async () => {
    const { socket, received } = fakeServer({
      EHLO: "250 STARTTLS",
      STARTTLS: "454 TLS not available",
    });
    const err = await sendSmtp(
      { ...config, port: 587, tls: "starttls" },
      mail,
      () => socket,
      new Date(0),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect((err as SmtpError).code).toBe(454);
    expect(received.some((l) => l.startsWith("AUTH"))).toBe(false);
  });
});
