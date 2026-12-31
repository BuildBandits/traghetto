import type { MappingState } from "@traghetto/core";
import { readFeed } from "@traghetto/provider-ics";
import { describe, expect, it } from "vitest";
import { missingFromFeed } from "../src/ics/missing";

const NOW = Date.UTC(2026, 11, 29, 10);
const feed = readFeed(
  [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:here",
    "DTSTART:20280101T090000Z",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:odd",
    "DTSTART;TZID=Mars:20270110T090000",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n"),
  { timeMin: "2026-12-14T00:00:00Z", timeMax: "2027-03-30T00:00:00Z" },
  { calendarId: "c" },
);
const at = (sourceEventId: string, sourceStart: string): MappingState => ({
  sourceEventId,
  destEventId: "d",
  contentHash: "h",
  sourceStart,
  status: "active",
});

describe("a copied event that is not in the window scan any more", () => {
  it.each([
    ["future and gone from the feed", "gone", "2026-12-29T10:00:01Z", "delete"],
    ["already started", "gone", "2026-12-29T10:00:00Z", "stop_tracking"],
    ["all day today", "gone", "2026-12-29", "stop_tracking"],
    ["all day tomorrow", "gone", "2026-12-30", "delete"],
    ["moved out of the window", "here", "2027-01-10T09:00:00Z", "stop_tracking"],
    ["there but unreadable", "odd", "2027-01-10T09:00:00Z", "keep"],
  ])("%s", (_, id, start, decision) => {
    expect(missingFromFeed(at(id, start), feed, NOW)).toBe(decision);
  });
});
