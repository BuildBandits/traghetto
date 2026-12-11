import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import pkg from "../package.json";

describe("API", () => {
  it("GET /api/health returns status and version only", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: pkg.version });
  });

  it("asks search engines not to index Worker responses", async () => {
    for (const path of ["/api/health", "/api/nope"]) {
      const res = await SELF.fetch(`https://example.com${path}`);
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    }
  });

  it("unknown /api routes return a JSON 404", async () => {
    const res = await SELF.fetch("https://example.com/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { category: "not_found", message: "Not found" } });
  });
});
