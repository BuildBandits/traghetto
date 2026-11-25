/** Builds an unsigned JWT for tests. Never use outside tests. */
export function fakeJwt(claims: Record<string, unknown>): string {
  const enc = (v: unknown) =>
    btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${enc({ alg: "none" })}.${enc(claims)}.sig`;
}

/** A fetch stub that answers queued responses in order and records requests. */
export function queuedFetch(responses: Response[]): typeof fetch & { calls: Request[] } {
  const calls: Request[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    const next = responses.shift();
    if (!next) throw new Error("No queued response");
    return next;
  }) as typeof fetch & { calls: Request[] };
  fn.calls = calls;
  return fn;
}
