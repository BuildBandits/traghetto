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
  rrule?: string[]; // Google: recurrence lines returned instead of the generated rule
  overrides: Map<number, Override>; // by occurrence index
}

function fakes() {
  const graph = new Map<string, Series>();
  const google = new Map<string, Series>();
  const writes: { host: "graph" | "google"; method: string; id: string }[] = [];
  const hidden = new Set<string>(); // series left out of the window scans (not of /instances)
  const reads: string[] = []; // GET master paths, to prove idle series are not re-read
  // Google keeps a deleted event as "cancelled": its id stays taken (POST 409) until it is restored.
  const tombstones = new Map<string, Series>();
  const transactions = new Map<string, string>();
  const cancelGoogle = (id: string) => {
    tombstones.set(id, google.get(id)!);
    google.delete(id);
  };
  const state = {
    calls: 0,
    // Runs before a write is applied; a Response replaces the fake's own answer.
    hook: undefined as
      | ((w: { host: "graph" | "google"; method: string; id: string }) => Response | undefined)
      | undefined,
  };
  let n = 1;

  const instancesAll = (s: Series) =>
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
    });
  const instances = (s: Series) => instancesAll(s).filter((x) => !x.cancelled);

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
    recurrence: s.rrule ?? [`RRULE:FREQ=DAILY;COUNT=${s.count}`],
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
    state.calls++;
    const req = new Request(input, init);
    const url = new URL(req.url);
    // List and instance requests return what overlaps the requested window, as both APIs do.
    const min = url.searchParams.get("timeMin") ?? url.searchParams.get("startDateTime");
    const max = url.searchParams.get("timeMax") ?? url.searchParams.get("endDateTime");
    const inRange = (x: { startMs: number }) =>
      (!min || x.startMs + 3_600_000 > Date.parse(min)) && (!max || x.startMs < Date.parse(max));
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
            .flatMap((s) =>
              instances(s)
                .filter(inRange)
                .map((x) => graphInstance(s, x)),
            ),
        });
      }
      if (!isGraph && /\/events$/.test(url.pathname)) {
        return Response.json({
          items: [...google.values()]
            .filter((s) => !hidden.has(s.id))
            .flatMap((s) =>
              instances(s)
                .filter(inRange)
                .map((x) => ggInstance(s, x)),
            ),
        });
      }
      const inst = /\/events\/([^/]+)\/instances$/.exec(url.pathname);
      if (inst) {
        const masterId = decodeURIComponent(inst[1]!);
        if (!isGraph && tombstones.has(masterId)) return Response.json({ items: [] });
        const s = map.get(masterId);
        if (!s) return new Response("", { status: 404 });
        const list = instances(s)
          .filter(inRange)
          .map((x) => (isGraph ? graphInstance(s, x) : ggInstance(s, x)));
        return Response.json(isGraph ? { value: list } : { items: list });
      }
      const one = /\/events\/([^/]+)$/.exec(url.pathname);
      const id = decodeURIComponent(one![1]!);
      reads.push(id);
      const s = map.get(id);
      if (s) return Response.json(isGraph ? graphMaster(s) : ggMaster(s));
      const dead = isGraph ? undefined : tombstones.get(id);
      if (dead) return Response.json({ ...ggMaster(dead), status: "cancelled" });
      // One instance: Graph no longer finds a cancelled occurrence; Google returns it cancelled.
      const hit = findInstance(map, id, !isGraph);
      const x = hit ? instancesAll(hit.s)[hit.i] : undefined;
      if (!hit || !x || (isGraph && x.cancelled)) return new Response("", { status: 404 });
      return Response.json(
        isGraph
          ? graphInstance(hit.s, x)
          : { ...ggInstance(hit.s, x), status: x.cancelled ? "cancelled" : "confirmed" },
      );
    }

    const m = /\/events(?:\/([^/]+))?$/.exec(url.pathname)!;
    const id = m[1] ? decodeURIComponent(m[1]) : undefined;
    const write = {
      host: isGraph ? ("graph" as const) : ("google" as const),
      method: req.method,
      id: id ?? (body?.id as string) ?? "new",
    };
    writes.push(write);
    const hooked = state.hook?.(write);
    if (hooked) return hooked;

    if (!isGraph && req.method === "POST" && (google.has(write.id) || tombstones.has(write.id))) {
      return new Response("", { status: 409 });
    }
    const dead = !isGraph && id ? tombstones.get(id) : undefined;
    if (dead && req.method === "DELETE") return new Response("", { status: 410 });
    if (dead && req.method === "PATCH") {
      // Patching a deleted event leaves it cancelled unless the body confirms it again.
      if (body!.status !== "confirmed") return Response.json({ id, status: "cancelled" });
      tombstones.delete(id!);
      google.set(id!, dead);
    }

    if (req.method === "POST") {
      // Graph discards a repeated transactionId and answers with the event it already made.
      const tx = isGraph ? (body!.transactionId as string | undefined) : undefined;
      if (tx && transactions.has(tx) && map.has(transactions.get(tx)!)) {
        return Response.json({ id: transactions.get(tx) }, { status: 201 });
      }
      const newId = isGraph ? `ms-${n++}` : (body!.id as string);
      if (tx) transactions.set(tx, newId);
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
        if (isGraph) map.delete(id!);
        else cancelGoogle(id!);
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
  return {
    graph,
    google,
    tombstones,
    cancelGoogle,
    state,
    writes,
    reads,
    hidden,
    instances,
    fetch: fetchFn as typeof fetch,
  };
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
    expect(preview.series).toEqual({ create: 1, update: 0, unchecked: 0 });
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

  it("an initial sync of many series makes progress every run and completes", async () => {
    for (let i = 1; i <= 40; i++)
      fake.graph.set(`m${i}`, series(`m${i}`, { subject: `Series ${i}` }));
    const { profileId } = await setup();
    const sizes: number[] = [];
    for (let i = 0; i < 20 && fake.google.size < 40; i++) {
      await run(profileId);
      sizes.push(fake.google.size);
    }
    expect(sizes.at(-1)).toBe(40);
    sizes.forEach((n, i) => expect(n).toBeGreaterThan(i ? sizes[i - 1]! : 0));

    fake.writes.length = 0;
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

  async function synced(seriesOnA = true) {
    if (seriesOnA) fake.graph.set("m1", series("m1"));
    const ctx = await setup();
    await run(ctx.profileId);
    await run(ctx.profileId); // stores fingerprints
    const copy = [...fake.google.values()][0]!;
    return { ...ctx, copy, original: fake.graph.get("m1")! };
  }

  it("an occurrence moved on the copy moves the original occurrence", async () => {
    const { profileId, copy, original } = await synced();
    copy.overrides.set(1, { startMs: copy.firstMs + DAY + 2 * 3_600_000 });
    await run(profileId);
    expect(original.overrides.get(1)?.startMs).toBe(original.firstMs + DAY + 2 * 3_600_000);
  });

  it("a rule change on the copy changes the original series", async () => {
    const { profileId, copy, original } = await synced();
    copy.count = 2;
    await run(profileId);
    expect(original.count).toBe(2);
  });

  it("when both sides change the rule the origin wins and the conflict is logged", async () => {
    const { profileId, copy, original } = await synced();
    copy.count = 2;
    original.count = 5;
    await run(profileId);
    expect(copy.count).toBe(5);
    const row = await env.DB.prepare("SELECT field, resolution FROM sync_conflicts").first<{
      field: string;
      resolution: string;
    }>();
    expect(row).toEqual({ field: "rule", resolution: "origin_wins" });
  });

  it("an occurrence cancelled on one side is cancelled on the other", async () => {
    const { profileId, copy, original } = await synced();
    original.overrides.set(2, { cancelled: true });
    await run(profileId);
    expect(copy.overrides.get(2)?.cancelled).toBe(true);
  });

  it("a cancellation beats an edit of the same occurrence and the edit is logged", async () => {
    const { profileId, copy, original } = await synced();
    original.overrides.set(1, { cancelled: true });
    copy.overrides.set(1, { subject: "[W] Moved stand-up" });
    await run(profileId);
    expect(copy.overrides.get(1)?.cancelled).toBe(true);
    const row = await env.DB.prepare("SELECT field FROM sync_conflicts").first<{
      field: string;
    }>();
    expect(row?.field).toBe("cancelled");
  });

  it("never cancels an occurrence of a meeting organized by someone else", async () => {
    fake.graph.set("m1", series("m1", { organizer: false }));
    const { profileId, copy, original } = await synced(false);
    copy.overrides.set(0, { cancelled: true });
    fake.writes.length = 0;
    await run(profileId);
    expect(original.overrides.get(0)?.cancelled).toBeUndefined();
    expect(fake.writes.filter((w) => w.host === "graph")).toEqual([]);
    const row = await env.DB.prepare("SELECT field FROM sync_conflicts").first<{ field: string }>();
    expect(row?.field).toBe("cancelled");
  });

  it("deleting the original series deletes the copy", async () => {
    const { profileId } = await synced();
    fake.graph.delete("m1");
    await run(profileId);
    expect(fake.google.size).toBe(0);
  });

  it("switching an occurrences profile to series replaces the single copies with one series", async () => {
    fake.graph.set("m1", series("m1"));
    const { app, cookie, profileId } = await setup();
    const patch = (recurrence: string) =>
      app.request(`/api/v1/sync-profiles/${profileId}`, {
        method: "PATCH",
        cookie,
        json: { options: { subjectPrefix: "[W] ", recurrence } },
      });
    const preview = () =>
      app.request(`/api/v1/sync-profiles/${profileId}/preview`, { method: "POST", cookie });
    const enable = () =>
      app.request(`/api/v1/sync-profiles/${profileId}/enable`, { method: "POST", cookie });
    await patch("occurrences");
    await preview();
    await enable();
    await run(profileId);
    expect(fake.google.size).toBe(3); // three single copies (each a 1-count series in the fake)

    await patch("series");
    const p = (await (await preview()).json()) as TwoWayPreview;
    expect(p.series).toEqual({ create: 1, update: 0, unchecked: 0 });
    await enable();
    await run(profileId);
    const left = [...fake.google.values()];
    expect(left).toHaveLength(1);
    expect(left[0]!.count).toBe(3);
  });

  it("a run that runs out of budget continues in the next run", async () => {
    for (let i = 1; i <= 9; i++) fake.graph.set(`m${i}`, series(`m${i}`, { subject: `S${i}` }));
    const { profileId } = await setup();
    const sent = await run(profileId);
    expect(sent.map((m) => m.trigger)).toContain("continuation");
    await run(profileId);
    await run(profileId);
    expect(fake.google.size).toBe(9);
  });

  const pairRows = () =>
    env.DB.prepare(
      "SELECT source_event_id AS a, dest_event_id AS b FROM event_mappings WHERE kind = 'series' ORDER BY source_event_id",
    ).all<{ a: string; b: string }>();

  it("a recreate without enough budget leaves the pair untouched and a later run completes it", async () => {
    // Several pairs whose originals are gone but whose copies were edited: each needs a recreate.
    for (let i = 1; i <= 5; i++) fake.graph.set(`m${i}`, series(`m${i}`, { subject: `S${i}` }));
    const { profileId } = await setup();
    await run(profileId);
    await run(profileId); // stores fingerprints
    const copies = [...fake.google.values()];
    expect(copies).toHaveLength(5);
    for (const c of copies) c.subject = "[W] Renamed";
    for (let i = 1; i <= 5; i++) fake.graph.delete(`m${i}`);
    const before = (await pairRows()).results;
    expect(before).toHaveLength(5);

    // Each recreate spends the budget, so a later decision reaches the `< 9` guard with 8 calls
    // left: enough to pass the `< 8` guard, not the recreate guard. That pair must stay untouched.
    const sent = await run(profileId);
    expect(sent.map((m) => m.trigger)).toContain("continuation");
    const after = (await pairRows()).results;
    const untouched = before.filter((r) => after.some((x) => x.a === r.a && x.b === r.b));
    expect(untouched.length).toBeGreaterThan(0);
    expect(untouched.length).toBeLessThan(5);
    for (const r of untouched) expect(fake.google.get(r.b)).toBeDefined();

    for (let i = 0; i < 8; i++) await run(profileId);
    expect([...fake.graph.values()].filter((s) => s.subject === "Renamed")).toHaveLength(5);
    expect([...fake.graph.values()].some((s) => s.subject.startsWith("[W] Renamed"))).toBe(false);
    expect(fake.google.size).toBe(5); // the stale copies are replaced, never duplicated
  });

  it("a createPair cut short by the budget saves nothing and reruns converge to one copy each", async () => {
    const exceptions = new Map<number, Override>();
    for (let i = 0; i < 12; i++) exceptions.set(i, { subject: `Moved ${i}` });
    // Two heavy series created first spend the budget, so m1 starts createPair (>= 8 calls left) but
    // create + list + 12 patches cannot fit: syncSeries stops mid-patching after the copy exists.
    const heavy = new Map<number, Override>();
    for (let i = 0; i < 9; i++) heavy.set(i, { subject: `Heavy ${i}` });
    for (let i = 2; i <= 3; i++)
      fake.graph.set(`m${i}`, series(`m${i}`, { subject: `S${i}`, count: 12, overrides: heavy }));
    fake.graph.set("m1", series("m1", { count: 12, overrides: exceptions }));
    const { profileId } = await setup();
    expect((await run(profileId)).map((m) => m.trigger)).toContain("continuation");
    expect((await pairRows()).results.some((r) => r.a === "m1")).toBe(false);
    const half = [...fake.google.values()].find((s) => s.marker?.endsWith(":m1"))!;
    // 11 of the 12 occurrences differ from a fresh copy; unguarded, all 11 would be patched
    expect(half.overrides.size).toBeLessThan(11);
    expect([...fake.google.values()].filter((s) => s.marker?.endsWith(":m1"))).toHaveLength(1);

    // With the filler gone the next run has the budget to finish m1: still one copy, now paired.
    for (let i = 2; i <= 3; i++) fake.graph.delete(`m${i}`);
    for (let i = 0; i < 3; i++) await run(profileId);
    expect([...fake.google.values()].filter((s) => s.marker?.endsWith(":m1"))).toHaveLength(1);
    expect((await pairRows()).results.filter((r) => r.a === "m1")).toHaveLength(1);
    expect(fake.google.size).toBe(1);
    fake.writes.length = 0;
    await run(profileId);
    expect(fake.writes).toEqual([]);
  });

  const occurrenceRows = (aMasterId: string) =>
    env.DB.prepare(
      "SELECT original_start AS k, cancelled FROM series_occurrences WHERE a_master_id = ? ORDER BY original_start",
    )
      .bind(aMasterId)
      .all<{ k: string; cancelled: number }>();
  const graphDeletes = () => fake.writes.filter((w) => w.host === "graph" && w.method === "DELETE");

  it("an occurrence moved out of the window on one side is not cancelled, and merges when it comes back", async () => {
    const { profileId, copy, original } = await synced();
    copy.overrides.set(1, { startMs: NOW + 100 * DAY }); // beyond the window end
    fake.writes.length = 0;
    await run(profileId);
    expect(graphDeletes()).toEqual([]);
    expect(original.overrides.get(1)).toBeUndefined();
    const rows = (await occurrenceRows("m1")).results;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.cancelled === 0)).toBe(true);

    copy.overrides.set(1, { startMs: copy.firstMs + DAY + 2 * 3_600_000 });
    await run(profileId);
    expect(graphDeletes()).toEqual([]);
    expect(original.overrides.get(1)?.startMs).toBe(original.firstMs + DAY + 2 * 3_600_000);
  });

  it("a protected series occurrence moved out of the window on the copy gets no note until it is really cancelled", async () => {
    fake.graph.set("m1", series("m1", { organizer: false }));
    const { profileId, copy, original } = await synced(false);
    const notes = () =>
      env.DB.prepare("SELECT field FROM sync_conflicts WHERE field = 'cancelled'").all();
    copy.overrides.set(1, { startMs: NOW + 100 * DAY }); // beyond the window end
    fake.writes.length = 0;
    await run(profileId);
    expect((await notes()).results).toHaveLength(0);
    expect((await occurrenceRows("m1")).results).toHaveLength(3);
    expect((await occurrenceRows("m1")).results.every((r) => r.cancelled === 0)).toBe(true);

    // Idle pairs are skipped by fingerprint: another edit makes this run look at the pair.
    copy.overrides.set(1, { cancelled: true });
    copy.overrides.set(2, { subject: "[W] Renamed stand-up" });
    await run(profileId);
    expect((await notes()).results).toHaveLength(1);
    expect(fake.writes.filter((w) => w.host === "graph")).toEqual([]);
    expect(original.overrides.get(1)).toBeUndefined();
  });

  it("a recreate cut short after the copy was created keeps the old pair, and later runs converge", async () => {
    const ids = ["m1", "m9"]; // the filler spends the budget, so m9 (last) runs out mid-create
    const heavy = new Map<number, Override>();
    for (let i = 0; i < 9; i++) heavy.set(i, { subject: `Heavy ${i}` });
    const exceptions = new Map<number, Override>();
    for (let i = 0; i < 12; i++) exceptions.set(i, { subject: `[W] Moved ${i}` });
    for (const id of ids)
      fake.graph.set(id, series(id, { subject: id === "m9" ? "Target" : id, count: 12 }));
    const { profileId } = await setup();
    await run(profileId);
    await run(profileId);
    await run(profileId);
    expect(fake.google.size).toBe(ids.length);
    for (const c of fake.google.values()) {
      c.subject = c.subject.replace("[W] ", "[W] Edited ");
      c.overrides = new Map(c.marker?.endsWith(":m9") ? exceptions : heavy);
    }
    for (const id of ids) fake.graph.delete(id);
    const oldRows = (await pairRows()).results;
    expect((await run(profileId)).map((m) => m.trigger)).toContain("continuation");
    const target = oldRows.find((r) => r.a === "m9")!;
    expect((await pairRows()).results).toContainEqual(target);

    for (let i = 0; i < 8; i++) await run(profileId);
    expect([...fake.graph.values()].filter((s) => s.subject === "Edited Target")).toHaveLength(1);
    expect(fake.google.size).toBe(ids.length);
    expect((await pairRows()).results).toHaveLength(ids.length);
    fake.writes.length = 0;
    await run(profileId);
    expect(fake.writes).toEqual([]);
  });

  it("a transient error on a master write leaves the pair intact for the retry", async () => {
    const { profileId, copy } = await synced();
    copy.subject = "[W] Daily";
    fake.state.hook = (w) =>
      w.host === "graph" && w.method === "PATCH" && w.id === "m1"
        ? new Response("", { status: 503 })
        : undefined;
    await run(profileId).catch(() => undefined);
    expect(fake.google.get(copy.id)).toBeDefined();
    const kinds = await env.DB.prepare(
      "SELECT source_event_id AS a, kind FROM event_mappings WHERE kind LIKE 'series%'",
    ).all<{ a: string; kind: string }>();
    expect(kinds.results).toEqual([{ a: "m1", kind: "series" }]);
  });

  it("switching series, occurrences, series again restores the deleted copy series", async () => {
    fake.graph.set("m1", series("m1"));
    const { app, cookie, profileId } = await setup();
    const switchTo = async (recurrence: string) => {
      await app.request(`/api/v1/sync-profiles/${profileId}`, {
        method: "PATCH",
        cookie,
        json: { options: { subjectPrefix: "[W] ", recurrence } },
      });
      await app.request(`/api/v1/sync-profiles/${profileId}/preview`, { method: "POST", cookie });
      await app.request(`/api/v1/sync-profiles/${profileId}/enable`, { method: "POST", cookie });
    };
    await run(profileId);
    expect(fake.google.size).toBe(1);
    await switchTo("occurrences");
    await run(profileId);
    expect(fake.google.size).toBe(3); // the series copy is cancelled, three single copies exist
    await switchTo("series");
    for (let i = 0; i < 3; i++) await run(profileId);
    const left = [...fake.google.values()];
    expect(left).toHaveLength(1);
    expect(left[0]!.count).toBe(3);
    expect((await pairRows()).results.filter((r) => r.a === "m1")).toHaveLength(1);
  });

  it("an edited original whose copy series was deleted gets exactly one copy series again", async () => {
    const { profileId, copy, original } = await synced();
    fake.cancelGoogle(copy.id);
    original.subject = "Daily";
    for (let i = 0; i < 3; i++) await run(profileId);
    const left = [...fake.google.values()];
    expect(left).toHaveLength(1);
    expect(left[0]!.subject).toBe("[W] Daily");
    expect((await pairRows()).results).toEqual([{ a: "m1", b: left[0]!.id }]);
  });

  it("a copy series deleted between the scan and the write never cancels the original's occurrences", async () => {
    const { profileId, copy, original } = await synced();
    original.subject = "Daily";
    fake.state.hook = (w) => {
      if (w.host === "google" && w.method === "PATCH" && w.id === copy.id) {
        fake.cancelGoogle(copy.id);
      }
      return undefined;
    };
    fake.writes.length = 0;
    await run(profileId);
    expect(graphDeletes()).toEqual([]);
    expect([...original.overrides.values()].some((o) => o.cancelled)).toBe(false);
  });

  it("a series that leaves the window on one side only still gets its rule merged", async () => {
    // Day -20 to day +4: the window (15 days back) holds the last 20 occurrences.
    fake.graph.set("m1", series("m1", { firstMs: NOW - 20 * DAY - 3_600_000, count: 25 }));
    const { profileId, copy, original } = await synced(false);
    expect(copy.count).toBe(25);
    original.count = 3; // "end series": every remaining occurrence is before the window
    fake.writes.length = 0;
    await run(profileId);
    expect(copy.count).toBe(3);
    expect(graphDeletes()).toEqual([]);
  });

  it("the preview stays within the subrequest limit and reports the series it did not check", async () => {
    for (let i = 1; i <= 60; i++) fake.graph.set(`m${i}`, series(`m${i}`, { subject: `S${i}` }));
    const { app, cookie, profileId } = await setup();
    fake.state.calls = 0;
    const res = await app.request(`/api/v1/sync-profiles/${profileId}/preview`, {
      method: "POST",
      cookie,
    });
    expect(res.status).toBe(200);
    const p = (await res.json()) as TwoWayPreview;
    expect(fake.state.calls).toBeLessThanOrEqual(50);
    expect(p.series!.unchecked).toBeGreaterThan(0);
    expect(p.series!.create + p.series!.unchecked).toBe(60);
  });

  it("a rule that reads back unsupported after the write is not re-applied on later runs", async () => {
    const { profileId, copy, original } = await synced();
    original.count = 5;
    fake.state.hook = (w) => {
      if (w.host === "google" && w.method === "PATCH" && w.id === copy.id) {
        copy.rrule = ["RRULE:FREQ=DAILY;COUNT=5", "RDATE:20261201T090000Z"];
      }
      return undefined;
    };
    await run(profileId);
    expect(copy.count).toBe(5);
    fake.state.hook = undefined;
    original.overrides.set(0, { subject: "Moved" }); // any instance change triggers the next sync
    fake.writes.length = 0;
    await run(profileId);
    await run(profileId);
    expect(fake.writes.filter((w) => w.host === "google" && w.id === copy.id)).toEqual([]);
    const conflicts = await env.DB.prepare("SELECT field FROM sync_conflicts").all();
    expect(conflicts.results).toEqual([]);
  });
});
