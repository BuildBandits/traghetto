import { createSecretBox } from "@calendarbridge/security";
import type { SyncJobMessage, SyncProfileSummary } from "@calendarbridge/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// Google -> Microsoft one-way. Fixed clock: 2026-11-25T10:00:00Z.
const NOW = Date.UTC(2026, 10, 25, 10);
const FAMILY_CAL = "family-cal";
const WORK_CAL = "work-cal";

interface GEvent {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  status?: string;
  visibility?: string;
  transparency?: string;
  attendees?: { self?: boolean; responseStatus?: string }[];
}

function fakes() {
  const google = new Map<string, GEvent>();
  const graph = new Map<string, Record<string, unknown>>();
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  let nextId = 1;
  let failNextCreateAs409 = false;

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.hostname === "www.googleapis.com") {
      const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(url.pathname)!;
      expect(decodeURIComponent(m[1]!)).toBe(FAMILY_CAL);
      expect(req.method).toBe("GET"); // the source is never written
      if (m[2]) {
        const e = google.get(decodeURIComponent(m[2]));
        return e ? Response.json(e) : new Response("", { status: 404 });
      }
      return Response.json({ items: [...google.values()] });
    }
    if (url.hostname === "graph.microsoft.com" && url.pathname.endsWith("/calendarView")) {
      expect(url.pathname).toBe(`/v1.0/me/calendars/${WORK_CAL}/calendarView`);
      return Response.json({ value: [...graph.keys()].map((id) => ({ id })) });
    }
    if (url.hostname === "graph.microsoft.com") {
      const m = /^\/v1\.0\/me\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(url.pathname)!;
      expect(decodeURIComponent(m[1]!)).toBe(WORK_CAL);
      const id = m[2] && decodeURIComponent(m[2]);
      const body =
        req.method === "POST" || req.method === "PATCH"
          ? ((await req.json()) as Record<string, unknown>)
          : undefined;
      calls.push({ method: req.method, path: url.pathname, ...(body && { body }) });
      if (req.method === "GET" && !id) {
        // Marker lookup after a lost mapping.
        const filter = url.searchParams.get("$filter") ?? "";
        const value = /ep\/value eq '([^']+)'/.exec(filter)?.[1];
        const hit = [...graph.entries()].find(
          ([, e]) =>
            (e.singleValueExtendedProperties as { value: string }[] | undefined)?.[0]?.value ===
            value,
        );
        return Response.json({ value: hit ? [{ id: hit[0] }] : [] });
      }
      if (req.method === "POST") {
        if (failNextCreateAs409) {
          failNextCreateAs409 = false;
          return new Response("", { status: 409 });
        }
        const newId = `ms-${nextId++}`;
        graph.set(newId, body!);
        return Response.json({ id: newId }, { status: 201 });
      }
      if (!id || !graph.has(id)) return new Response("", { status: 404 });
      if (req.method === "PATCH") {
        Object.assign(graph.get(id)!, body);
        return Response.json({ id });
      }
      if (req.method === "DELETE") {
        graph.delete(id);
        return new Response(null, { status: 204 });
      }
      if (req.method === "GET") return Response.json({ id });
    }
    throw new Error(`Unexpected ${req.method} ${req.url}`);
  };
  return {
    google,
    graph,
    calls,
    fetch: fetchFn as typeof fetch,
    failNextCreateAs409: () => (failNextCreateAs409 = true),
  };
}

let fake: ReturnType<typeof fakes>;

async function setup(timeZone: string | null = "Europe/Rome") {
  const app = testApp(fake.fetch, () => NOW);
  const cookie = await login(app);
  const userId = (
    (await (await app.request("/api/v1/me", { cookie })).json()) as { userId: string }
  ).userId;
  const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
  for (const [id, provider, access] of [
    ["conn-g", "google", "read"],
    ["conn-ms", "microsoft", "readwrite"],
  ] as const) {
    const aad = `oauth_tokens:${id}`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', ?, ?)`,
      ).bind(id, userId, provider, `sub-${id}`, access, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO oauth_tokens (connection_id, refresh_token, access_token, access_expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).bind(
        id,
        await box.encrypt("rt", "oauth-token", aad),
        await box.encrypt(`at-${id}`, "oauth-token", aad),
        NOW + 3_600_000,
        NOW,
      ),
    ]);
  }
  if (timeZone) {
    await app.request("/api/v1/settings", { method: "PATCH", cookie, json: { timeZone } });
  }
  const res = await app.request("/api/v1/sync-profiles", {
    method: "POST",
    cookie,
    json: {
      name: "Family to work",
      source: { connectionId: "conn-g", calendarId: FAMILY_CAL, calendarName: "Family" },
      destination: { connectionId: "conn-ms", calendarId: WORK_CAL, calendarName: "Calendar" },
    },
  });
  expect(res.status).toBe(201);
  const profile = (await res.json()) as SyncProfileSummary;
  await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie });
  await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, { method: "POST", cookie });
  return profile;
}

function run(profileId: string) {
  const queue: SyncJobMessage[] = [];
  const fakeEnv = { ...env, SYNC_QUEUE: { send: async (m: SyncJobMessage) => void queue.push(m) } };
  return processSyncMessage(
    fakeEnv as unknown as Env,
    { fetch: fake.fetch, now: () => NOW },
    { profileId, trigger: "manual" },
  );
}

beforeEach(async () => {
  await resetDb();
  fake = fakes();
});

describe("Google to Microsoft", () => {
  it("writes copies with Windows time zone, local wall clock and no attendees or reminders", async () => {
    // 10:00 Rome = 09:00 UTC in winter.
    fake.google.set("g1", {
      id: "g1",
      summary: "School play",
      start: { dateTime: "2026-12-01T10:00:00+01:00" },
      end: { dateTime: "2026-12-01T11:30:00+01:00" },
    });
    fake.google.set("g2", {
      id: "g2",
      summary: "Holiday",
      start: { date: "2026-12-24" },
      end: { date: "2026-12-26" },
      transparency: "transparent",
    });
    const profile = await setup();
    await run(profile.id);

    const bodies = [...fake.graph.values()];
    const timed = bodies.find((b) => b.subject === "School play")!;
    expect(timed).toMatchObject({
      start: { dateTime: "2026-12-01T10:00:00", timeZone: "W. Europe Standard Time" },
      end: { dateTime: "2026-12-01T11:30:00", timeZone: "W. Europe Standard Time" },
      isAllDay: false,
      showAs: "busy",
      isReminderOn: false,
    });
    expect(timed).not.toHaveProperty("attendees");
    expect(timed.transactionId).toMatch(/^[0-9a-f]{32}$/);
    expect(timed.singleValueExtendedProperties).toEqual([
      { id: expect.stringContaining("CalendarBridgeSource"), value: `${profile.id}:g1` },
    ]);

    const allDay = bodies.find((b) => b.subject === "Holiday")!;
    expect(allDay).toMatchObject({
      start: { dateTime: "2026-12-24T00:00:00", timeZone: "W. Europe Standard Time" },
      end: { dateTime: "2026-12-26T00:00:00", timeZone: "W. Europe Standard Time" },
      isAllDay: true,
      showAs: "free",
    });
  });

  it("falls back to UTC without a time zone", async () => {
    fake.google.set("g1", {
      id: "g1",
      summary: "No zone",
      start: { dateTime: "2026-12-01T08:00:00Z" },
      end: { dateTime: "2026-12-01T09:00:00Z" },
    });
    const profile = await setup(null);
    await run(profile.id);
    expect([...fake.graph.values()][0]).toMatchObject({
      start: { dateTime: "2026-12-01T08:00:00", timeZone: "UTC" },
    });
  });

  it("updates, deletes, recreates user-deleted copies and never writes to Google", async () => {
    const at = (h: number) => ({ dateTime: `2026-12-0${h}T10:00:00+01:00` });
    fake.google.set("a", { id: "a", summary: "A", start: at(1), end: at(2) });
    fake.google.set("b", { id: "b", summary: "B", start: at(3), end: at(4) });
    const profile = await setup();
    await run(profile.id);
    expect(fake.graph.size).toBe(2);

    fake.google.get("a")!.summary = "A2";
    fake.google.delete("b");
    await run(profile.id);
    expect([...fake.graph.values()].map((e) => e.subject)).toEqual(["A2"]);

    // The user deletes the remaining copy in Outlook; the source changes again.
    fake.graph.clear();
    fake.google.get("a")!.summary = "A3";
    await run(profile.id); // destination check finds the copy gone and recreates it
    expect([...fake.graph.values()].map((e) => e.subject)).toEqual(["A3"]);
    const posts = fake.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(3);
    // The recreate must not reuse the original transactionId (Graph could deduplicate it).
    expect(posts[2]!.body!.transactionId).not.toBe(posts[0]!.body!.transactionId);
  });

  it("treats a declined or cancelled Google event as removed", async () => {
    fake.google.set("a", {
      id: "a",
      summary: "Party",
      start: { dateTime: "2026-12-05T18:00:00+01:00" },
      end: { dateTime: "2026-12-05T20:00:00+01:00" },
    });
    const profile = await setup();
    await run(profile.id);
    expect(fake.graph.size).toBe(1);
    fake.google.get("a")!.attendees = [{ self: true, responseStatus: "declined" }];
    await run(profile.id);
    expect(fake.graph.size).toBe(0);
  });

  it("recovers a copy whose mapping was lost instead of duplicating it", async () => {
    fake.google.set("a", {
      id: "a",
      summary: "A",
      start: { dateTime: "2026-12-05T18:00:00+01:00" },
      end: { dateTime: "2026-12-05T19:00:00+01:00" },
    });
    const profile = await setup();
    await run(profile.id);
    await env.DB.prepare("DELETE FROM event_mappings").run();
    fake.failNextCreateAs409();
    await run(profile.id);
    expect(fake.graph.size).toBe(1);
    expect(
      await env.DB.prepare("SELECT dest_event_id FROM event_mappings").first("dest_event_id"),
    ).toBe("ms-1");
  });
});
