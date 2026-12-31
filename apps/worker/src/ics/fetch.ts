import { ProviderError } from "@traghetto/core";

/**
 * Downloads a published calendar. The link comes from a user and is a secret: only public https
 * hosts are requested, and no error carries the link, its host or the text of an underlying error.
 */

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15_000;

/** Names that only resolve inside a private network (RFC 6761, RFC 6762, RFC 8375, ICANN). */
const LOCAL_NAME = /\.(local|localhost|internal|lan|home|arpa)$/;

/** An https link to a public name, without credentials or port; null when not acceptable. */
export function normalizeIcsUrl(input: string): string | null {
  const text = input.trim().replace(/^webcal:/i, "https:");
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  // The URL parser already turned every IPv4 spelling (decimal, hex, short) into dotted form.
  const host = url.hostname.replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    host.startsWith("[") ||
    /^[\d.]+$/.test(host) ||
    !host.includes(".") ||
    LOCAL_NAME.test(host)
  ) {
    return null;
  }
  return url.href;
}

const unavailable = (why: string, status?: number) =>
  new ProviderError("feed_unavailable", `Calendar link: ${why}`, status);

export async function fetchIcs(fetchFn: typeof fetch, link: string): Promise<string> {
  // One deadline for all redirects and the body.
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    let target = normalizeIcsUrl(link);
    for (let hop = 0; target; hop++) {
      const res = await fetchFn(target, {
        redirect: "manual",
        signal,
        headers: { Accept: "text/calendar" },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        if (hop === MAX_REDIRECTS) throw unavailable("too many redirects");
        const location = res.headers.get("Location");
        // Checked like the original link: a public host must not lead into a private network.
        target =
          location && URL.canParse(location, target)
            ? normalizeIcsUrl(new URL(location, target).href)
            : null;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        // Outlook sends an unpublished link through redirects to an error page with HTTP 500.
        if (hop > 0 && res.status !== 429) throw unavailable(`redirected to HTTP ${res.status}`);
        throw statusError(res.status);
      }
      const text = await readLimited(res);
      // A sign-in or error page: the calendar is no longer published.
      if (text.trimStart().startsWith("<")) throw unavailable("a web page, not a calendar");
      return text;
    }
    throw unavailable("address not allowed");
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    // Runtime errors can quote the address: replace them.
    throw new ProviderError("provider_unavailable", "Calendar link: no response");
  }
}

function statusError(status: number): ProviderError {
  if (status === 429) return new ProviderError("rate_limited", "Calendar link: HTTP 429", status);
  if (status >= 500)
    return new ProviderError("provider_unavailable", `Calendar link: HTTP ${status}`, status);
  return unavailable(`HTTP ${status}`, status);
}

/** Reads the body as UTF-8 and stops at the size limit, whatever Content-Length says. */
async function readLimited(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new ProviderError("feed_invalid", "Calendar link: larger than 5 MB");
    }
    text += decoder.decode(value, { stream: true });
  }
}
