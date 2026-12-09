import { env } from "cloudflare:test";
import { createApp } from "../src/app";

export const ORIGIN = "https://cb.example.com";
export const PASSWORD = "test-admin-password";

/** A fetch stub routed by URL prefix; records every outbound request. */
export function stubFetch(routes: Record<string, (req: Request) => Response | Promise<Response>>) {
  const calls: Request[] = [];
  const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    calls.push(req.clone());
    const key = Object.keys(routes).find((prefix) => req.url.startsWith(prefix));
    if (!key) throw new Error(`Unexpected outbound request to ${req.url}`);
    return routes[key]!(req);
  };
  return Object.assign(fn as typeof fetch, { calls });
}

export function testApp(fetchFn: typeof fetch = stubFetch({}), now = () => Date.now()) {
  const app = createApp({ fetch: fetchFn, now });
  return {
    request(path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) {
      const headers = new Headers(init.headers);
      if (init.cookie) headers.set("Cookie", init.cookie);
      if (init.json !== undefined) headers.set("Content-Type", "application/json");
      if (init.method && init.method !== "GET" && !headers.has("Origin")) {
        headers.set("Origin", ORIGIN);
      }
      return app.request(
        `${ORIGIN}${path}`,
        { ...init, headers, ...(init.json !== undefined && { body: JSON.stringify(init.json) }) },
        env,
      );
    },
  };
}

export async function login(app: ReturnType<typeof testApp>): Promise<string> {
  const res = await app.request("/api/v1/auth/login", {
    method: "POST",
    json: { password: PASSWORD },
  });
  if (res.status !== 204) throw new Error(`login failed: ${res.status}`);
  await env.DB.prepare(
    "UPDATE sessions SET scope = 'full', expires_at = created_at + 2592000000 WHERE scope = 'enroll'",
  ).run();
  const cookie = res.headers.get("Set-Cookie")!;
  return cookie.split(";")[0]!;
}

export async function resetDb() {
  await env.DB.batch(
    [
      "invitations",
      "auth_challenges",
      "auth_passkeys",
      "auth_recovery_codes",
      "auth_totp",
      "email_reports",
      "user_settings",
      "sync_conflicts",
      "sync_runs",
      "series_occurrences",
      "event_mappings",
      "sync_jobs",
      "sync_profiles",
      "sessions",
      "oauth_transactions",
      "connections",
      "login_attempts",
      "instance_settings",
      "users",
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
}
