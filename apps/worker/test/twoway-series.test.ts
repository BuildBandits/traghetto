import { createSecretBox } from "@calendarbridge/security";
import type { SyncJobMessage, SyncProfileSummary, TwoWayPreview } from "@calendarbridge/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// Two-way, series mode, Microsoft (A, work) and Google (B, family). Clock 2026-11-25T10:00Z.
const NOW = Date.UTC(2026, 10, 25, 10);
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

interface Override {
  subject?: string;
  startMs?: number;
  cancelled?: boolean;
}
interface Series {
  id: string;
  subject: string;
  firstMs: number; // first occurrence start (UTC)
  count: number;
  marker?: string | undefined; // CalendarBridge marker value (`profileId:sourceId`) when it is a copy
  organizer?: boolean; // Graph: false = organized by someone else (protected when attendees)
  overrides: Map<number, Override>; // by occurrence index
}

function fakes() {
  const graph = new Map<string, Series>();
  const google = new Map<string, Series>();
  const writes: { host: "graph" | "google"; method: string; id: string }[] = [];
  const hidden = new Set<string>(); // series left out of the window scans (not of /instances)
  const reads: string[] = []; // GET master paths, to prove idle series are not re-read
  let n = 1;

  const instances = (s: Series) =>
    Array.from({ length: s.count }, (_, i) => {
      const o = s.overrides.get(i) ?? {};
      const originalMs = s.firstMs + i * DAY;
      const startMs = o.startMs ?? originalMs;
      return {
        i,
        originalMs,
        startMs,
        subject: o.subject ?? s.subject,
        cancelled: o.cancelled === true,
      };
    }).filter((x) => !x.cancelled);

  // Graph shapes. The marker property is returned with its real id filter shape: the provider
  // reads singleValueExtendedProperties[0].value as `profileId:sourceEventId`.
  const gTime = (ms: number) => ({ dateTime: iso(ms).replace("Z", ".0000000"), timeZone: "UTC" });
  const gMarker = (s: Series) =>
    s.marker ? { singleValueExtendedProperties: [{ id: "marker", value: s.marker }] } : {};
  const gAttendees = (s: Series) =>
    s.organizer === false
      ? { attendees: [{ emailAddress: { address: "alice@contoso.com" }, type: "required" }] }
      : {};
  const graphMaster = (s: Series) => ({
    id: s.id,
    subject: s.subject,
    type: "seriesMaster",
    start: gTime(s.firstMs),
    end: gTime(s.firstMs + 3_600_000),
    showAs: "busy",
    isOrganizer: s.organizer !== false,
    ...gAttendees(s),
    originalStartTimeZone: "UTC",
    recurrence: {
      pattern: { type: "daily", interval: 1 },
      range: {
        type: "numbered",
        startDate: iso(s.firstMs).slice(0, 10),
        numberOfOccurrences: s.count,
      },
    },
    ...gMarker(s),
  });
  const graphInstance = (s: Series, x: ReturnType<typeof instances>[number]) => ({
    id: `${s.id}-${x.i}`,
    subject: x.subject,
    type: x.startMs === x.originalMs && x.subject === s.subject ? "occurrence" : "exception",
    seriesMasterId: s.id,
    originalStart: iso(x.originalMs),
    start: gTime(x.startMs),
    end: gTime(x.startMs + 3_600_000),
    showAs: "busy",
    isOrganizer: s.organizer !== false,
    ...gAttendees(s),
    ...gMarker(s),
  });

  // Google shapes
  const ggMarker = (s: Series) =>
    s.marker
      ? {
          extendedProperties: {
            private: {
              calendarbridgeProfile: s.marker.split(":")[0]!,
              calendarbridgeSource: s.marker.split(":")[1] ?? "",
            },
          },
        }
      : {};
  const ggMaster = (s: Series) => ({
    id: s.id,
    status: "confirmed",
    summary: s.subject,
    start: { dateTime: iso(s.firstMs), timeZone: "UTC" },
    end: { dateTime: iso(s.firstMs + 3_600_000), timeZone: "UTC" },
    recurrence: [`RRULE:FREQ=DAILY;COUNT=${s.count}`],
    ...ggMarker(s),
  });
  const ggInstance = (s: Series, x: ReturnType<typeof instances>[number]) => ({
    id: `${s.id}_${iso(x.originalMs).replace(/[-:]/g, "")}`,
    status: "confirmed",
    summary: x.subject,
    recurringEventId: s.id,
    originalStartTime: { dateTime: iso(x.originalMs) },
    start: { dateTime: iso(x.startMs) },
    end: { dateTime: iso(x.startMs + 3_600_000) },
    ...ggMarker(s),
  });

  const findInstance = (map: Map<string, Series>, id: string, isGoogle: boolean) => {
    for (const s of map.values()) {
      for (let i = 0; i < s.count; i++) {
        const instId = isGoogle
          ? `${s.id}_${iso(s.firstMs + i * DAY).replace(/[-:]/g, "")}`
          : `${s.id}-${i}`;
        if (instId === id) return { s, i };
      }
    }
    return null;
  };
  const msOf = (t?: { dateTime?: string }) =>
    t?.dateTime
      ? Date.parse(t.dateTime.endsWith("Z") ? t.dateTime : `${t.dateTime.replace(/\.0+$/, "")}Z`)
      : undefined;
  const countOf = (b: Record<string, unknown>): number | undefined => {
    const r = b.recurrence as { range?: { numberOfOccurrences?: number } } | string[] | undefined;
    if (Array.isArray(r)) return Number(/COUNT=(\d+)/.exec(r[0] ?? "")?.[1]);
    return r?.range?.numberOfOccurrences;
  };

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body =
      req.method === "POST" || req.method === "PATCH"
        ? ((await req.json()) as Record<string, unknown>)
        : undefined;
    const isGraph = url.hostname === "graph.microsoft.com";
    const map = isGraph ? graph : google;

    if (req.method === "GET") {
      if (isGraph && url.pathname.endsWith("/calendarView")) {
        return Response.json({
          value: [...graph.values()]
            .filter((s) => !hidden.has(s.id))
            .flatMap((s) => instances(s).map((x) => graphInstance(s, x))),
        });
      }
      if (!isGraph && /\/events$/.test(url.pathname)) {
        return Response.json({
          items: [...google.values()]
            .filter((s) => !hidden.has(s.id))
            .flatMap((s) => instances(s).map((x) => ggInstance(s, x))),
        });
      }
      const inst = /\/events\/([^/]+)\/instances$/.exec(url.pathname);
      if (inst) {
        const s = map.get(decodeURIComponent(inst[1]!));
        if (!s) return new Response("", { status: 404 });
        const list = instances(s).map((x) => (isGraph ? graphInstance(s, x) : ggInstance(s, x)));
        return Response.json(isGraph ? { value: list } : { items: list });
      }
      const one = /\/events\/([^/]+)$/.exec(url.pathname);
      const id = decodeURIComponent(one![1]!);
      reads.push(id);
      const s = map.get(id);
      if (s) return Response.json(isGraph ? graphMaster(s) : ggMaster(s));
      return new Response("", { status: 404 });
    }

    const m = /\/events(?:\/([^/]+))?$/.exec(url.pathname)!;
    const id = m[1] ? decodeURIComponent(m[1]) : undefined;
    writes.push({
      host: isGraph ? "graph" : "google",
      method: req.method,
      id: id ?? (body?.id as string) ?? "new",
    });

    if (req.method === "POST") {
      const newId = isGraph ? `ms-${n++}` : (body!.id as string);
      const start = msOf(body!.start as { dateTime?: string })!;
      const props = body!.extendedProperties as { private?: Record<string, string> } | undefined;
      const sv = body!.singleValueExtendedProperties as { value: string }[] | undefined;
      map.set(newId, {
        id: newId,
        subject: (body!.subject ?? body!.summary) as string,
        firstMs: start,
        count: countOf(body!) ?? 1,
        marker:
          sv?.[0]?.value ??
          (props?.private
            ? `${props.private.calendarbridgeProfile}:${props.private.calendarbridgeSource}`
            : undefined),
        overrides: new Map(),
      });
      return Response.json({ id: newId }, { status: isGraph ? 201 : 200 });
    }
    const s = id ? map.get(id) : undefined;
    if (s) {
      if (req.method === "DELETE") {
        map.delete(id!);
        return isGraph
          ? new Response(null, { status: 204 })
          : Response.json({ id, status: "cancelled" });
      }
      if (body!.subject !== undefined || body!.summary !== undefined)
        s.subject = (body!.subject ?? body!.summary) as string;
      if (body!.start) s.firstMs = msOf(body!.start as { dateTime?: string })!;
      const c = countOf(body!);
      if (c !== undefined) s.count = c;
      return Response.json({ id, status: "confirmed" });
    }
    const hit = id ? findInstance(map, id, !isGraph) : null;
    if (!hit) return new Response("", { status: 404 });
    const o = hit.s.overrides.get(hit.i) ?? {};
    if (req.method === "DELETE") o.cancelled = true;
    else {
      if (body!.subject !== undefined || body!.summary !== undefined)
        o.subject = (body!.subject ?? body!.summary) as string;
      if (body!.start) {
        const ms = msOf(body!.start as { dateTime?: string });
        if (ms !== undefined) o.startMs = ms;
      }
    }
    hit.s.overrides.set(hit.i, o);
    return isGraph && req.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({ id, status: "confirmed" });
  };
  return { graph, google, writes, reads, hidden, instances, fetch: fetchFn as typeof fetch };
}

let fake: ReturnType<typeof fakes>;

async function setup(opts: { oneWayRun?: boolean } = {}) {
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
        source: { connectionId: "conn-ms", calendarId: "work-cal", calendarName: "Work" },
        destination: { connectionId: "conn-g", calendarId: "family-cal", calendarName: "Family" },
        options: { subjectPrefix: "[W] ", recurrence: "series" },
      },
    })
  ).json()) as SyncProfileSummary;
  if (opts.oneWayRun) {
    // One-way creates the copy series first.
    await app.request(`/api/v1/sync-profiles/${created.id}/preview`, { method: "POST", cookie });
    await app.request(`/api/v1/sync-profiles/${created.id}/enable`, { method: "POST", cookie });
    await run(created.id);
  }
  const res = await app.request(`/api/v1/sync-profiles/${created.id}`, {
    method: "PATCH",
    cookie,
    json: { direction: "bidirectional" },
  });
  expect(res.status).toBe(200);
  const preview = (await (
    await app.request(`/api/v1/sync-profiles/${created.id}/preview`, { method: "POST", cookie })
  ).json()) as TwoWayPreview;
  expect(
    (await app.request(`/api/v1/sync-profiles/${created.id}/enable`, { method: "POST", cookie }))
      .status,
  ).toBe(200);
  return { app, cookie, profileId: created.id, preview };
}

function run(profileId: string) {
  const sent: SyncJobMessage[] = [];
  const fakeEnv = { ...env, SYNC_QUEUE: { send: async (m: SyncJobMessage) => void sent.push(m) } };
  return processSyncMessage(
    fakeEnv as unknown as Env,
    { fetch: fake.fetch, now: () => NOW },
    { profileId, trigger: "manual" },
  ).then(() => sent);
}

const series = (id: string, over: Partial<Series> = {}): Series => ({
  id,
  subject: "Stand-up",
  firstMs: NOW + DAY - 3_600_000, // day +1 09:00Z
  count: 3,
  overrides: new Map(),
  ...over,
});

beforeEach(async () => {
  await resetDb();
  fake = fakes();
});

describe("two-way recurring series", () => {
  it("copies a Microsoft series to Google as one series, and a rerun writes nothing", async () => {
    fake.graph.set("m1", series("m1"));
    const { profileId, preview } = await setup();
    expect(preview.series).toEqual({ create: 1, update: 0 });
    await run(profileId);
    const copies = [...fake.google.values()];
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ subject: "[W] Stand-up", count: 3 });

    fake.writes.length = 0;
    await run(profileId); // stores the fingerprint after the first sync
    expect(fake.writes).toEqual([]);
    await run(profileId);
    expect(fake.writes).toEqual([]);
  });

  it("copies a Google series to Microsoft as one series", async () => {
    fake.google.set("g1", series("g1", { subject: "Piano" }));
    const { profileId } = await setup();
    await run(profileId);
    const copies = [...fake.graph.values()];
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ subject: "[W] Piano", count: 3 });
    await run(profileId);
    fake.writes.length = 0;
    await run(profileId);
    expect(fake.writes).toEqual([]);
  });

  it("adopts a series pair left by one-way mode and syncs a moved occurrence back", async () => {
    fake.graph.set("m1", series("m1"));
    const { profileId } = await setup({ oneWayRun: true });
    expect(fake.google.size).toBe(1);
    await run(profileId);
    await run(profileId);
    expect(fake.google.size).toBe(1);
    const copy = [...fake.google.values()][0]!;
    copy.overrides.set(1, { startMs: copy.firstMs + DAY + 3_600_000 });
    await run(profileId);
    expect(fake.google.size).toBe(1);
    expect(fake.graph.get("m1")!.overrides.get(1)?.startMs).toBe(copy.firstMs + DAY + 3_600_000);
  });

  it("does not re-read a series that is out of the window on both sides", async () => {
    fake.graph.set("m1", series("m1"));
    const { profileId } = await setup();
    await run(profileId);
    await run(profileId);
    fake.hidden.add("m1");
    fake.hidden.add([...fake.google.keys()][0]!);
    fake.reads.length = 0;
    fake.writes.length = 0;
    await run(profileId);
    expect(fake.reads).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("recreates a deleted original from the copy without doubling the subject prefix", async () => {
    fake.graph.set("m1", series("m1"));
    const { profileId } = await setup();
    await run(profileId);
    await run(profileId);
    [...fake.google.values()][0]!.subject = "[W] Renamed";
    fake.graph.delete("m1");
    await run(profileId);
    expect([...fake.graph.values()]).toHaveLength(1);
    expect([...fake.graph.values()][0]!.subject).toBe("Renamed");
  });
});
