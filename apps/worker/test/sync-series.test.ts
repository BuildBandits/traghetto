import { createSecretBox } from "@calendarbridge/security";
import type { SyncJobMessage, SyncPreview, SyncProfileSummary } from "@calendarbridge/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// Microsoft (A) -> Google (B), one-way, series mode. Clock: 2026-11-25T10:00:00Z.
const NOW = Date.UTC(2026, 10, 25, 10);
const WORK = "work-cal";
const FAMILY = "family-cal";
const day = (d: number) => new Date(NOW + d * 86_400_000).toISOString().slice(0, 10);

interface Occ {
  id: string;
  originalDay: number;
  startHour: number;
  subject?: string;
}

function fakes() {
  // Source series: daily, 09:00-10:00 UTC, three occurrences from day +1.
  let pattern: Record<string, unknown> = { type: "daily", interval: 1 };
  const occurrences = new Map<string, Occ>([
    ["o1", { id: "o1", originalDay: 1, startHour: 9 }],
    ["o2", { id: "o2", originalDay: 2, startHour: 9 }],
    ["o3", { id: "o3", originalDay: 3, startHour: 9 }],
  ]);
  const graphDate = (d: number, h: number) => ({
    dateTime: `${day(d)}T${String(h).padStart(2, "0")}:00:00.0000000`,
    timeZone: "UTC",
  });
  const master = () => ({
    id: "m1",
    subject: "Stand-up",
    type: "seriesMaster",
    start: graphDate(1, 9),
    end: graphDate(1, 10),
    showAs: "busy",
    isOrganizer: true,
    originalStartTimeZone: "UTC",
    recurrence: { pattern, range: { type: "numbered", startDate: day(1), numberOfOccurrences: 3 } },
  });
  const occurrence = (o: Occ) => ({
    id: o.id,
    subject: o.subject ?? "Stand-up",
    type: o.startHour === 9 && !o.subject ? "occurrence" : "exception",
    seriesMasterId: "m1",
    originalStart: `${day(o.originalDay)}T09:00:00Z`,
    start: graphDate(o.originalDay, o.startHour),
    end: graphDate(o.originalDay, o.startHour + 1),
    showAs: "busy",
    isOrganizer: true,
  });

  // Google destination: series masters plus per-instance overrides and cancellations.
  const gSeries = new Map<string, Record<string, unknown>>();
  const gOverrides = new Map<string, Record<string, unknown>>();
  const gCancelled = new Set<string>();
  const writes: { method: string; id: string }[] = [];

  const expand = (id: string) => {
    const s = gSeries.get(id)!;
    const count = Number(/COUNT=(\d+)/.exec((s.recurrence as string[])[0]!)?.[1] ?? 0);
    const first = Date.parse((s.start as { dateTime: string }).dateTime);
    return Array.from({ length: count }, (_, i) => {
      const start = new Date(first + i * 86_400_000).toISOString().replace(".000Z", "Z");
      const end = new Date(first + i * 86_400_000 + 3_600_000).toISOString().replace(".000Z", "Z");
      const instId = `${id}_${start.replace(/[-:]/g, "")}`;
      return {
        id: instId,
        summary: s.summary,
        recurringEventId: id,
        originalStartTime: { dateTime: start },
        start: { dateTime: start },
        end: { dateTime: end },
        ...gOverrides.get(instId),
      };
    }).filter((e) => !gCancelled.has(e.id));
  };

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body =
      req.method === "POST" || req.method === "PATCH"
        ? ((await req.json()) as Record<string, unknown>)
        : undefined;
    if (url.hostname === "graph.microsoft.com") {
      if (url.pathname.endsWith("/calendarView")) {
        return Response.json({ value: [...occurrences.values()].map(occurrence) });
      }
      if (url.pathname === "/v1.0/me/events/m1") return Response.json(master());
      throw new Error(`Unexpected Graph ${req.url}`);
    }
    const m = /^\/calendar\/v3\/calendars\/[^/]+\/events(?:\/([^/]+))?(\/instances)?$/.exec(
      url.pathname,
    )!;
    const id = m[1] && decodeURIComponent(m[1]);
    if (m[2]) return Response.json({ items: expand(id!) });
    if (req.method === "GET" && !id) {
      return Response.json({ items: [...gSeries.keys()].map((gid) => ({ id: gid })) });
    }
    writes.push({ method: req.method, id: (id ?? body?.id) as string });
    if (req.method === "POST") {
      gSeries.set(body!.id as string, body!);
      return Response.json(body);
    }
    if (id && gSeries.has(id)) {
      if (req.method === "PATCH") Object.assign(gSeries.get(id)!, body);
      if (req.method === "DELETE") gSeries.delete(id);
      return Response.json({ id, status: "confirmed" });
    }
    if (req.method === "PATCH") {
      gOverrides.set(id!, { ...gOverrides.get(id!), ...body });
      return Response.json({ id, status: "confirmed" });
    }
    if (req.method === "DELETE") {
      gCancelled.add(id!);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected Google ${req.method} ${req.url}`);
  };
  return {
    occurrences,
    setPattern: (p: Record<string, unknown>) => (pattern = p),
    gSeries,
    expand,
    writes,
    fetch: fetchFn as typeof fetch,
  };
}

let fake: ReturnType<typeof fakes>;

async function setup(options: Record<string, unknown> = {}) {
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
        await box.encrypt("at", "oauth-token", aad),
        NOW + 3_600_000,
        NOW,
      ),
    ]);
  }
  const res = await app.request("/api/v1/sync-profiles", {
    method: "POST",
    cookie,
    json: {
      name: "Work to family",
      source: { connectionId: "conn-ms", calendarId: WORK, calendarName: "Work" },
      destination: { connectionId: "conn-g", calendarId: FAMILY, calendarName: "Family" },
      options,
    },
  });
  const profile = (await res.json()) as SyncProfileSummary;
  const preview = (await (
    await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie })
  ).json()) as SyncPreview;
  await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, { method: "POST", cookie });
  return { app, cookie, profile, preview };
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

beforeEach(async () => {
  await resetDb();
  fake = fakes();
});

describe("recurring series (one-way, series mode)", () => {
  it("creates one real series in the destination and does nothing on a rerun", async () => {
    const { profile, preview } = await setup();
    expect(profile.options.recurrence).toBe("series");
    expect(preview.series).toEqual({ create: 1, update: 0 });
    await run(profile.id);

    expect(fake.gSeries.size).toBe(1);
    const [copy] = [...fake.gSeries.values()];
    expect(copy!.recurrence).toEqual(["RRULE:FREQ=DAILY;COUNT=3"]);
    expect(copy!.summary).toBe("Stand-up");
    expect(fake.expand([...fake.gSeries.keys()][0]!)).toHaveLength(3);

    fake.writes.length = 0;
    await run(profile.id);
    expect(fake.writes).toEqual([]);
  });

  it("mirrors a moved and a cancelled occurrence, leaving the others alone", async () => {
    const { profile } = await setup();
    await run(profile.id);
    const seriesId = [...fake.gSeries.keys()][0]!;

    fake.occurrences.set("o2", { id: "o2", originalDay: 2, startHour: 11 }); // moved to 11:00
    fake.occurrences.delete("o3"); // cancelled
    fake.writes.length = 0;
    await run(profile.id);

    const instances = fake.expand(seriesId);
    expect(instances).toHaveLength(2);
    const moved = instances.find((i) => i.originalStartTime.dateTime.startsWith(day(2)))!;
    expect(moved.start.dateTime).toBe(`${day(2)}T11:00:00Z`);
    // Exactly: master patch, one instance patch, one instance delete.
    expect(fake.writes.map((w) => w.method).sort()).toEqual(["DELETE", "PATCH", "PATCH"]);
  });

  it("copies an unsupported pattern as occurrences instead of a series", async () => {
    fake.setPattern({
      type: "relativeMonthly",
      interval: 1,
      daysOfWeek: ["monday", "tuesday"],
      index: "first",
    });
    const { profile } = await setup();
    await run(profile.id); // detects the unsupported rule
    await run(profile.id); // copies its occurrences one by one
    expect(fake.gSeries.size).toBe(3);
    expect([...fake.gSeries.values()].every((s) => !s.recurrence)).toBe(true);
    const row = await env.DB.prepare(
      "SELECT kind FROM event_mappings WHERE source_event_id = 'm1'",
    ).first("kind");
    expect(row).toBe("series_unsupported");
  });

  it("switching an occurrences profile to series replaces the occurrence copies", async () => {
    const { app, cookie, profile } = await setup({ recurrence: "occurrences" });
    await run(profile.id);
    expect(fake.gSeries.size).toBe(3); // three single copies

    const patched = await app.request(`/api/v1/sync-profiles/${profile.id}`, {
      method: "PATCH",
      cookie,
      json: { options: { recurrence: "series" } },
    });
    expect(patched.status).toBe(200);
    await app.request(`/api/v1/sync-profiles/${profile.id}/preview`, { method: "POST", cookie });
    await app.request(`/api/v1/sync-profiles/${profile.id}/enable`, { method: "POST", cookie });
    await run(profile.id);

    const remaining = [...fake.gSeries.values()];
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.recurrence).toEqual(["RRULE:FREQ=DAILY;COUNT=3"]);
  });
});
