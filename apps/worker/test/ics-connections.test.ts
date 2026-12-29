import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login, resetDb, stubFetch, testApp } from "./helpers";

const NOW = Date.UTC(2026, 11, 29, 10);
const LINK = "https://calendar.contoso.com/secret-token/calendar.ics";
const OTHER = "https://calendar.contoso.com/new-secret/calendar.ics";
const feed = (n: number) =>
  [
    "BEGIN:VCALENDAR",
    ...Array.from({ length: n }, (_, i) =>
      ["BEGIN:VEVENT", `UID:e${i}`, "DTSTART:20270110T090000Z", "END:VEVENT"].join("\r\n"),
    ),
    "END:VCALENDAR",
    "",
  ].join("\r\n");

const logged: string[] = [];
beforeEach(async () => {
  await resetDb();
  logged.length = 0;
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(" ")));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(logged.join("\n")).not.toMatch(/secret/);
});

function setup(answers: Record<string, () => Response> = {}) {
  const fetchFn = stubFetch({
    [LINK]: () => new Response(feed(3)),
    [OTHER]: () => new Response(feed(5)),
    ...answers,
  });
  return { app: testApp(fetchFn, () => NOW), fetchFn };
}
type App = ReturnType<typeof testApp>;

const add = (app: App, cookie: string, url = LINK, name = "Work") =>
  app.request("/api/v1/connections/ics", { method: "POST", cookie, json: { name, url } });
const added = async (app: App, cookie: string, url = LINK) =>
  ((await (await add(app, cookie, url)).json()) as { id: string }).id;

/** A writable Google account, straight in the database. */
async function google(app: App, cookie: string) {
  const me = (await (await app.request("/api/v1/me", { cookie })).json()) as { userId: string };
  await env.DB.prepare(
    `INSERT INTO connections (id, user_id, provider, provider_subject, access, granted_scopes, created_at, updated_at)
     VALUES ('g', ?, 'google', 'sub', 'readwrite', '', 1, 1)`,
  )
    .bind(me.userId)
    .run();
}
const profile = (app: App, cookie: string, from: string, to: string, fromCal = from) =>
  app.request("/api/v1/sync-profiles", {
    method: "POST",
    cookie,
    json: {
      name: "P",
      source: { connectionId: from, calendarId: fromCal, calendarName: "Work" },
      destination: { connectionId: to, calendarId: "family", calendarName: "Family" },
    },
  });

describe("calendar links", () => {
  it("adds a link, sealed, and never shows it again", async () => {
    const { app } = setup();
    const cookie = await login(app);
    const res = await add(app, cookie, ` ${LINK.replace("https:", "webcal:")} `);
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ id: expect.any(String), events: 3 });

    const row = await env.DB.prepare("SELECT * FROM connections").first();
    expect(row).toMatchObject({ kind: "ics", display_name: "Work", access: "read" });
    expect(JSON.stringify(row)).not.toContain("secret-token");

    const list = await (await app.request("/api/v1/connections", { cookie })).text();
    expect(JSON.parse(list)).toMatchObject([
      { provider: "ics", displayName: "Work", email: null, access: "read", status: "active" },
    ]);
    const exported = await (await app.request("/api/v1/data/export", { cookie })).text();
    expect(JSON.parse(exported).connections).toMatchObject([{ provider: "ics" }]);
    for (const body of [text, list, exported]) expect(body).not.toMatch(/secret|contoso/);
  });

  it("offers one read-only calendar without reading the link", async () => {
    const { app, fetchFn } = setup();
    const cookie = await login(app);
    const id = await added(app, cookie);
    const before = fetchFn.calls.length;
    const res = await app.request(`/api/v1/connections/${id}/calendars`, { cookie });
    expect(await res.json()).toEqual([
      { provider: "ics", id, name: "Work", isPrimary: true, canWrite: false },
    ]);
    expect(fetchFn.calls).toHaveLength(before);
  });

  it.each([
    ["http://contoso.com/a.ics", 400, "invalid_request"],
    [LINK, 502, "feed_unavailable", () => new Response("no", { status: 404 })],
    [LINK, 502, "feed_invalid", () => new Response("BEGIN:VCALENDAR\r\nBEGIN:VEV")],
  ] as const)("stores nothing for %s (%i %s)", async (url, status, category, answer?) => {
    const { app } = setup(answer && { [LINK]: answer });
    const cookie = await login(app);
    const res = await add(app, cookie, url);
    expect(res.status).toBe(status);
    const body = await res.text();
    expect(JSON.parse(body).error.category).toBe(category);
    expect(body).not.toMatch(/secret|contoso/);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM connections").first("n")).toBe(0);
  });

  it("replaces the link and keeps the profiles, which can run again", async () => {
    const { app, fetchFn } = setup();
    const cookie = await login(app);
    const id = await added(app, cookie);
    await google(app, cookie);
    expect((await profile(app, cookie, id, "g")).status).toBe(201);
    await env.DB.prepare(
      "UPDATE sync_profiles SET health_status = 'degraded', health_reason = 'feed_unavailable'",
    ).run();

    const put = (cid: string, url: string) =>
      app.request(`/api/v1/connections/${cid}/ics`, { method: "PUT", cookie, json: { url } });
    const res = await put(id, OTHER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: 5 });
    expect(fetchFn.calls.at(-1)!.url).toBe(OTHER);
    expect(
      await env.DB.prepare("SELECT health_status, health_reason FROM sync_profiles").first(),
    ).toEqual({ health_status: "unknown", health_reason: null });

    // Not a calendar link, and somebody else's.
    expect((await put("g", OTHER)).status).toBe(404);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('other', 1, 1)"),
      env.DB.prepare("UPDATE connections SET user_id = 'other' WHERE id = ?").bind(id),
    ]);
    expect((await put(id, OTHER)).status).toBe(404);
  });

  it("is only ever a one-way source", async () => {
    const { app } = setup();
    const cookie = await login(app);
    const id = await added(app, cookie);
    await google(app, cookie);
    const access = await app.request(`/api/v1/connections/${id}/access`, {
      method: "POST",
      cookie,
      json: { access: "readwrite" },
    });
    expect(access.status).toBe(400);
    expect((await profile(app, cookie, "g", id)).status).toBe(400);
    expect((await profile(app, cookie, id, "g", "something-else")).status).toBe(400);
    const created = await profile(app, cookie, id, "g");
    expect(created.status).toBe(201);
    const p = (await created.json()) as { id: string; source: unknown };
    expect(p.source).toMatchObject({ provider: "ics", connectionId: id });
    const twoWay = await app.request(`/api/v1/sync-profiles/${p.id}`, {
      method: "PATCH",
      cookie,
      json: { direction: "bidirectional" },
    });
    expect(twoWay.status).toBe(400);
  });

  it("copies two calendar links into the same calendar", async () => {
    const { app } = setup();
    const cookie = await login(app);
    await google(app, cookie);
    for (const url of [LINK, OTHER]) {
      const id = await added(app, cookie, url);
      expect((await profile(app, cookie, id, "g")).status).toBe(201);
    }
  });

  it("disconnects without calling anyone", async () => {
    const { app, fetchFn } = setup();
    const cookie = await login(app);
    const id = await added(app, cookie);
    const before = fetchFn.calls.length;
    const res = await app.request(`/api/v1/connections/${id}`, { method: "DELETE", cookie });
    expect(res.status).toBe(204);
    expect(fetchFn.calls).toHaveLength(before);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM connections").first("n")).toBe(0);
  });
});
