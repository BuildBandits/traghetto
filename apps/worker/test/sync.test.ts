import { googleOAuth } from "@traghetto/provider-google";
import { createSecretBox } from "@traghetto/security";
import type { SyncJobMessage, SyncPreview, SyncProfileSummary } from "@traghetto/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchDueProfiles, processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// The cases that run many sync passes; the rest keep the 15 s default (vitest.config.ts).
const HEAVY_TIMEOUT_MS = 60_000;

// Fixed clock: 2026-11-25T10:00:00Z. Window -15/+90 days.
const NOW = Date.UTC(2026, 10, 25, 10);
const WORK_CAL = "work-cal";
const FAMILY_CAL = "family-cal";

interface SourceEvent {
  id: string;
  subject: string;
  start: string; // UTC, Graph format without offset
  end: string;
  isAllDay?: boolean;
  sensitivity?: string;
  isCancelled?: boolean;
  showAs?: string;
  responseStatus?: { response: string };
}

/** In-memory Microsoft Graph (source) and Google Calendar (destination). */
function fakeProviders() {
  const source = new Map<string, SourceEvent>();
  const google = new Map<string, { status: string; body: Record<string, unknown> }>();
  const mutations: { method: string; id: string }[] = [];
  let pageSize = 100;

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);

    if (url.hostname === "graph.microsoft.com") {
      const single = /^\/v1\.0\/me\/events\/(.+)$/.exec(url.pathname);
      if (single) {
        const e = source.get(decodeURIComponent(single[1]!));
        return e ? Response.json(graph(e)) : new Response("", { status: 404 });
      }
      expect(url.pathname).toBe(`/v1.0/me/calendars/${WORK_CAL}/calendarView`);
      const min = Date.parse(url.searchParams.get("startDateTime")!);
      const max = Date.parse(url.searchParams.get("endDateTime")!);
      const all = [...source.values()].filter((e) => {
        const t = Date.parse(`${e.start}Z`);
        return t >= min && t < max;
      });
      const skip = Number(url.searchParams.get("$skip") ?? 0);
      const page = all.slice(skip, skip + pageSize);
      const next = new URL(url);
      next.searchParams.set("$skip", String(skip + pageSize));
      return Response.json({
        value: page.map(graph),
        ...(skip + pageSize < all.length && { "@odata.nextLink": next.toString() }),
      });
    }

    if (url.hostname === "www.googleapis.com") {
      expect(url.searchParams.get("sendUpdates") ?? "none").toBe("none");
      const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(url.pathname)!;
      expect(decodeURIComponent(m[1]!)).toBe(FAMILY_CAL);
      const id = m[2] && decodeURIComponent(m[2]);
      if (req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        mutations.push({ method: "POST", id: body.id as string });
        if (google.has(body.id as string)) return new Response("", { status: 409 });
        google.set(body.id as string, { status: "confirmed", body });
        return Response.json(body);
      }
      const existing = id ? google.get(id) : undefined;
      if (req.method === "GET" && !id) {
        expect(url.searchParams.get("singleEvents")).toBe("true");
        return Response.json({
          items: [...google.entries()].map(([gid, g]) => ({
            ...g.body,
            id: gid,
            status: g.status,
          })),
        });
      }
      if (req.method === "GET") {
        return existing
          ? Response.json({ ...existing.body, id, status: existing.status })
          : new Response("", { status: 404 });
      }
      mutations.push({ method: req.method, id: id! });
      if (!existing) return new Response("", { status: 404 });
      if (req.method === "PATCH") {
        const patch = (await req.json()) as Record<string, unknown>;
        if (typeof patch.status === "string") existing.status = patch.status;
        Object.assign(existing.body, patch);
        return Response.json({ ...existing.body, status: existing.status });
      }
      if (req.method === "DELETE") {
        existing.status = "cancelled";
        return new Response(null, { status: 204 });
      }
    }
    throw new Error(`Unexpected request ${req.method} ${req.url}`);
  };

  const graph = (e: SourceEvent) => ({
    id: e.id,
    subject: e.subject,
    start: { dateTime: `${e.start}.0000000`, timeZone: "UTC" },
    end: { dateTime: `${e.end}.0000000`, timeZone: "UTC" },
    isAllDay: e.isAllDay ?? false,
    isCancelled: e.isCancelled ?? false,
    showAs: e.showAs ?? "busy",
    sensitivity: e.sensitivity ?? "normal",
    type: "singleInstance",
    responseStatus: e.responseStatus ?? { response: "accepted" },
  });

  const activeCopies = () =>
    [...google.values()].filter((g) => g.status !== "cancelled").map((g) => g.body);

  return {
    source,
    google,
    mutations,
    activeCopies,
    fetch: handler as typeof fetch,
    setPageSize: (n: number) => (pageSize = n),
  };
}

const ev = (id: string, day: number, over: Partial<SourceEvent> = {}): SourceEvent => {
  const d = new Date(NOW + day * 86_400_000).toISOString().slice(0, 10);
  return { id, subject: `Meeting ${id}`, start: `${d}T09:00:00`, end: `${d}T10:00:00`, ...over };
};

async function seedConnections(): Promise<{ app: ReturnType<typeof testApp>; cookie: string }> {
  const fake = currentFake!;
  const app = testApp(fake.fetch, () => NOW);
  const cookie = await login(app);
  const userId = (
    (await (await app.request("/api/v1/me", { cookie })).json()) as { userId: string }
  ).userId;
  const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
  for (const [id, provider, access] of [
    ["conn-ms", "microsoft", "read"],
    ["conn-g", "google", "readwrite"],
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
  return { app, cookie };
}

let currentFake: ReturnType<typeof fakeProviders> | undefined;

async function createProfile(
  app: ReturnType<typeof testApp>,
  cookie: string,
  options: Record<string, unknown> = {},
): Promise<SyncProfileSummary> {
  const res = await app.request("/api/v1/sync-profiles", {
    method: "POST",
    cookie,
    json: {
      name: "Work to family",
      source: { connectionId: "conn-ms", calendarId: WORK_CAL, calendarName: "Calendar" },
      destination: { connectionId: "conn-g", calendarId: FAMILY_CAL, calendarName: "Family" },
      options,
    },
  });
  expect(res.status).toBe(201);
  return (await res.json()) as SyncProfileSummary;
}

function run(profileId: string, queue: SyncJobMessage[] = []) {
  const fakeEnv = { ...env, SYNC_QUEUE: { send: async (m: SyncJobMessage) => void queue.push(m) } };
  return processSyncMessage(
    fakeEnv as unknown as Env,
    { fetch: currentFake!.fetch, now: () => NOW },
    {
      profileId,
      trigger: "manual",
    },
  );
}

async function enable(app: ReturnType<typeof testApp>, cookie: string, id: string) {
  expect(
    (await app.request(`/api/v1/sync-profiles/${id}/preview`, { method: "POST", cookie })).status,
  ).toBe(200);
  expect(
    (await app.request(`/api/v1/sync-profiles/${id}/enable`, { method: "POST", cookie })).status,
  ).toBe(200);
}

beforeEach(async () => {
  await resetDb();
  currentFake = fakeProviders();
});

describe("profiles", () => {
  it("refuses to enable a profile whose destination account is read-only", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await env.DB.prepare("UPDATE connections SET access = 'read' WHERE id = 'conn-g'").run();
    await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie });
    const res = await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, {
      method: "POST",
      cookie,
    });
    expect(res.status).toBe(400);
  });

  it("making the destination account read-only pauses the profile and blocks enabling", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    const res = await app.request("/api/v1/connections/conn-g/access", {
      method: "POST",
      cookie,
      json: { access: "read" },
    });
    expect(res.status).toBe(204);
    const row = await env.DB.prepare(
      "SELECT enabled, health_status, health_reason FROM sync_profiles WHERE id = ?",
    )
      .bind(profile.id)
      .first();
    expect(row).toEqual({ enabled: 0, health_status: "paused", health_reason: "read_only" });
    const again = await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, {
      method: "POST",
      cookie,
    });
    expect(again.status).toBe(400);
    const missing = await app.request("/api/v1/connections/nope/access", {
      method: "POST",
      cookie,
      json: { access: "read" },
    });
    expect(missing.status).toBe(404);
    // No write scopes granted: write access needs a new sign-in.
    const denied = await app.request("/api/v1/connections/conn-g/access", {
      method: "POST",
      cookie,
      json: { access: "readwrite" },
    });
    expect(denied.status).toBe(409);
    // Write scopes granted at connect: write access comes back without a new sign-in.
    await env.DB.prepare("UPDATE connections SET granted_scopes = ? WHERE id = 'conn-g'")
      .bind(googleOAuth.scopesFor("readwrite").join(" "))
      .run();
    const back = await app.request("/api/v1/connections/conn-g/access", {
      method: "POST",
      cookie,
      json: { access: "readwrite" },
    });
    expect(back.status).toBe(204);
    const enabled = await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, {
      method: "POST",
      cookie,
    });
    expect(enabled.status).toBe(200);
  });

  it("caps the number of profiles per person", async () => {
    const { app, cookie } = await seedConnections();
    for (let i = 0; i < 10; i++) {
      await env.DB.prepare(
        `INSERT INTO sync_profiles (id, user_id, name, a_connection_id, a_calendar_id, a_calendar_name,
           b_connection_id, b_calendar_id, b_calendar_name, options, created_at, updated_at)
         SELECT ?1, user_id, 'P', 'conn-ms', ?1, 'A', 'conn-g', ?1, 'B', '{}', 0, 0
           FROM connections WHERE id = 'conn-g'`,
      )
        .bind(`p${i}`)
        .run();
    }
    const res = await app.request("/api/v1/sync-profiles", {
      method: "POST",
      cookie,
      json: {
        name: "One too many",
        source: { connectionId: "conn-ms", calendarId: WORK_CAL, calendarName: "Calendar" },
        destination: { connectionId: "conn-g", calendarId: FAMILY_CAL, calendarName: "Family" },
        options: {},
      },
    });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("At most 10");
  });

  it("requires a preview before enabling and shows what would be created", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    fake.source.set("p", ev("p", 2, { sensitivity: "private", subject: "Doctor" }));
    fake.source.set("old", ev("old", -30));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);

    const early = await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, {
      method: "POST",
      cookie,
    });
    expect(early.status).toBe(409);

    const preview = (await (
      await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie })
    ).json()) as SyncPreview;
    expect(preview.window).toEqual({
      timeMin: "2026-11-10T00:00:00Z",
      timeMax: "2027-02-24T00:00:00Z",
    });
    expect(preview.creates).toBe(2);
    expect(preview.sample.map((s) => s.subject)).toEqual(["Meeting a", "Busy"]);
    expect(fake.mutations).toEqual([]);
  });

  it("rejects a read-only destination and unsupported directions", async () => {
    const { app, cookie } = await seedConnections();
    const res = await app.request("/api/v1/sync-profiles", {
      method: "POST",
      cookie,
      json: {
        name: "x",
        source: { connectionId: "conn-g", calendarId: "a", calendarName: "a" },
        destination: { connectionId: "conn-ms", calendarId: "b", calendarName: "b" },
      },
    });
    expect(res.status).toBe(400);
  });
});

describe("one-way run", () => {
  it("creates copies once, records mappings and changes nothing on a rerun", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    fake.source.set(
      "b",
      ev("b", 3, { isAllDay: true, start: "2026-11-28T00:00:00", end: "2026-11-29T00:00:00" }),
    );
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);

    await run(profile.id);
    expect(fake.activeCopies()).toHaveLength(2);
    const allDay = fake.activeCopies().find((c) => c.summary === "Meeting b")!;
    expect(allDay.start).toEqual({ date: "2026-11-28" });
    expect(allDay.end).toEqual({ date: "2026-11-29" });
    expect(allDay).not.toHaveProperty("attendees");

    fake.mutations.length = 0;
    await run(profile.id);
    expect(fake.mutations).toEqual([]);

    const runs = await env.DB.prepare(
      "SELECT outcome, created FROM sync_runs ORDER BY started_at",
    ).all();
    expect(runs.results.map((r) => r.outcome)).toEqual(["succeeded", "succeeded"]);
  });

  it("updates a moved event and deletes a copy whose source was deleted", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    fake.source.set("b", ev("b", 2));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);

    fake.source.set("a", ev("a", 1, { subject: "Moved" }));
    fake.source.delete("b");
    await run(profile.id);
    expect(fake.activeCopies().map((c) => c.summary)).toEqual(["Moved"]);
  });

  it("leaves a copy alone when its source moved outside the window", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);

    fake.source.set("a", ev("a", 200)); // outside +90
    fake.mutations.length = 0;
    await run(profile.id);
    expect(fake.mutations).toEqual([]);
    expect(fake.activeCopies()).toHaveLength(1);
    expect(
      await env.DB.prepare("SELECT status FROM event_mappings WHERE source_event_id = 'a'").first(
        "status",
      ),
    ).toBe("out_of_window");
  });

  it("recreates a copy the user deleted and never touches unmapped events", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    fake.google.set("family-dinner", { status: "confirmed", body: { summary: "Family dinner" } });
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);

    // The user deletes the copy in Google, then the source changes.
    const copyId = [...fake.google.keys()].find((k) => k !== "family-dinner")!;
    fake.google.get(copyId)!.status = "cancelled";
    fake.source.set("a", ev("a", 1, { subject: "Changed" }));
    await run(profile.id); // destination check finds it gone and restores it

    expect(fake.google.get(copyId)!.status).toBe("confirmed");
    expect(fake.google.get(copyId)!.body.summary).toBe("Changed");
    expect(fake.mutations.filter((m) => m.method === "POST")).toHaveLength(1);
    expect(fake.mutations.some((m) => m.id === "family-dinner")).toBe(false);
    expect(fake.google.get("family-dinner")!.status).toBe("confirmed");
  });

  it("removes the copy when the meeting is declined, and keeps private details out", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1, { sensitivity: "private", subject: "Therapy" }));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    expect(fake.activeCopies().map((c) => c.summary)).toEqual(["Busy"]);

    fake.source.set("a", ev("a", 1, { responseStatus: { response: "declined" } }));
    await run(profile.id);
    expect(fake.activeCopies()).toEqual([]);
  });

  it("adopts a copy created by an interrupted run instead of duplicating it", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    // Simulate a lost mapping write.
    await env.DB.prepare("DELETE FROM event_mappings").run();
    await run(profile.id);
    expect(fake.activeCopies()).toHaveLength(1);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM event_mappings").first("n")).toBe(1);
  });

  it("pauses on a bulk delete until the user confirms", async () => {
    const fake = currentFake!;
    for (let i = 0; i < 10; i++) fake.source.set(`e${i}`, ev(`e${i}`, 1 + i));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    expect(fake.activeCopies()).toHaveLength(10);

    fake.source.clear();
    await run(profile.id);
    expect(fake.activeCopies()).toHaveLength(10);
    const paused = (await (
      await app.request("/api/v1/sync-profiles", { cookie })
    ).json()) as SyncProfileSummary[];
    expect(paused[0]).toMatchObject({ health: "paused", healthReason: "bulk_delete_confirmation" });

    const confirm = await app.request(`/api/v1/sync-profiles/${profile.id}/confirm-deletes`, {
      method: "POST",
      cookie,
    });
    expect(confirm.status).toBe(200);
    await run(profile.id);
    expect(fake.activeCopies()).toEqual([]);
  });

  it(
    "pauses a large bulk delete before the first deletion, even beyond one run step",
    async () => {
      const fake = currentFake!;
      for (let i = 0; i < 200; i++) fake.source.set(`e${i}`, ev(`e${i}`, 1 + (i % 80)));
      const { app, cookie } = await seedConnections();
      const profile = await createProfile(app, cookie);
      await enable(app, cookie, profile.id);
      for (let i = 0; i < 40 && fake.activeCopies().length < 200; i++) await run(profile.id);
      expect(fake.activeCopies()).toHaveLength(200);

      fake.source.clear();
      await run(profile.id);
      expect(fake.activeCopies()).toHaveLength(200);
      const [p] = (await (
        await app.request("/api/v1/sync-profiles", { cookie })
      ).json()) as SyncProfileSummary[];
      expect(p).toMatchObject({ health: "paused", healthReason: "bulk_delete_confirmation" });
      // Up to 40 sync passes over 200 events: under a loaded machine it ran past 15 s.
    },
    HEAVY_TIMEOUT_MS,
  );

  it(
    "stops at the call budget and enqueues a continuation",
    async () => {
      const fake = currentFake!;
      fake.setPageSize(20);
      for (let i = 0; i < 60; i++) fake.source.set(`e${i}`, ev(`e${i}`, 1 + (i % 80)));
      const { app, cookie } = await seedConnections();
      const profile = await createProfile(app, cookie);
      await enable(app, cookie, profile.id);

      const queue: SyncJobMessage[] = [];
      await run(profile.id, queue);
      const first = fake.activeCopies().length;
      expect(first).toBeGreaterThan(0);
      expect(first).toBeLessThan(60);
      expect(queue).toEqual([{ profileId: profile.id, trigger: "continuation" }]);
      const runRow = await env.DB.prepare("SELECT outcome, provider_calls FROM sync_runs").first<{
        outcome: string;
        provider_calls: number;
      }>();
      expect(runRow!.outcome).toBe("partial");
      expect(runRow!.provider_calls).toBeLessThanOrEqual(40);

      for (let i = 0; i < 5 && queue.length > 0; i++) {
        queue.length = 0;
        await run(profile.id, queue);
      }
      expect(fake.activeCopies()).toHaveLength(60);
    },
    HEAVY_TIMEOUT_MS,
  );

  it("does not run a paused or disabled profile, and skips when the lease is held", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await run(profile.id); // not enabled
    expect(fake.mutations).toEqual([]);

    await enable(app, cookie, profile.id);
    await env.DB.prepare(
      `INSERT INTO sync_jobs (id, profile_id, user_id, status, lease_owner, lease_expires_at, created_at, updated_at)
       SELECT 'held', id, user_id, 'running', 'other', ?, 0, 0 FROM sync_profiles`,
    )
      .bind(NOW + 60_000)
      .run();
    await run(profile.id);
    expect(fake.mutations).toEqual([]);
  });
});

describe("scheduler", () => {
  it("dispatches enabled, due profiles once per interval", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    const sent: unknown[] = [];
    const fakeEnv = {
      ...env,
      SYNC_QUEUE: {
        sendBatch: async (msgs: { body: unknown }[]) => void sent.push(...msgs.map((m) => m.body)),
      },
    } as unknown as Env;
    expect(await dispatchDueProfiles(fakeEnv, NOW)).toBe(1);
    expect(sent).toEqual([{ profileId: profile.id, trigger: "schedule" }]);
    expect(await dispatchDueProfiles(fakeEnv, NOW + 60_000)).toBe(0);
    expect(await dispatchDueProfiles(fakeEnv, NOW + 5 * 60_000)).toBe(0); // default interval is 30
    expect(await dispatchDueProfiles(fakeEnv, NOW + 30 * 60_000)).toBe(1);
  });
});

describe("live run state", () => {
  it("reports a run in progress, then idle with a typical duration", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    const list = async () =>
      (
        (await (await app.request("/api/v1/sync-profiles", { cookie })).json()) as {
          activeRun: { status: string } | null;
          typicalSeconds: number | null;
        }[]
      )[0]!;
    expect((await list()).activeRun).toBeNull();
    // A job held by a run in progress is reported as running.
    await env.DB.prepare(
      `INSERT INTO sync_jobs (id, profile_id, user_id, status, lease_owner, created_at, updated_at)
       SELECT 'j1', id, user_id, 'running', 'x', 1, 1 FROM sync_profiles`,
    ).run();
    expect((await list()).activeRun).toMatchObject({ status: "running" });
    await env.DB.prepare("DELETE FROM sync_jobs WHERE id = 'j1'").run();
    await run(profile.id);
    const after = await list();
    expect(after.activeRun).toBeNull();
    expect(after.typicalSeconds).toBe(1);
  });
});

describe("time zone setting", () => {
  it("validates the zone and writes copies with it", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    expect(await (await app.request("/api/v1/settings", { cookie })).json()).toEqual({
      timeZone: null,
      activityRetentionDays: 30,
    });
    const bad = await app.request("/api/v1/settings", {
      method: "PATCH",
      cookie,
      json: { timeZone: "Mars/Olympus" },
    });
    expect(bad.status).toBe(400);
    const ok = await app.request("/api/v1/settings", {
      method: "PATCH",
      cookie,
      json: { timeZone: "Europe/Rome" },
    });
    expect(ok.status).toBe(200);

    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    const [copy] = fake.activeCopies();
    expect(copy!.start).toEqual({ dateTime: expect.stringMatching(/Z$/), timeZone: "Europe/Rome" });
  });
});

describe("adopting pre-existing copies (gSyncit migration)", () => {
  const day1 = new Date(NOW + 86_400_000).toISOString().slice(0, 10);
  const old = (subject: string, startH: number, endH: number) => ({
    status: "confirmed",
    body: {
      summary: subject,
      start: { dateTime: `${day1}T${String(startH).padStart(2, "0")}:00:00+00:00` },
      end: { dateTime: `${day1}T${String(endH).padStart(2, "0")}:00:00+00:00` },
      description: "Synced by gSyncit",
    },
  });

  it("finds identical pairs, adopts confirmed ones and keeps the old event", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1)); // 09:00-10:00 "Meeting a"
    fake.source.set("b", ev("b", 1, { start: `${day1}T14:00:00`, end: `${day1}T15:00:00` }));
    fake.google.set("gsync-a", old("Meeting a", 9, 10));
    fake.google.set("gsync-other", old("Meeting b", 9, 10)); // same subject as b, wrong time
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    expect(fake.activeCopies()).toHaveLength(4);

    const scan = (await (
      await app.request(`/api/v1/sync-profiles/${profile.id}/duplicates`, {
        method: "POST",
        cookie,
      })
    ).json()) as {
      pairs: { sourceEventId: string; existingId: string }[];
      unmatchedCopies: number;
    };
    expect(scan.pairs).toEqual([
      expect.objectContaining({ sourceEventId: "a", existingId: "gsync-a", subject: "Meeting a" }),
    ]);
    expect(scan.unmatchedCopies).toBe(1);

    const adopt = await app.request(`/api/v1/sync-profiles/${profile.id}/adopt`, {
      method: "POST",
      cookie,
      json: {
        pairs: [
          { sourceEventId: "a", existingId: "gsync-a" },
          // Not a scanned pair: must be refused.
          { sourceEventId: "b", existingId: "gsync-other" },
        ],
      },
    });
    expect(await adopt.json()).toEqual({ adopted: 1, rejected: 1 });
    expect(
      fake
        .activeCopies()
        .map((c) => c.summary)
        .sort(),
    ).toEqual(["Meeting a", "Meeting b", "Meeting b"]);
    expect(fake.google.get("gsync-a")!.status).toBe("confirmed");
    expect(fake.google.get("gsync-other")!.status).toBe("confirmed");

    // Unchanged source: the adopted event is left as it is.
    fake.mutations.length = 0;
    await run(profile.id);
    expect(fake.mutations).toEqual([]);
    expect(fake.google.get("gsync-a")!.body.description).toBe("Synced by gSyncit");

    // Source changes: the adopted event is updated, no new copy appears.
    fake.source.set("a", ev("a", 1, { subject: "Renamed" }));
    await run(profile.id);
    expect(fake.google.get("gsync-a")!.body.summary).toBe("Renamed");
    expect(fake.mutations.filter((m) => m.method === "POST")).toEqual([]);
  });
});

describe("editing a profile", () => {
  it("switching private events to real subjects pauses, previews and then updates copies", async () => {
    const fake = currentFake!;
    fake.source.set("p", ev("p", 1, { sensitivity: "private", subject: "Dentist" }));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    expect(fake.activeCopies().map((c) => c.summary)).toEqual(["Busy"]);

    const patched = (await (
      await app.request(`/api/v1/sync-profiles/${profile.id}`, {
        method: "PATCH",
        cookie,
        json: { options: { privateEvents: "copy_subject" } },
      })
    ).json()) as SyncProfileSummary;
    expect(patched).toMatchObject({ enabled: false, previewedAt: null });
    expect(patched.options.privateEvents).toBe("copy_subject");
    expect(patched.options.skipDeclined).toBe(true);

    const preview = (await (
      await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie })
    ).json()) as SyncPreview;
    expect(preview.updates).toBe(1);
    await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, { method: "POST", cookie });
    await run(profile.id);
    expect(fake.activeCopies().map((c) => c.summary)).toEqual(["Dentist"]);
  });

  it("changing only the name or interval keeps the profile running", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    const patched = (await (
      await app.request(`/api/v1/sync-profiles/${profile.id}`, {
        method: "PATCH",
        cookie,
        json: { name: "Renamed", intervalMinutes: 15, windowFutureDays: 120 },
      })
    ).json()) as SyncProfileSummary;
    expect(patched).toMatchObject({ name: "Renamed", intervalMinutes: 15, enabled: true });
  });
});

describe("destination check", () => {
  it("restores a deleted copy even when the source did not change", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    await run(profile.id);
    const copyId = [...fake.google.keys()][0]!;

    fake.google.get(copyId)!.status = "cancelled"; // the user deletes the copy
    fake.mutations.length = 0;
    await run(profile.id);
    expect(fake.google.get(copyId)!.status).toBe("confirmed");
    expect(fake.mutations).toEqual([{ method: "PATCH", id: copyId }]);

    // Nothing else to do afterwards.
    fake.mutations.length = 0;
    await run(profile.id);
    expect(fake.mutations).toEqual([]);
  });
});

describe("run health", () => {
  it("records the error message of a failed run and clears it after a success", async () => {
    const fake = currentFake!;
    fake.source.set("a", ev("a", 1));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);

    const realFetch = fake.fetch;
    currentFake = {
      ...fake,
      fetch: (() => Promise.reject(new TypeError("network down"))) as typeof fetch,
    };
    await run(profile.id);
    currentFake = { ...fake, fetch: realFetch };

    const failed = (await (await app.request("/api/v1/sync-runs", { cookie })).json()) as {
      outcome: string;
      errorCategory: string;
      errorMessage: string;
    }[];
    expect(failed[0]).toMatchObject({
      outcome: "failed",
      errorCategory: "unexpected_error",
      errorMessage: "network down",
    });
    let [p] = (await (
      await app.request("/api/v1/sync-profiles", { cookie })
    ).json()) as SyncProfileSummary[];
    expect(p!.healthReason).toBe("unexpected_error");

    await run(profile.id);
    [p] = (await (
      await app.request("/api/v1/sync-profiles", { cookie })
    ).json()) as SyncProfileSummary[];
    expect(p).toMatchObject({ health: "healthy", healthReason: null });

    // The Activity summary counts both runs in one UTC day.
    // Paging: one run per page, newest first.
    const all = (await (await app.request("/api/v1/sync-runs", { cookie })).json()) as {
      id: string;
    }[];
    expect(all).toHaveLength(2);
    const second = (await (
      await app.request("/api/v1/sync-runs?page=2&size=1", { cookie })
    ).json()) as { id: string }[];
    expect(second.map((r) => r.id)).toEqual([all[1]!.id]);
    const summary = await (await app.request("/api/v1/sync-runs/summary", { cookie })).json();
    expect(summary).toEqual([
      {
        day: new Date(NOW).toISOString().slice(0, 10),
        runs: 2,
        ok: 1,
        failed: 1,
        paused: 0,
        created: 1,
        updated: 0,
        deleted: 0,
      },
    ]);
  });
});

describe("sync interval", () => {
  it("defaults to 30 minutes and accepts 5 minutes to 1 day", async () => {
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    expect(profile.intervalMinutes).toBe(30);
    const patch = (minutes: number) =>
      app.request(`/api/v1/sync-profiles/${profile.id}`, {
        method: "PATCH",
        cookie,
        json: { intervalMinutes: minutes },
      });
    expect((await patch(1440)).status).toBe(200);
    expect((await patch(4)).status).toBe(400);
    expect((await patch(1441)).status).toBe(400);
  });
});

describe("deleting a profile with its copies", () => {
  async function synced(n: number) {
    const fake = currentFake!;
    for (let i = 0; i < n; i++) fake.source.set(`e${i}`, ev(`e${i}`, 1 + (i % 30)));
    const { app, cookie } = await seedConnections();
    const profile = await createProfile(app, cookie);
    await enable(app, cookie, profile.id);
    const queue: SyncJobMessage[] = [];
    await run(profile.id, queue);
    while (queue.length) await run(queue.shift()!.profileId, queue);
    expect(fake.activeCopies()).toHaveLength(n);
    // The route queues the first slice; the tests run the slices themselves.
    vi.spyOn(env.SYNC_QUEUE, "send").mockResolvedValue(undefined as never);
    return { app, cookie, profile, fake };
  }

  it("removes only marked copies, keeps an adopted event, then deletes the profile", async () => {
    const { app, cookie, profile, fake } = await synced(3);
    // Find duplicates adopted an event the person made (and removed the copy): no copy marker,
    // never deleted.
    const adopted = await env.DB.prepare(
      "SELECT dest_event_id FROM event_mappings WHERE profile_id = ? AND source_event_id = 'e2'",
    )
      .bind(profile.id)
      .first<string>("dest_event_id");
    fake.google.get(adopted!)!.status = "cancelled";
    fake.google.set("own", { status: "confirmed", body: { summary: "Mine" } });
    await env.DB.prepare(
      "UPDATE event_mappings SET dest_event_id = 'own' WHERE profile_id = ? AND source_event_id = 'e2'",
    )
      .bind(profile.id)
      .run();
    const copies = await app.request(`/api/v1/sync-profiles/${profile.id}/copies`, { cookie });
    expect(await copies.json()).toEqual({ count: 3 });

    const res = await app.request(`/api/v1/sync-profiles/${profile.id}?cleanup=1`, {
      method: "DELETE",
      cookie,
    });
    expect(res.status).toBe(202);
    const list = (await (
      await app.request("/api/v1/sync-profiles", { cookie })
    ).json()) as SyncProfileSummary[];
    expect(list[0]!.removing).toEqual({ remaining: 3 });
    // Other actions treat a profile being removed as gone.
    expect(
      (await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, { method: "POST", cookie }))
        .status,
    ).toBe(404);

    await run(profile.id);
    expect(fake.activeCopies()).toEqual([{ summary: "Mine" }]);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_profiles").first("n");
    expect(left).toBe(0);
  });

  it("works in slices within the call budget and continues", async () => {
    const { app, cookie, profile, fake } = await synced(25);
    await app.request(`/api/v1/sync-profiles/${profile.id}?cleanup=1`, {
      method: "DELETE",
      cookie,
    });
    const queue: SyncJobMessage[] = [];
    await run(profile.id, queue);
    expect(queue).toEqual([{ profileId: profile.id, trigger: "continuation" }]);
    expect(fake.activeCopies().length).toBeGreaterThan(0);
    await run(profile.id);
    expect(fake.activeCopies()).toEqual([]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_profiles").first("n")).toBe(0);
  });

  it("is refused for a read-only account; deleting without cleanup keeps the copies", async () => {
    const { app, cookie, profile, fake } = await synced(2);
    await env.DB.prepare("UPDATE connections SET access = 'read' WHERE id = 'conn-g'").run();
    const refused = await app.request(`/api/v1/sync-profiles/${profile.id}?cleanup=1`, {
      method: "DELETE",
      cookie,
    });
    expect(refused.status).toBe(400);
    const res = await app.request(`/api/v1/sync-profiles/${profile.id}`, {
      method: "DELETE",
      cookie,
    });
    expect(res.status).toBe(204);
    expect(fake.activeCopies()).toHaveLength(2);
  });
});
