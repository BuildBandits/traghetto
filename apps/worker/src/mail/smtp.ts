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

/**
 * An SMTP failure. `code` is the server reply code, 0 when there was none; then `kind` says why:
 * network (timeout, closed), protocol (malformed reply) or local (our own config or input).
 */
export class SmtpError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly kind?: "network" | "protocol" | "local",
    /** The failing command: RCPT TO is one mailbox; MAIL FROM is the sender, i.e. the channel. */
    readonly stage?: "mail" | "rcpt",
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

const TIMEOUT_MS = 15_000;
// Whole session, so a server that answers slowly cannot hold a send (or a test) for minutes.
export const SESSION_TIMEOUT_MS = 60_000;

class Conversation {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buffer = "";
  private decoder = new TextDecoder();
  private deadline = Date.now() + SESSION_TIMEOUT_MS;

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
          timer = setTimeout(
            () => reject(new SmtpError(0, "SMTP server timed out", "network")),
            Math.max(0, Math.min(TIMEOUT_MS, this.deadline - Date.now())),
          );
        });
        let read: ReadableStreamReadResult<Uint8Array>;
        try {
          read = await Promise.race([this.reader.read(), timeout]);
        } finally {
          clearTimeout(timer);
        }
        if (read.done) throw new SmtpError(0, "SMTP connection closed", "network");
        this.buffer += this.decoder.decode(read.value, { stream: true });
      }
      const line = this.buffer.slice(0, i);
      this.buffer = this.buffer.slice(i + 2);
      lines.push(line);
      if (line[3] !== "-") break;
    }
    const last = lines.at(-1)!;
    if (!/^\d{3}/.test(last)) throw new SmtpError(0, "Malformed SMTP reply", "protocol");
    const code = Number(last.slice(0, 3));
    // The server's own text, never our input: safe to surface (no secrets in it).
    if (!ok.includes(code)) throw new SmtpError(code, lines.at(-1)!.slice(0, 200));
    return lines.join("\n");
  }

  async send(line: string): Promise<void> {
    await this.writer.write(new TextEncoder().encode(`${line}\r\n`));
  }

  /** Swaps the streams after STARTTLS. */
  upgrade(): void {
    if (!this.socket.startTls) throw new SmtpError(0, "STARTTLS not supported here", "local");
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
  const to = addressOf(mail.to);
  // Validate before any byte is written: these go into MAIL FROM / RCPT TO verbatim.
  for (const a of [from, to]) {
    if (!/^[^\s<>@]+@[^\s<>@]+$/.test(a)) throw new SmtpError(0, "Invalid address", "local");
  }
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
    await c.reply(250).catch((err) => {
      throw err instanceof SmtpError && err.code
        ? new SmtpError(err.code, err.message, err.kind, "mail")
        : err;
    });
    await c.send(`RCPT TO:<${to}>`);
    await c.reply(250, 251).catch((err) => {
      throw err instanceof SmtpError && err.code
        ? new SmtpError(err.code, err.message, err.kind, "rcpt")
        : err;
    });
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
