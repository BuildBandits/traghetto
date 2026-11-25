import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import pkg from "../package.json";

describe("API", () => {
  it("GET /api/health returns status and version only", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: pkg.version });
  });

  it("unknown /api routes return a JSON 404", async () => {
    const res = await SELF.fetch("https://example.com/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { category: "not_found", message: "Not found" } });
  });
});
