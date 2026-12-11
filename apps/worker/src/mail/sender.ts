import { connect } from "cloudflare:sockets";
import { addressOf, type OutgoingMail } from "./mime";
import { sendSmtp, SmtpError, type SmtpConfig } from "./smtp";

/**
 * temporary: retry later (after `retryDelaySeconds` when set). rejected: this recipient.
 * auth/config: the channel itself.
 */
export class MailError extends Error {
  constructor(
    readonly kind: "temporary" | "rejected" | "auth" | "config",
    message: string,
    readonly retryDelaySeconds?: number,
  ) {
    super(message);
    this.name = "MailError";
  }
}

export interface MailSender {
  from: string;
  send(m: Omit<OutgoingMail, "from">): Promise<void>;
}

let testTransport: ((m: OutgoingMail) => Promise<void>) | null = null;
/** Tests replace the network transport; production never calls this. */
export function setMailTransportForTests(fn: ((m: OutgoingMail) => Promise<void>) | null) {
  testTransport = fn;
}

export function fromSmtpError(err: SmtpError): MailError {
  if (err.code === 0 && err.kind === "local") return new MailError("config", err.message);
  if (err.code === 0 || (err.code >= 400 && err.code < 500))
    return new MailError("temporary", err.message);
  if (err.code === 535 || err.code === 534 || err.code === 530)
    return new MailError("auth", err.message);
  if (err.stage === "mail") return new MailError("config", err.message);
  if (err.stage === "rcpt") return new MailError("rejected", err.message);
  if (err.code === 550 || err.code === 551 || err.code === 553 || err.code === 554)
    return new MailError("rejected", err.message);
  return new MailError("config", err.message);
}

export function smtpSender(config: SmtpConfig, from: string, now: Date): MailSender {
  return {
    from,
    async send(m) {
      const mail = { ...m, from };
      if (testTransport) return testTransport(mail);
      try {
        await sendSmtp(
          config,
          mail,
          (host, port, tls) =>
            connect({ hostname: host, port }, { secureTransport: tls, allowHalfOpen: false }),
          now,
        );
      } catch (err) {
        throw err instanceof SmtpError
          ? fromSmtpError(err)
          : new MailError("temporary", "SMTP failed");
      }
    },
  };
}

// Email Service error codes (developers.cloudflare.com/email-service/api/send-emails/workers-api/).
const CF_REJECTED = new Set([
  "E_RECIPIENT_NOT_ALLOWED",
  "E_RECIPIENT_PLAN_RESTRICTED",
  "E_RECIPIENT_SUPPRESSED",
  "E_VALIDATION_ERROR",
]);
const CF_CONFIG = new Set([
  "E_SENDER_NOT_VERIFIED",
  "E_SENDER_DOMAIN_NOT_AVAILABLE",
  "E_EMAIL_SENDING_NOT_READY",
]);
const CF_TEMPORARY = new Set(["E_RATE_LIMIT_EXCEEDED", "E_DELIVERY_FAILED"]);
// An immediate retry would hit the same daily quota: wait an hour per attempt (3 attempts).
const DAILY_LIMIT_DELAY_SECONDS = 3600;

/** The binding takes a bare address or { email, name }, not "Name <addr>". */
function cloudflareFrom(from: string): string | { email: string; name: string } {
  const name = /^(.*?)\s*</.exec(from)?.[1]?.trim().replace(/^"|"$/g, "");
  return name ? { email: addressOf(from), name } : addressOf(from);
}

export function cloudflareSender(binding: SendEmail, from: string): MailSender {
  return {
    from,
    async send(m) {
      if (testTransport) return testTransport({ ...m, from });
      try {
        await binding.send({
          from: cloudflareFrom(from),
          to: m.to,
          subject: m.subject,
          text: m.text,
          html: m.html,
        });
      } catch (err) {
        const code = (err as { code?: string }).code ?? "";
        const message = `${code} ${(err as Error).message}`.trim().slice(0, 200);
        if (CF_REJECTED.has(code)) throw new MailError("rejected", message);
        if (CF_CONFIG.has(code)) throw new MailError("config", message);
        if (CF_TEMPORARY.has(code)) throw new MailError("temporary", message);
        if (code === "E_DAILY_LIMIT_EXCEEDED")
          throw new MailError("temporary", message, DAILY_LIMIT_DELAY_SECONDS);
        throw new MailError(err instanceof TypeError ? "config" : "temporary", message);
      }
    },
  };
}
