export interface OutgoingMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** UTF-8-safe base64 (btoa alone throws above U+00FF). */
export const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
/** RFC 2047 encoded-words of <= 42 UTF-8 bytes each (<= 68 chars), never splitting a character. */
function encodeWords(text: string): string {
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    if (new TextEncoder().encode(chunk + ch).length > 42) {
      words.push(`=?UTF-8?B?${b64(chunk)}?=`);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(`=?UTF-8?B?${b64(chunk)}?=`);
  return words.join("\r\n ");
}

/** "Name <addr>" with a non-ASCII display name encoded; other mailboxes unchanged. */
function encodeMailbox(mailbox: string): string {
  const m = /^(.*?)\s*<([^>]+)>$/.exec(mailbox);
  return m?.[1] && /\P{ASCII}/u.test(m[1]) ? `${encodeWords(m[1])} <${m[2]}>` : mailbox;
}

const wrap = (s: string) => s.match(/.{1,76}/g)?.join("\r\n") ?? "";
const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** RFC 5322 message: multipart/alternative, UTF-8, base64 bodies, CRLF line endings. */
export function buildMime(m: OutgoingMail & { messageIdDomain: string; date: Date }): string {
  // Header injection guard: a CR or LF in a header value would let the caller add headers.
  for (const v of [m.from, m.to, m.subject]) {
    if (/[\r\n]/.test(v)) throw new Error("CR or LF in a mail header value");
  }
  const boundary = `tg-${crypto.randomUUID()}`;
  return [
    `From: ${encodeMailbox(m.from)}`,
    `To: ${encodeMailbox(m.to)}`,
    `Subject: ${encodeWords(m.subject)}`,
    `Date: ${m.date.toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${m.messageIdDomain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(crlf(m.text))),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(crlf(m.html))),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** The bare address of "Name <addr>" or "addr". */
export function addressOf(mailbox: string): string {
  return /<([^>]+)>/.exec(mailbox)?.[1] ?? mailbox.trim();
}
