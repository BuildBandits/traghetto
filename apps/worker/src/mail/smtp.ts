import { addressOf, b64, buildMime, type OutgoingMail } from "./mime";

export interface SmtpConfig {
  host: string;
  port: number;
  /** "implicit": TLS from the first byte (465). "starttls": plain, then upgraded (587). */
  tls: "implicit" | "starttls";
  user: string;
  password: string;
}

export interface SocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  startTls?(): SocketLike;
  close(): Promise<void>;
}

/** An SMTP failure. `code` is the server reply code, 0 for network or protocol errors. */
export class SmtpError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

const TIMEOUT_MS = 15_000;

class Conversation {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buffer = "";

  constructor(private socket: SocketLike) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  /** Reads one (possibly multi-line) reply; throws unless its code is in `ok`. */
  async reply(...ok: number[]): Promise<string> {
    const lines: string[] = [];
    for (;;) {
      let i: number;
      while ((i = this.buffer.indexOf("\r\n")) < 0) {
        let timer: number | null = null;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new SmtpError(0, "SMTP server timed out")), TIMEOUT_MS);
        });
        let read: ReadableStreamReadResult<Uint8Array>;
        try {
          read = await Promise.race([this.reader.read(), timeout]);
        } finally {
          clearTimeout(timer);
        }
        if (read.done) throw new SmtpError(0, "SMTP connection closed");
        this.buffer += new TextDecoder().decode(read.value);
      }
      const line = this.buffer.slice(0, i);
      this.buffer = this.buffer.slice(i + 2);
      lines.push(line);
      if (line[3] !== "-") break;
    }
    const code = Number(lines.at(-1)!.slice(0, 3));
    // The server's own text, never our input: safe to surface (no secrets in it).
    if (!ok.includes(code)) throw new SmtpError(code, lines.at(-1)!.slice(0, 200));
    return lines.join("\n");
  }

  async send(line: string): Promise<void> {
    await this.writer.write(new TextEncoder().encode(`${line}\r\n`));
  }

  /** Swaps the streams after STARTTLS. */
  upgrade(): void {
    if (!this.socket.startTls) throw new SmtpError(0, "STARTTLS not supported here");
    this.reader.releaseLock();
    this.writer.releaseLock();
    this.socket = this.socket.startTls();
    this.reader = this.socket.readable.getReader();
    this.writer = this.socket.writable.getWriter();
    this.buffer = "";
  }

  close(): Promise<void> {
    return this.socket.close().catch(() => {});
  }
}

/** Sends one message. Port 25 is blocked on Workers: use 465 (implicit TLS) or 587 (STARTTLS). */
export async function sendSmtp(
  config: SmtpConfig,
  mail: OutgoingMail,
  open: (host: string, port: number, tls: "on" | "starttls") => SocketLike,
  now: Date,
): Promise<void> {
  const from = addressOf(mail.from);
  const c = new Conversation(
    open(config.host, config.port, config.tls === "implicit" ? "on" : "starttls"),
  );
  try {
    await c.reply(220);
    const helo = from.split("@")[1] ?? "localhost";
    await c.send(`EHLO ${helo}`);
    await c.reply(250);
    if (config.tls === "starttls") {
      await c.send("STARTTLS");
      await c.reply(220);
      c.upgrade();
      await c.send(`EHLO ${helo}`);
      await c.reply(250);
    }
    // Never log this line: it carries the password.
    await c.send(`AUTH PLAIN ${b64(`\0${config.user}\0${config.password}`)}`);
    await c.reply(235);
    await c.send(`MAIL FROM:<${from}>`);
    await c.reply(250);
    await c.send(`RCPT TO:<${addressOf(mail.to)}>`);
    await c.reply(250, 251);
    await c.send("DATA");
    await c.reply(354);
    const raw = buildMime({ ...mail, messageIdDomain: helo, date: now });
    // Dot-stuffing (RFC 5321 4.5.2), then the terminating dot.
    for (const line of raw.split("\r\n")) await c.send(line.startsWith(".") ? `.${line}` : line);
    await c.send(".");
    await c.reply(250);
    await c.send("QUIT");
  } finally {
    await c.close();
  }
}
