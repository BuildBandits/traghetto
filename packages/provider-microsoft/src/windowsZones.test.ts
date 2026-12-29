import { describe, expect, it } from "vitest";
import { wallClock } from "./index";
import { windowsTimeZone } from "@traghetto/core";

describe("IANA to Windows time zones", () => {
  it("maps common zones", () => {
    expect(windowsTimeZone("Europe/Rome")).toBe("W. Europe Standard Time");
    expect(windowsTimeZone("America/New_York")).toBe("Eastern Standard Time");
    expect(windowsTimeZone("Asia/Tokyo")).toBe("Tokyo Standard Time");
    expect(windowsTimeZone("UTC")).toBe("UTC");
  });

  it("covers every zone the runtime offers users", () => {
    // Antarctica/Troll has no Windows equivalent in CLDR; it falls back to UTC.
    const unmapped = Intl.supportedValuesOf("timeZone").filter(
      (z) => z !== "Antarctica/Troll" && windowsTimeZone(z) === "UTC" && !/^(UTC|Etc\/)/.test(z),
    );
    expect(unmapped).toEqual([]);
  });

  it("falls back to UTC for unknown or missing zones", () => {
    expect(windowsTimeZone("Mars/Olympus")).toBe("UTC");
    expect(windowsTimeZone(undefined)).toBe("UTC");
  });
});

describe("wall clock conversion", () => {
  it("follows daylight saving time", () => {
    expect(wallClock("2026-07-01T08:00:00Z", "Europe/Rome")).toBe("2026-07-01T10:00:00");
    expect(wallClock("2026-12-01T09:00:00Z", "Europe/Rome")).toBe("2026-12-01T10:00:00");
    // Spring forward in Rome: 2026-03-29 01:00 UTC is 03:00 local.
    expect(wallClock("2026-03-29T00:59:00Z", "Europe/Rome")).toBe("2026-03-29T01:59:00");
    expect(wallClock("2026-03-29T01:00:00Z", "Europe/Rome")).toBe("2026-03-29T03:00:00");
    expect(wallClock("2026-12-01T23:30:00Z", "UTC")).toBe("2026-12-01T23:30:00");
  });
});
