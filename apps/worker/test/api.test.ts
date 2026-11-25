import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("API", () => {
  it("GET /api/health returns status and version only", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: "0.1.0" });
  });

  it("unknown /api routes return a JSON 404", async () => {
    const res = await SELF.fetch("https://example.com/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { category: "not_found", message: "Not found" } });
  });
});
