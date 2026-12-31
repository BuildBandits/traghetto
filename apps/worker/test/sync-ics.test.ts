import { expandRule, fromRRule, isUnsupported } from "@traghetto/core";
import { createSecretBox } from "@traghetto/security";
import type { SyncJobMessage, SyncPreview, SyncProfileSummary } from "@traghetto/shared";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { dispatchDueProfiles, processSyncMessage } from "../src/sync/jobs";
import { login, resetDb, testApp } from "./helpers";

// A calendar link copied to Google (or Microsoft). Clock: 2026-12-29T10:00:00Z, window -15/+90.
const NOW = Date.UTC(2026, 11, 29, 10);
const LINK = "https://calendar.contoso.com/secret-token/calendar.ics";
const DAY = 86_400_000;
const compact = (ms: number) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
const zulu = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

type Resource = Record<string, unknown> & { start: { dateTime: string }; summary: string };

function world() {
  const source = new Map<string, string>();
  const event = (uid: string, day: number, ...lines: string[]) =>
    source.set(
      uid,
      [
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `SUMMARY:Meeting ${uid}`,
        `DTSTART:${compact(NOW + day * DAY)}`,
        `DTEND:${compact(NOW + day * DAY + 3_600_000)}`,
        ...lines,
        "END:VEVENT",
      ].join("\r\n"),
    );
  let answer: (() => Response) | undefined;
  const google = new Map<string, Resource>();
  const graph = new Map<string, Record<string, unknown>>();
  const cancelled = new Set<string>();
  const writes: string[] = [];
  /** Google keeps the id of a deleted event: creating it again answers 409. */
  const deleted = new Map<string, Resource>();
  const moved: string[] = [];
  let failDeleteAfter = 0;
  let graphIds = 0;

  /** Occurrences of a copied series, as Google lists them. */
  const instances = (id: string, min: number, max: number) => {
    const s = google.get(id);
    if (!s) return [];
    const r = fromRRule(s.recurrence as string[]);
    if (isUnsupported(r)) throw new Error("bad rule");
    return expandRule(r.rule, zulu(Date.parse(s.start.dateTime)).slice(0, 19), {
      from: zulu(min).slice(0, 19),
      to: zulu(max).slice(0, 19),
    })
      .map((local) => {
        const start = `${local}Z`;
        return {
          id: `${id}_${start.replace(/[-:]/g, "")}`,
          summary: s.summary,
          recurringEventId: id,
          originalStartTime: { dateTime: start },
          start: { dateTime: start },
          end: { dateTime: zulu(Date.parse(start) + 3_600_000) },
        };
      })
      .filter((e) => !cancelled.has(e.id));
  };

  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (req.url === LINK) {
      return (
        answer?.() ??
        new Response(["BEGIN:VCALENDAR", ...source.values(), "END:VCALENDAR", ""].join("\r\n"))
      );
    }
    const body = ["POST", "PATCH"].includes(req.method)
      ? ((await req.json()) as Record<string, unknown>)
      : undefined;
    if (req.method !== "GET") writes.push(req.method);

    if (url.hostname === "graph.microsoft.com") {
      const id = /\/events\/([^/?]+)$/.exec(url.pathname)?.[1];
      if (url.pathname.endsWith("/instances")) return Response.json({ value: [] });
      if (req.method === "GET" && !id) {
        return Response.json({ value: [...graph.keys()].map((g) => ({ id: g })) });
      }
      if (req.method === "POST") {
        const n = graphIds++;
        const created = { ...body, id: `ms-${n}`, iCalUId: `ICAL-${n}` };
        graph.set(created.id, created);
        return Response.json(created);
      }
      if (req.method === "DELETE") graph.delete(id!);
      return new Response(null, { status: 204 });
    }

    const m = /\/events(?:\/([^/]+))?(\/instances)?$/.exec(url.pathname)!;
    const id = m[1] && decodeURIComponent(m[1]);
    if (m[2]) {
      const [min, max] = ["timeMin", "timeMax"].map((k) => Date.parse(url.searchParams.get(k)!));
      return Response.json({ items: instances(id!, min!, max!) });
    }
    if (req.method === "GET") {
      return id
        ? Response.json({ id, status: google.has(id) ? "confirmed" : "cancelled" })
        : Response.json({ items: [...google].map(([gid, g]) => ({ ...g, id: gid })) });
    }
    if (req.method === "POST") {
      if (google.has(body!.id as string) || deleted.has(body!.id as string)) {
        return new Response("{}", { status: 409 });
      }
      google.set(body!.id as string, body as Resource);
      return Response.json(body);
    }
    if (req.method === "DELETE") {
      if (failDeleteAfter > 0 && --failDeleteAfter === 0) {
        return new Response("{}", { status: 503 });
      }
      const gone = google.get(id!);
      if (gone) {
        deleted.set(id!, gone);
        google.delete(id!);
      } else cancelled.add(id!);
      return new Response(null, { status: 204 });
    }
    if (deleted.has(id!)) {
      if (body!.status !== "confirmed") return Response.json({ id, status: "cancelled" });
      google.set(id!, deleted.get(id!)!);
      deleted.delete(id!);
    }
    const existing = google.get(id!);
    if (!existing) moved.push(id!.split("_")[1]!);
    if (existing) Object.assign(existing, body);
    return Response.json({ id, status: "confirmed" });
  }) as typeof fetch;

  return {
    source,
    event,
    google,
    graph,
    cancelled,
    moved,
    failDelete: (n: number) => (failDeleteAfter = n),
    writes,
    fetch: fetchFn,
    answer: (fn?: () => Response) => (answer = fn),
    subjects: () => [...google.values()].map((g) => g.summary).sort(),
  };
}

let w: ReturnType<typeof world>;
let app: ReturnType<typeof testApp>;
let cookie: string;
let userId: string;
let now: number;

beforeEach(async () => {
  await resetDb();
  now = NOW;
  w = world();
  app = testApp(w.fetch, () => now);
  cookie = await login(app);
  userId = ((await (await app.request("/api/v1/me", { cookie })).json()) as { userId: string })
    .userId;
  const box = await createSecretBox(env.ENCRYPTION_KEY!, "k1");
  for (const provider of ["google", "microsoft"]) {
    const aad = `oauth_tokens:${provider}`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
         VALUES (?1, ?2, ?1, 'sub', 'readwrite', '', 1, 1)`,
      ).bind(provider, userId),
      env.DB.prepare(
        `INSERT INTO oauth_tokens (connection_id, refresh_token, access_token, access_expires_at, updated_at)
         VALUES (?, ?, ?, ?, 1)`,
      ).bind(
        provider,
        await box.encrypt("rt", "oauth-token", aad),
        await box.encrypt("at", "oauth-token", aad),
        NOW + 400 * DAY,
      ),
    ]);
  }
});

const call = async <T>(path: string, method = "POST", json?: unknown) => {
  const res = await app.request(`/api/v1${path}`, {
    method,
    cookie,
    ...(json !== undefined && { json }),
  });
  expect(res.ok, `${method} ${path}: ${res.status}`).toBe(true);
  return (res.status === 204 ? undefined : await res.json()) as T;
};

/** A profile from the link, previewed and enabled. */
async function start(destination = "google", options: Record<string, unknown> = {}) {
  const { id } = await call<{ id: string }>("/connections/ics", "POST", {
    name: "Work",
    url: LINK,
  });
  const p = await call<SyncProfileSummary>("/sync-profiles", "POST", {
    name: "P",
    source: { connectionId: id, calendarId: id, calendarName: "Work" },
    destination: { connectionId: destination, calendarId: "family", calendarName: "Family" },
    options,
  });
  const preview = await call<SyncPreview>(`/sync-profiles/${p.id}/preview`);
  await call(`/sync-profiles/${p.id}/enable`);
  return { id: p.id, connectionId: id, preview };
}

/** One run with its continuations; returns the outcome of the last slice. */
async function run(profileId: string) {
  const queue: SyncJobMessage[] = [{ profileId, trigger: "manual" }];
  const fakeEnv = { ...env, SYNC_QUEUE: { send: async (m: SyncJobMessage) => void queue.push(m) } };
  let slices = 0;
  for (let msg = queue.shift(); msg; msg = queue.shift()) {
    if (++slices > 20) throw new Error("Endless continuations");
    await processSyncMessage(fakeEnv as unknown as Env, { fetch: w.fetch, now: () => ++now }, msg);
  }
  const last = await env.DB.prepare(
    "SELECT outcome, error_category, deleted FROM sync_runs ORDER BY started_at DESC, rowid DESC LIMIT 1",
  ).first<{ outcome: string; error_category: string | null; deleted: number }>();
  return { ...last!, slices };
}
const state = async () => {
  const [p] = await call<SyncProfileSummary[]>("/sync-profiles", "GET");
  return { health: p!.health, reason: p!.healthReason };
};

describe("copying a calendar link", () => {
  it("previews, copies, updates and settles", async () => {
    w.event("a", 1);
    w.event("b", 2);
    w.event("far", 200);
    w.source.set(
      "odd",
      "BEGIN:VEVENT\r\nUID:odd\r\nDTSTART;TZID=Mars:20270101T090000\r\nEND:VEVENT",
    );
    const { id, preview } = await start();
    expect(preview).toMatchObject({ creates: 2, skipped: { unknown_zone: 1 } });
    expect((await run(id)).outcome).toBe("succeeded");
    expect(w.subjects()).toEqual(["Meeting a", "Meeting b"]);

    const before = w.writes.length;
    expect((await run(id)).outcome).toBe("succeeded");
    expect(w.writes).toHaveLength(before);

    w.source.set("a", w.source.get("a")!.replace("Meeting a", "Changed"));
    await run(id);
    expect(w.subjects()).toEqual(["Changed", "Meeting b"]);
    expect(await state()).toEqual({ health: "healthy", reason: null });
  });

  it("copies to Microsoft 365 as well", async () => {
    w.event("a", 1);
    const { id } = await start("microsoft");
    await run(id);
    expect([...w.graph.values()]).toMatchObject([{ subject: "Meeting a" }]);
    w.source.clear();
    w.event("b", 2);
    await run(id);
    expect([...w.graph.values()].map((e) => e.subject)).toEqual(["Meeting b"]);
  });

  it("never copies a Traghetto copy found in the feed", async () => {
    // A first link fills both destinations; a second link is the feed of those calendars.
    w.event("a", 1);
    const toGoogle = await start("google");
    await run(toGoogle.id);
    const toMicrosoft = await start("microsoft");
    await run(toMicrosoft.id);
    const googleId = [...w.google.keys()][0]!;
    w.source.clear();
    w.event(`${googleId}@google.com`, 1);
    w.event("ICAL-0", 1);
    w.event("mine", 2);
    const { preview } = await start("google");
    expect(preview).toMatchObject({ creates: 1, skipped: { copy: 2 } });
  });

  it("does not announce a copied series found in the feed", async () => {
    const weekly = "RRULE:FREQ=WEEKLY;COUNT=5";
    w.event("s", 1, weekly);
    await run((await start("google")).id);
    const copyId = [...w.google.keys()][0]!;
    w.source.clear();
    w.event(`${copyId}@google.com`, 1, weekly);
    w.event("mine", 2, weekly);
    const { id, preview } = await start("google");
    expect(preview).toMatchObject({ series: { create: 1 }, skipped: { copy: 1 } });
    await run(id);
    expect(w.google.size).toBe(2);
  });
});

describe("events missing from the feed", () => {
  it("removes the copies of future events and keeps past ones", async () => {
    w.event("past", -3);
    w.event("soon", 1);
    w.event("stays", 2);
    const { id } = await start();
    await run(id);
    w.source.delete("past");
    w.source.delete("soon");
    expect((await run(id)).outcome).toBe("succeeded");
    expect(w.subjects()).toEqual(["Meeting past", "Meeting stays"]);
    // Not looked at again.
    expect(
      await env.DB.prepare(
        "SELECT status FROM event_mappings WHERE source_event_id = 'past'",
      ).first("status"),
    ).toBe("out_of_window");
  });

  it("asks before removing many, series included", async () => {
    w.event("stays", 1);
    for (let i = 0; i < 7; i++) w.event(`s${i}`, 1, "RRULE:FREQ=WEEKLY;COUNT=5");
    const { id } = await start();
    await run(id);
    expect(w.google.size).toBe(8);
    for (let i = 0; i < 7; i++) w.source.delete(`s${i}`);
    expect((await run(id)).outcome).toBe("paused");
    expect(w.google.size).toBe(8);
    expect(await state()).toEqual({ health: "paused", reason: "bulk_delete_confirmation" });
    await call(`/sync-profiles/${id}/confirm-deletes`);
    await run(id);
    expect(w.subjects()).toEqual(["Meeting stays"]);
  });

  it("follows a feed cut to a shorter period, asking first when much of it goes", async () => {
    for (let i = 0; i < 12; i++) w.event(`e${i}`, 1 + i * 5);
    const { id } = await start();
    await run(id);
    for (const i of [10, 11]) w.source.delete(`e${i}`);
    expect((await run(id)).outcome).toBe("succeeded");
    expect(w.google.size).toBe(10);
    for (let i = 4; i < 10; i++) w.source.delete(`e${i}`);
    expect((await run(id)).outcome).toBe("paused");
    expect(w.google.size).toBe(10);
  });

  it("keeps the copies when deletions are not propagated", async () => {
    w.event("a", 1);
    w.event("s", 1, "RRULE:FREQ=WEEKLY;COUNT=5");
    w.event("stays", 2);
    const { id } = await start("google", { propagateDeletes: false });
    await run(id);
    w.source.delete("a");
    w.source.delete("s");
    await run(id);
    expect(w.google.size).toBe(3);
  });
});

describe("series", () => {
  it("copies a series with its cancelled occurrence", async () => {
    w.event("s", 1, "RRULE:FREQ=DAILY;COUNT=4", `EXDATE:${compact(NOW + 2 * DAY)}`);
    const { id } = await start();
    await run(id);
    expect(w.google.size).toBe(1);
    expect([...w.cancelled].map((c) => c.split("_")[1])).toEqual([compact(NOW + 2 * DAY)]);
  });

  it("keeps the copy of a series that was already over", async () => {
    w.event("over", -10, "RRULE:FREQ=DAILY;COUNT=5");
    w.event("runs", -10, "RRULE:FREQ=DAILY;COUNT=50");
    w.event("stays", 1);
    const { id } = await start();
    await run(id);
    w.source.delete("over");
    w.source.delete("runs");
    await run(id);
    expect(w.subjects()).toEqual(["Meeting over", "Meeting stays"]);
  });

  it("never cancels past occurrences the feed stopped listing", async () => {
    w.event("s", -4, "RRULE:FREQ=DAILY;COUNT=10");
    const { id } = await start();
    await run(id);
    w.event(
      "s",
      -4,
      "RRULE:FREQ=DAILY;COUNT=10",
      `EXDATE:${compact(NOW - 3 * DAY)}`,
      `EXDATE:${compact(NOW + 3 * DAY)}`,
    );
    await run(id);
    expect([...w.cancelled].map((c) => c.split("_")[1])).toEqual([compact(NOW + 3 * DAY)]);
  });

  it("keeps a copied series whose rule became unreadable", async () => {
    w.event("s", 1, "RRULE:FREQ=DAILY;COUNT=4");
    const { id } = await start();
    await run(id);
    w.event("s", 1, "RRULE:FREQ=HOURLY");
    await run(id);
    expect(w.google.size).toBe(1);
  });
});

describe("series that change", () => {
  const weekly = "RRULE:FREQ=WEEKLY;COUNT=5";
  const copies = () =>
    [...w.google.values()].map((g) => `${g.summary}${g.recurrence ? " (series)" : ""}`).sort();

  it("copies a series again when it returns to the feed", async () => {
    w.event("s", 1, weekly);
    w.event("stays", 1);
    const s = w.source.get("s")!;
    const { id } = await start();
    await run(id);
    w.source.delete("s");
    await run(id);
    expect(copies()).toEqual(["Meeting stays"]);
    w.source.set("s", s);
    await run(id);
    expect(copies()).toEqual(["Meeting s (series)", "Meeting stays"]);
  });

  it("moves an occurrence that was postponed after its original start", async () => {
    w.event("s", -0.1, weekly);
    const { id } = await start();
    await run(id);
    const original = compact(NOW - 0.1 * DAY);
    w.source.set(
      "moved",
      [
        "BEGIN:VEVENT",
        "UID:s",
        `RECURRENCE-ID:${original}`,
        "SUMMARY:Meeting s",
        `DTSTART:${compact(NOW + 2 * DAY)}`,
        `DTEND:${compact(NOW + 2 * DAY + 3_600_000)}`,
        "END:VEVENT",
      ].join("\r\n"),
    );
    await run(id);
    expect(w.moved).toEqual([original]);
    expect([...w.cancelled]).toEqual([]);
  });

  it("replaces the series copy when it becomes a single event, then settles", async () => {
    w.event("x", 1, weekly);
    const { id } = await start();
    await run(id);
    w.event("x", 1);
    await run(id);
    expect(copies()).toEqual(["Meeting x"]);
    const before = w.writes.length;
    await run(id);
    expect(w.writes).toHaveLength(before);
    // And back again.
    w.event("x", 1, weekly);
    await run(id);
    expect(copies()).toEqual(["Meeting x (series)"]);
  });

  it("replaces a single copy when the event starts to repeat, copying occurrences", async () => {
    w.event("x", 1);
    const { id } = await start("google", { recurrence: "occurrences" });
    await run(id);
    w.event("x", 1, "RRULE:FREQ=WEEKLY;COUNT=3");
    await run(id);
    expect([...w.google.values()].map((g) => Date.parse(g.start.dateTime)).sort()).toEqual(
      [1, 8, 15].map((d) => NOW + d * DAY),
    );
  });

  it("does the same on Microsoft 365", async () => {
    w.event("x", 1, weekly);
    const { id } = await start("microsoft");
    await run(id);
    w.event("x", 1);
    await run(id);
    await run(id);
    expect([...w.graph.values()].map((g) => !!g.recurrence)).toEqual([false]);
  });

  it("removes the copy of a series that is cancelled, and asks when there are many", async () => {
    w.event("stays", 1);
    w.event("s", 1, weekly);
    const { id } = await start();
    await run(id);
    w.event("s", 1, weekly, "STATUS:CANCELLED");
    await run(id);
    expect(copies()).toEqual(["Meeting stays"]);

    for (let i = 0; i < 7; i++) w.event(`s${i}`, 1, weekly);
    await run(id);
    expect(w.google.size).toBe(8);
    for (let i = 0; i < 7; i++) w.event(`s${i}`, 1, weekly, "STATUS:CANCELLED");
    expect((await run(id)).outcome).toBe("paused");
    expect(w.google.size).toBe(8);
  });

  it("removes a deleted yearly series whose next occurrence is beyond the window", async () => {
    w.event("y", 1, "RRULE:FREQ=YEARLY");
    w.event("stays", 1);
    const { id } = await start();
    await run(id);
    now += 60 * DAY;
    w.source.delete("y");
    await run(id);
    expect(copies()).toEqual(["Meeting stays"]);
  });
});

describe("feeds that cannot be trusted", () => {
  it.each([
    ["truncated", () => new Response("BEGIN:VCALENDAR\r\nBEGIN:VEVENT"), "feed_invalid"],
    ["gone", () => new Response("no", { status: 404 }), "feed_unavailable"],
  ])("changes nothing when the feed is %s, and tries again", async (_, answer, category) => {
    w.event("a", 1);
    const { id } = await start();
    await run(id);
    const before = w.writes.length;
    w.answer(answer);
    expect(await run(id)).toMatchObject({ outcome: "failed", error_category: category });
    expect(w.writes).toHaveLength(before);
    expect(await state()).toEqual({ health: "degraded", reason: category });
    expect(await dispatchDueProfiles(env, now + DAY)).toBe(1);

    w.answer(undefined);
    expect((await run(id)).outcome).toBe("succeeded");
    expect(await state()).toEqual({ health: "healthy", reason: null });
  });

  it("asks once about an empty feed, then removes what is still to come", async () => {
    w.event("past", -2);
    for (let i = 0; i < 60; i++) w.event(`e${i}`, 1 + i);
    w.event("s", 1, "RRULE:FREQ=WEEKLY;COUNT=5");
    const { id } = await start();
    await run(id);
    expect(w.google.size).toBe(62);

    w.source.clear();
    expect((await run(id)).outcome).toBe("paused");
    expect(w.google.size).toBe(62);
    expect(await state()).toEqual({ health: "paused", reason: "empty_feed_confirmation" });

    await call(`/sync-profiles/${id}/confirm-deletes`);
    const r = await run(id);
    expect(r.outcome).toBe("succeeded");
    expect(r.slices).toBeGreaterThan(1);
    expect(w.subjects()).toEqual(["Meeting past"]);
    expect((await run(id)).outcome).toBe("succeeded");
    expect(await state()).toEqual({ health: "healthy", reason: null });

    w.event("new", 3);
    await run(id);
    expect(w.subjects()).toEqual(["Meeting new", "Meeting past"]);
  }, 60_000);

  it("remembers the answer about an empty feed after a temporary error", async () => {
    for (let i = 0; i < 10; i++) w.event(`e${i}`, 1 + i);
    const { id } = await start();
    await run(id);
    w.source.clear();
    await run(id);
    await call(`/sync-profiles/${id}/confirm-deletes`);
    w.failDelete(4);
    expect((await run(id)).outcome).toBe("failed");
    expect((await run(id)).outcome).toBe("succeeded");
    expect(w.google.size).toBe(0);
  });

  it("runs again after the link of an empty calendar is replaced", async () => {
    w.event("a", 1);
    const { id, connectionId } = await start();
    await run(id);
    const a = w.source.get("a")!;
    w.source.clear();
    await run(id);
    w.source.set("a", a);
    await call(`/connections/${connectionId}/ics`, "PUT", { url: LINK });
    expect(await state()).toEqual({ health: "unknown", reason: null });
  });

  it("asks about an empty feed even with a single copy", async () => {
    w.event("a", 1);
    const { id } = await start();
    await run(id);
    w.source.clear();
    expect((await run(id)).outcome).toBe("paused");
    expect(w.google.size).toBe(1);
  });
});

describe("scheduler", () => {
  it("does not skip a tick that arrives slightly before the profile is due", async () => {
    w.event("a", 1);
    const { id } = await start();
    const due = (at: number) =>
      env.DB.prepare("UPDATE sync_profiles SET next_run_at = ? WHERE id = ?").bind(at, id).run();
    // Cron ticks vary by a few hundred milliseconds.
    await due(NOW + 300);
    expect(await dispatchDueProfiles(env, NOW)).toBe(1);
    // The next tick, five minutes later, must not find it due again before its interval.
    const next = await env.DB.prepare("SELECT next_run_at FROM sync_profiles").first<number>(
      "next_run_at",
    );
    expect(next! - NOW).toBeGreaterThan(5 * 60_000);
    expect(await dispatchDueProfiles(env, NOW + 5 * 60_000)).toBe(0);
  });
});
