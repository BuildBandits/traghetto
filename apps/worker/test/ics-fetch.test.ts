import { ProviderError } from "@traghetto/core";
import { describe, expect, it } from "vitest";
import { fetchIcs, normalizeIcsUrl } from "../src/ics/fetch";

const URL_ = "https://calendar.contoso.com/secret-token/calendar.ics";
const ICS = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";

/** Answers each request with the next response; records the requested URLs. */
function fake(...answers: (Response | Error)[]) {
  const urls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const next = answers.shift();
    if (!next) throw new Error("Unexpected request");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetchFn, urls };
}
const redirect = (location: string) =>
  new Response(null, { status: 302, headers: { Location: location } });
const calendar = () => new Response(ICS, { headers: { "Content-Type": "text/calendar" } });

async function failure(...answers: (Response | Error)[]) {
  const { fetchFn, urls } = fake(...answers);
  const err: unknown = await fetchIcs(fetchFn, URL_).then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof ProviderError)) throw new Error("Expected a ProviderError");
  expect(err.message).not.toMatch(/contoso|secret-token|https?:/);
  return { category: err.category, urls };
}

describe("normalizeIcsUrl", () => {
  it("accepts https and webcal links", () => {
    expect(normalizeIcsUrl(` ${URL_} `)).toBe(URL_);
    expect(normalizeIcsUrl("webcal://contoso.com/a.ics?x=1")).toBe("https://contoso.com/a.ics?x=1");
    expect(normalizeIcsUrl("https://contoso.com:443/a.ics")).toBe("https://contoso.com/a.ics");
  });

  it.each([
    "",
    "calendar.ics",
    "http://contoso.com/a.ics",
    "file:///etc/passwd",
    "https://user:pass@contoso.com/a.ics",
    "https://contoso.com:8443/a.ics",
    "https://10.0.0.1/a.ics",
    "https://2130706433/a.ics",
    "https://0x7f.1/a.ics",
    "https://[::1]/a.ics",
    "https://localhost/a.ics",
    "https://nas/a.ics",
    "https://nas.local/a.ics",
    "https://nas.local./a.ics",
    "https://files.internal/a.ics",
    "https://x.localhost/a.ics",
  ])("rejects %s", (url) => {
    expect(normalizeIcsUrl(url)).toBeNull();
  });
});

describe("fetchIcs", () => {
  it("returns the calendar text", async () => {
    expect(await fetchIcs(fake(calendar()).fetchFn, URL_)).toBe(ICS);
  });

  it("follows up to three redirects, also relative ones", async () => {
    const { fetchFn, urls } = fake(
      redirect("/b.ics"),
      redirect("https://contoso.com/c.ics"),
      redirect("https://contoso.com/d.ics"),
      calendar(),
    );
    expect(await fetchIcs(fetchFn, URL_)).toBe(ICS);
    expect(urls.slice(1)).toEqual([
      "https://calendar.contoso.com/b.ics",
      "https://contoso.com/c.ics",
      "https://contoso.com/d.ics",
    ]);
  });

  it("stops at the fourth redirect", async () => {
    const hop = () => redirect("https://contoso.com/next.ics");
    const r = await failure(hop(), hop(), hop(), hop());
    expect(r.category).toBe("feed_unavailable");
    expect(r.urls).toHaveLength(4);
  });

  it.each(["http://contoso.com/a.ics", "https://127.0.0.1/a.ics", "https://nas.local/", ""])(
    "never requests a redirect to %s",
    async (location) => {
      const r = await failure(redirect(location));
      expect(r.category).toBe("feed_unavailable");
      expect(r.urls).toHaveLength(1);
    },
  );

  it.each([
    [401, "feed_unavailable"],
    [403, "feed_unavailable"],
    [404, "feed_unavailable"],
    [410, "feed_unavailable"],
    [429, "rate_limited"],
    [500, "provider_unavailable"],
    [503, "provider_unavailable"],
  ])("maps HTTP %i to %s", async (status, category) => {
    expect((await failure(new Response("no", { status }))).category).toBe(category);
  });

  it("recognizes an unpublished Outlook link: redirects that end in an error page", async () => {
    const page = new Response("<html></html>", {
      status: 500,
      headers: { "Content-Type": "text/html" },
    });
    const r = await failure(redirect("/owa/auth/errorFE.aspx"), redirect("/mail/error.html"), page);
    expect(r.category).toBe("feed_unavailable");
  });

  it("treats a web page as an unavailable calendar", async () => {
    const page = (type: string) =>
      new Response("\n<!DOCTYPE html><title>Sign in</title>", {
        headers: { "Content-Type": type },
      });
    expect((await failure(page("text/html; charset=utf-8"))).category).toBe("feed_unavailable");
    expect((await failure(page("text/plain"))).category).toBe("feed_unavailable");
  });

  it("maps timeouts and network errors to a temporary failure", async () => {
    const timeout = new DOMException(`Timed out: ${URL_}`, "TimeoutError");
    expect((await failure(timeout)).category).toBe("provider_unavailable");
    expect((await failure(new TypeError(`Cannot reach ${URL_}`))).category).toBe(
      "provider_unavailable",
    );
  });

  it("stops reading an endless body at the size limit", async () => {
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent++;
        c.enqueue(new Uint8Array(1024 * 1024).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect((await failure(new Response(body))).category).toBe("feed_invalid");
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(9);
  });
});
