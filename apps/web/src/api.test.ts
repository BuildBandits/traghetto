import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { it as italian } from "./i18n/it";

function sources(dir: string): string {
  return readdirSync(dir)
    .map((f) => join(dir, f))
    .map((p) =>
      statSync(p).isDirectory() ? sources(p) : p.endsWith(".ts") ? readFileSync(p, "utf8") : "",
    )
    .join("\n");
}

describe("server error translations", () => {
  it("only translate messages the server still sends", () => {
    const text =
      sources(join(import.meta.dirname, "../../worker/src")) +
      readFileSync(join(import.meta.dirname, "api.ts"), "utf8");
    for (const key of Object.keys(italian.serverErrors)) {
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(text, key).toMatch(
        new RegExp(`["\`]${escaped.replace(/#/g, "(\\d+|\\$\\{[^}]+\\})")}["\`]`),
      );
    }
  });

  it("translates known messages and keeps their numbers", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "it", setItem: () => {} });
    vi.stubGlobal("document", { documentElement: {} });
    const { localizeServerMessage } = await import("./api");
    expect(localizeServerMessage("At most 10 profiles per person")).toBe(
      "Al massimo 10 profili per persona",
    );
    expect(localizeServerMessage("Wait a minute")).toBe("Aspetta un minuto");
    // Unknown text, such as a mail server's reply, stays as sent.
    expect(localizeServerMessage("535 5.7.8 Authentication failed")).toBe(
      "535 5.7.8 Authentication failed",
    );
  });
});
