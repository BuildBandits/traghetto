import { createSecretBox } from "@traghetto/security";
import type { SyncJobMessage, SyncProfileSummary, TwoWayPreview } from "@traghetto/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// Two-way between Microsoft (A, work) and Google (B, family). No user time zone: writes in UTC.
const NOW = Date.UTC(2026, 10, 25, 10);
const WORK = "work-cal";
const FAMILY = "family-cal";
const day = (d: number) => new Date(NOW + d * 86_400_000).toISOString().slice(0, 10);

interface GraphEv {
  id: string;
  subject: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  isAllDay?: boolean;
  showAs?: string;
  sensitivity?: string;
  isOrganizer?: boolean;
  body?: { content: string };
  singleValueExtendedProperties?: { id: string; value: string }[];
}
interface GoogleEv {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  status?: string;
  transparency?: string;
  visibility?: string;
  eventType?: string;
  description?: string;
  extendedProperties?: { private?: Record<string, string> };
}

function fakes() {
  const graph = new Map<string, GraphEv>();
  const google = new Map<string, GoogleEv>();
  const writes: { host: string; method: string; id: string; body?: Record<string, unknown> }[] = [];
  let n = 1;

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body =
      req.method === "POST" || req.method === "PATCH"
        ? ((await req.json()) as Record<string, unknown>)
        : undefined;

    if (url.hostname === "graph.microsoft.com") {
      if (url.pathname.endsWith("/calendarView")) {
        return Response.json({ value: [...graph.values()] });
      }
      const single = /^\/v1\.0\/me\/events\/(.+)$/.exec(url.pathname);
      if (single) {
        const e = graph.get(decodeURIComponent(single[1]!));
        return e ? Response.json(e) : new Response("", { status: 404 });
      }
      const m = /^\/v1\.0\/me\/calendars\/[^/]+\/events(?:\/(.+))?$/.exec(url.pathname)!;
      const id = m[1] && decodeURIComponent(m[1]);
      writes.push({ host: "graph", method: req.method, id: id ?? "new", ...(body && { body }) });
      if (req.method === "POST") {
        const newId = `ms-${n++}`;
        graph.set(newId, { ...(body as unknown as GraphEv), id: newId });
        return Response.json({ id: newId }, { status: 201 });
      }
      const e = id ? graph.get(id) : undefined;
      if (!e) return new Response("", { status: 404 });
      if (req.method === "PATCH") Object.assign(e, body);
      if (req.method === "DELETE") graph.delete(id!);
      return Response.json({ id });
    }

    if (url.hostname === "www.googleapis.com") {
      const m = /^\/calendar\/v3\/calendars\/[^/]+\/events(?:\/(.+))?$/.exec(url.pathname)!;
      const id = m[1] && decodeURIComponent(m[1]);
      if (req.method === "GET" && !id) return Response.json({ items: [...google.values()] });
      const e = id ? google.get(id) : undefined;
      if (req.method === "GET") return e ? Response.json(e) : new Response("", { status: 404 });
      writes.push({
        host: "google",
        method: req.method,
        id: (id ?? body?.id) as string,
        ...(body && { body }),
      });
      if (req.method === "POST") {
        if (google.has(body!.id as string)) return new Response("", { status: 409 });
        google.set(body!.id as string, { ...(body as unknown as GoogleEv), status: "confirmed" });
        return Response.json(body);
      }
      if (!e) return new Response("", { status: 404 });
      if (req.method === "PATCH") Object.assign(e, body);
      if (req.method === "DELETE") e.status = "cancelled";
      return Response.json(e);
    }
    throw new Error(`Unexpected ${req.method} ${req.url}`);
  };
  return { graph, google, writes, fetch: fetchFn as typeof fetch };
}

let fake: ReturnType<typeof fakes>;

const work = (id: string, d: number, over: Partial<GraphEv> = {}): GraphEv => ({
  id,
  subject: `Work ${id}`,
  start: { dateTime: `${day(d)}T09:00:00.0000000`, timeZone: "UTC" },
  end: { dateTime: `${day(d)}T10:00:00.0000000`, timeZone: "UTC" },
  showAs: "busy",
  isOrganizer: true,
  body: { content: "Agenda: do not lose me" },
  ...over,
});
const family = (id: string, d: number, over: Partial<GoogleEv> = {}): GoogleEv => ({
  id,
  summary: `Family ${id}`,
  start: { dateTime: `${day(d)}T18:00:00Z` },
  end: { dateTime: `${day(d)}T19:00:00Z` },
  status: "confirmed",
  description: "Bring cake",
  ...over,
});

async function setup() {
  const app = testApp(fake.fetch, () => NOW);
  const cookie = await login(app);
  const userId = (
    (await (await app.request("/api/v1/me", { cookie })).json()) as { userId: string }
  ).userId;
  const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
  for (const [id, provider] of [
    ["conn-ms", "microsoft"],
    ["conn-g", "google"],
  ] as const) {
    const aad = `oauth_tokens:${id}`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'readwrite', '', ?, ?)`,
      ).bind(id, userId, provider, `sub-${id}`, NOW, NOW),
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
  const created = (await (
    await app.request("/api/v1/sync-profiles", {
      method: "POST",
      cookie,
      json: {
        name: "Work and family",
        source: { connectionId: "conn-ms", calendarId: WORK, calendarName: "Work" },
        destination: { connectionId: "conn-g", calendarId: FAMILY, calendarName: "Family" },
        options: { subjectPrefix: "[W] " },
      },
    })
  ).json()) as SyncProfileSummary;
  return { app, cookie, profileId: created.id };
}

async function preview(app: ReturnType<typeof testApp>, cookie: string, id: string) {
  return (await (
    await app.request(`/api/v1/sync-profiles/${id}/preview`, { method: "POST", cookie })
  ).json()) as TwoWayPreview;
}

async function enable(app: ReturnType<typeof testApp>, cookie: string, id: string) {
  await preview(app, cookie, id);
  expect(
    (await app.request(`/api/v1/sync-profiles/${id}/enable`, { method: "POST", cookie })).status,
  ).toBe(200);
}

function run(profileId: string) {
  const fakeEnv = { ...env, SYNC_QUEUE: { send: async (_m: SyncJobMessage) => undefined } };
  return processSyncMessage(
    fakeEnv as unknown as Env,
    { fetch: fake.fetch, now: () => NOW },
    {
      profileId,
      trigger: "manual",
    },
  );
}

async function makeTwoWay(app: ReturnType<typeof testApp>, cookie: string, id: string) {
  const res = await app.request(`/api/v1/sync-profiles/${id}`, {
    method: "PATCH",
    cookie,
    json: { direction: "bidirectional" },
  });
  expect(res.status).toBe(200);
  const p = (await res.json()) as SyncProfileSummary;
  expect(p).toMatchObject({ direction: "bidirectional", enabled: false, previewedAt: null });
}

const googleCopyOf = (aId: string) =>
  [...fake.google.values()].find(
    (g) => g.extendedProperties?.private?.calendarbridgeSource === aId,
  )!;

beforeEach(async () => {
  await resetDb();
  fake = fakes();
});

describe("two-way synchronization", () => {
  it("converts a one-way profile in place, then copies family events to work without loops", async () => {
    fake.graph.set("w1", work("w1", 1));
    fake.google.set("f1", family("f1", 2));
    const { app, cookie, profileId } = await setup();
    await enable(app, cookie, profileId);
    await run(profileId); // one-way: w1 -> family
    expect(googleCopyOf("w1").summary).toBe("[W] Work w1");

    await makeTwoWay(app, cookie, profileId);
    const p = await preview(app, cookie, profileId);
    expect(p).toMatchObject({ createOnA: 1, createOnB: 0, updates: 0 });
    expect(p.sampleOnA.map((s) => s.subject)).toEqual(["Family f1"]);
    await app.request(`/api/v1/sync-profiles/${profileId}/enable`, { method: "POST", cookie });

    await run(profileId);
    const familyOnWork = [...fake.graph.values()].find((e) => e.subject === "[W] Family f1");
    expect(familyOnWork).toBeDefined();
    expect(familyOnWork).not.toHaveProperty("attendees");

    fake.writes.length = 0;
    await run(profileId);
    await run(profileId);
    expect(fake.writes).toEqual([]);
  });

  it("brings a time change made on the copy back to the original, touching only synced fields", async () => {
    fake.graph.set("w1", work("w1", 1));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);

    const copy = googleCopyOf("w1");
    copy.start = { dateTime: `${day(1)}T14:00:00Z` };
    copy.end = { dateTime: `${day(1)}T15:00:00Z` };
    fake.writes.length = 0;
    await run(profileId);

    expect(fake.writes).toHaveLength(1);
    const patch = fake.writes[0]!;
    expect(patch).toMatchObject({ host: "graph", method: "PATCH", id: "w1" });
    expect(Object.keys(patch.body!).sort()).toEqual([
      "end",
      "isAllDay",
      "showAs",
      "start",
      "subject",
    ]);
    expect(fake.graph.get("w1")!.start.dateTime).toBe(`${day(1)}T14:00:00`);
    expect(fake.graph.get("w1")!.subject).toBe("Work w1");
    expect(fake.graph.get("w1")!.body!.content).toBe("Agenda: do not lose me");
  });

  it("lets the origin win a same-field conflict and records it", async () => {
    fake.graph.set("w1", work("w1", 1));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);

    fake.graph.get("w1")!.subject = "From work";
    googleCopyOf("w1").summary = "[W] From family";
    await run(profileId);

    expect(fake.graph.get("w1")!.subject).toBe("From work");
    expect(googleCopyOf("w1").summary).toBe("[W] From work");
    const conflict = await env.DB.prepare(
      "SELECT field, origin_value, other_value, resolution FROM sync_conflicts",
    ).first();
    expect(conflict).toEqual({
      field: "subject",
      origin_value: JSON.stringify("From work"),
      other_value: JSON.stringify("From family"),
      resolution: "origin_wins",
    });
    const listed = (await (await app.request("/api/v1/conflicts", { cookie })).json()) as {
      items: unknown[];
      total: number;
    };
    expect(listed.total).toBe(1);
    expect(listed.items).toEqual([
      expect.objectContaining({
        profileName: "Work and family",
        field: "subject",
        originValue: "From work",
        otherValue: "From family",
        resolution: "origin_wins",
      }),
    ]);
  });

  it("propagates deletions both ways", async () => {
    fake.graph.set("w1", work("w1", 1));
    fake.google.set("f1", family("f1", 2));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);
    const workCopyOfFamily = [...fake.graph.entries()].find(
      ([, e]) => e.subject === "[W] Family f1",
    )![0];

    googleCopyOf("w1").status = "cancelled"; // delete the work copy in Google
    fake.google.get("f1")!.status = "cancelled"; // delete the family original in Google
    await run(profileId);

    expect(fake.graph.has("w1")).toBe(false);
    expect(fake.graph.has(workCopyOfFamily)).toBe(false);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM event_mappings").first("n")).toBe(0);
  });

  it("never deletes a meeting organized by someone else: its copy comes back instead", async () => {
    fake.graph.set("w1", work("w1", 1, { isOrganizer: false }));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);

    googleCopyOf("w1").status = "cancelled";
    await run(profileId);

    expect(fake.graph.has("w1")).toBe(true);
    expect(fake.writes.some((w) => w.host === "graph")).toBe(false);
    const live = [...fake.google.values()].filter(
      (g) => g.status !== "cancelled" && g.summary === "[W] Work w1",
    );
    expect(live).toHaveLength(1);
  });

  it("copies a Google birthday only when asked, never writes it, and lets its copy go once off", async () => {
    fake.google.set(
      "bd",
      family("bd", 2, {
        summary: "Alice's birthday",
        eventType: "birthday",
        visibility: "private",
        transparency: "transparent",
        start: { date: day(2) },
        end: { date: day(3) },
      }),
    );
    const { app, cookie, profileId } = await setup();
    const patch = (json: Record<string, unknown>) =>
      app.request(`/api/v1/sync-profiles/${profileId}`, { method: "PATCH", cookie, json });
    await patch({ direction: "bidirectional", options: { birthdays: "copy_subject" } });
    await enable(app, cookie, profileId);
    await run(profileId);
    const copies = () => [...fake.graph.values()].filter((g) => g.subject.includes("Alice"));
    expect(copies()).toHaveLength(1);

    await patch({ options: { birthdays: "skip" } });
    await enable(app, cookie, profileId);
    fake.graph.delete(copies()[0]!.id);
    fake.writes.length = 0;
    await run(profileId);

    expect(copies()).toHaveLength(0);
    expect(fake.google.get("bd")!.status).toBe("confirmed");
    expect(fake.writes).toEqual([]);
  });

  it("keeps an edit when the other side deleted the pair (edit beats delete)", async () => {
    fake.graph.set("w1", work("w1", 1));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);

    fake.graph.get("w1")!.subject = "Edited at work";
    googleCopyOf("w1").status = "cancelled";
    await run(profileId);

    expect(fake.graph.get("w1")!.subject).toBe("Edited at work");
    const live = [...fake.google.values()].filter((g) => g.status !== "cancelled");
    expect(live.map((g) => g.summary)).toEqual(["[W] Edited at work"]);
  });

  it("turning two-way off leaves the events born on the other calendar alone", async () => {
    fake.graph.set("w1", work("w1", 1));
    fake.google.set("f1", family("f1", 2));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);
    expect([...fake.graph.values()].some((e) => e.subject === "[W] Family f1")).toBe(true);

    const res = await app.request(`/api/v1/sync-profiles/${profileId}`, {
      method: "PATCH",
      cookie,
      json: { direction: "a_to_b" },
    });
    expect(res.status).toBe(200);
    await enable(app, cookie, profileId);
    fake.writes.length = 0;
    await run(profileId);
    await run(profileId);
    // The family original is never rewritten, and the work-side copy is not copied back.
    expect(fake.writes.filter((w) => w.id === "f1")).toEqual([]);
    expect(fake.google.get("f1")).toMatchObject({
      summary: "Family f1",
      description: "Bring cake",
    });
    expect([...fake.google.values()].filter((g) => g.summary?.includes("Family f1"))).toHaveLength(
      1,
    );
  });

  it("never copies a copy made by another profile", async () => {
    fake.graph.set(
      "w2",
      work("w2", 1, {
        singleValueExtendedProperties: [
          {
            id: "String {00020329-0000-0000-C000-000000000046} Name CalendarBridgeSource",
            value: "other-profile:x1",
          },
        ],
      }),
    );
    const { app, cookie, profileId } = await setup();
    await enable(app, cookie, profileId);
    await run(profileId);
    expect(fake.google.size).toBe(0);
  });

  it("refuses a profile copying the same calendars the other way", async () => {
    const { app, cookie } = await setup();
    const res = await app.request("/api/v1/sync-profiles", {
      method: "POST",
      cookie,
      json: {
        name: "Family to work",
        source: { connectionId: "conn-g", calendarId: FAMILY, calendarName: "Family" },
        destination: { connectionId: "conn-ms", calendarId: WORK, calendarName: "Work" },
      },
    });
    expect(res.status).toBe(409);
  });

  it("refuses two-way when an account is read-only", async () => {
    const { app, cookie, profileId } = await setup();
    await env.DB.prepare("UPDATE connections SET access = 'read' WHERE id = 'conn-g'").run();
    const res = await app.request(`/api/v1/sync-profiles/${profileId}`, {
      method: "PATCH",
      cookie,
      json: { direction: "bidirectional" },
    });
    expect(res.status).toBe(400);
  });
});

describe("deleting a two-way profile with its copies", () => {
  it("removes the copies on both sides and leaves every original", async () => {
    fake.graph.set("w1", work("w1", 1));
    fake.google.set("f1", family("f1", 2));
    const { app, cookie, profileId } = await setup();
    await makeTwoWay(app, cookie, profileId);
    await enable(app, cookie, profileId);
    await run(profileId);
    expect(googleCopyOf("w1").status).toBe("confirmed");
    expect([...fake.graph.values()].map((e) => e.subject)).toContain("[W] Family f1");

    vi.spyOn(env.SYNC_QUEUE, "send").mockResolvedValue(undefined as never);
    const res = await app.request(`/api/v1/sync-profiles/${profileId}?cleanup=1`, {
      method: "DELETE",
      cookie,
    });
    expect(res.status).toBe(202);
    await run(profileId);

    expect(googleCopyOf("w1").status).toBe("cancelled");
    expect(fake.google.get("f1")!.status).toBe("confirmed");
    expect([...fake.graph.keys()]).toEqual(["w1"]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_profiles").first("n")).toBe(0);
  });
});
