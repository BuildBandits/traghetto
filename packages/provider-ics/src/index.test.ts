import { isUnsupported, ProviderError } from "@traghetto/core";
import { describe, expect, it, vi } from "vitest";
import { readFeed } from "./index";

const WINDOW = { timeMin: "2026-12-01T00:00:00Z", timeMax: "2027-05-01T00:00:00Z" };
const ROME = "TZID=W. Europe Standard Time";
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const calendar = (...events: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const read = (text: string, options: Partial<Parameters<typeof readFeed>[2]> = {}) =>
  readFeed(text, WINDOW, { calendarId: "cal", timeZone: "Europe/Rome", ...options });
const utc = (dateTime: string) => ({ kind: "dateTime", dateTime, timeZone: "UTC" });
const starts = (feed: ReturnType<typeof read>) =>
  feed.events.map((e) => (e.start.kind === "date" ? e.start.date : e.start.dateTime)).sort();

// Weekly on Tuesdays at 09:00 in Rome, from 1 December, four times.
const WEEKLY = [
  "UID:w",
  "SUMMARY:Weekly",
  `DTSTART;${ROME}:20261201T090000`,
  `DTEND;${ROME}:20261201T100000`,
];

describe("single events", () => {
  it("reads a timed event with its fields", () => {
    const feed = read(
      calendar(
        event(
          "UID:a",
          "SUMMARY:Review",
          "LOCATION:Room 1",
          `DTSTART;${ROME}:20261210T090000`,
          `DTEND;${ROME}:20261210T093000`,
        ),
      ),
    );
    expect(feed.total).toBe(1);
    expect(feed.events).toEqual([
      {
        provider: "ics",
        calendarId: "cal",
        id: "a",
        iCalUid: "a",
        kind: "single",
        subject: "Review",
        location: "Room 1",
        start: utc("2026-12-10T08:00:00Z"),
        end: utc("2026-12-10T08:30:00Z"),
        availability: "busy",
        visibility: "default",
        cancelled: false,
      },
    ]);
  });

  it("handles a byte-order mark, LF line endings, folded lines and escapes", () => {
    const text = calendar(
      event(
        "UID:long-",
        " uid",
        "SUMMARY:Ro\\, me\\; a\\\\b\\nnext",
        "\tpart",
        "LOCATION:Via Ro",
        " ma\\, 1",
        "DTSTART:20261210T090000Z",
        "BEGIN:VALARM",
        "SUMMARY:Alarm",
        "TRIGGER:-PT15M",
        "END:VALARM",
      ),
    ).replaceAll("\r\n", "\n");
    const [e] = read(`\uFEFF${text}`).events;
    expect(e).toMatchObject({
      id: "long-uid",
      subject: "Ro, me; a\\b\nnextpart",
      location: "Via Roma, 1",
    });
  });

  it("is not confused by calendar keywords inside a description", () => {
    const feed = read(
      calendar(
        event(
          "UID:a",
          "SUMMARY:One",
          "DESCRIPTION:BEGIN:VEVENT and END:VEVENT and RRULE:FREQ=DAILY",
          "DTSTART:20261210T090000Z",
        ),
      ),
    );
    expect(feed.events.map((e) => [e.id, e.kind])).toEqual([["a", "single"]]);
  });

  it("keeps all-day events date-only, with an exclusive end", () => {
    const feed = read(
      calendar(
        event("UID:a", "DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261227", "SUMMARY:Off"),
      ),
    );
    expect(feed.events[0]).toMatchObject({
      start: { kind: "date", date: "2026-12-24" },
      end: { kind: "date", date: "2026-12-27" },
    });
  });

  it("works out a missing end", () => {
    const end = (...lines: string[]) => read(calendar(event("UID:a", ...lines))).events[0]!.end;
    expect(end("DTSTART:20261210T090000Z", "DURATION:PT1H30M")).toEqual(
      utc("2026-12-10T10:30:00Z"),
    );
    expect(end("DTSTART;VALUE=DATE:20261210", "DURATION:P2D")).toEqual({
      kind: "date",
      date: "2026-12-12",
    });
    expect(end("DTSTART;VALUE=DATE:20261210")).toEqual({ kind: "date", date: "2026-12-11" });
    expect(end("DTSTART:20261210T090000Z")).toEqual(utc("2026-12-10T09:00:00Z"));
  });

  it("returns events that overlap the window, and finds the others by id", () => {
    const at = (uid: string, start: string, end: string) =>
      event(`UID:${uid}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`);
    const feed = read(
      calendar(
        at("before", "20261120", "20261121"),
        at("across", "20261101", "20261203"),
        at("inside", "20270101", "20270102"),
        at("after", "20270601", "20270602"),
      ),
    );
    expect(feed.events.map((e) => e.id)).toEqual(["across", "inside"]);
    expect(feed.total).toBe(4);
    expect(feed.find("after")).toMatchObject({ start: { kind: "date", date: "2027-06-01" } });
    expect(feed.find("nowhere")).toBeNull();
  });

  it("reads times without a zone in the user's zone", () => {
    const text = calendar(event("UID:a", "DTSTART:20261210T090000"));
    expect(starts(read(text))).toEqual(["2026-12-10T08:00:00Z"]);
    expect(starts(read(text, { timeZone: "America/New_York" }))).toEqual(["2026-12-10T14:00:00Z"]);
  });

  it("accepts IANA, quoted and Outlook UTC zone names", () => {
    const start = (zone: string) =>
      starts(read(calendar(event("UID:a", `DTSTART;TZID=${zone}:20261210T090000`))))[0];
    expect(start("Europe/Rome")).toBe("2026-12-10T08:00:00Z");
    expect(start('"Europe/Rome"')).toBe("2026-12-10T08:00:00Z");
    expect(start("tzone://Microsoft/Utc")).toBe("2026-12-10T09:00:00Z");
  });

  it("skips and counts an event in an unknown zone, but knows it exists", () => {
    const feed = read(calendar(event("UID:a", "DTSTART;TZID=Mars:20261210T090000")));
    expect(feed.events).toEqual([]);
    expect(feed.skipped).toEqual({ unsupported_recurrence: 0, unknown_zone: 1 });
    expect(feed.find("a")).toBe("unreadable");
  });

  it("maps status, class and availability", () => {
    const one = (...lines: string[]) =>
      read(calendar(event("UID:a", "DTSTART:20261210T090000Z", ...lines))).events[0]!;
    expect(one("CLASS:PRIVATE").visibility).toBe("private");
    expect(one("CLASS:CONFIDENTIAL").visibility).toBe("confidential");
    expect(one("CLASS:PUBLIC").visibility).toBe("default");
    expect(one("STATUS:CANCELLED").cancelled).toBe(true);
    expect(one("TRANSP:TRANSPARENT").availability).toBe("free");
    const status = (s: string) =>
      one("TRANSP:OPAQUE", `X-MICROSOFT-CDO-BUSYSTATUS:${s}`).availability;
    expect(["FREE", "TENTATIVE", "BUSY", "OOF", "WORKINGELSEWHERE"].map(status)).toEqual([
      "free",
      "tentative",
      "busy",
      "out_of_office",
      "working_elsewhere",
    ]);
  });

  it("marks events that are Traghetto copies", () => {
    const feed = read(calendar(event("UID:a", "DTSTART:20261210T090000Z")), {
      copyUids: new Set(["a"]),
    });
    expect(feed.events[0]!.copyOf).toBe("feed");
  });
});

describe("series", () => {
  it("lists occurrences at the same local time across a clock change", () => {
    const feed = read(
      calendar(
        event(
          "UID:w",
          `DTSTART;${ROME}:20270323T090000`,
          `DTEND;${ROME}:20270323T100000`,
          "RRULE:FREQ=WEEKLY;COUNT=2",
        ),
      ),
    );
    expect(starts(feed)).toEqual(["2027-03-23T08:00:00Z", "2027-03-30T07:00:00Z"]);
    expect(feed.events[1]).toMatchObject({
      id: "w/2027-03-30T07:00:00Z",
      kind: "occurrence",
      seriesId: "w",
      originalStart: utc("2027-03-30T07:00:00Z"),
      end: utc("2027-03-30T08:00:00Z"),
    });
  });

  it("leaves out cancelled occurrences and moves the changed ones", () => {
    // What Outlook publishes: EXDATE on the master, RECURRENCE-ID with the same UID.
    const feed = read(
      calendar(
        event(...WEEKLY, "RRULE:FREQ=WEEKLY;COUNT=4", `EXDATE;${ROME}:20261215T090000`),
        event(
          "UID:w",
          "SUMMARY:Moved",
          `RECURRENCE-ID;${ROME}:20261208T090000`,
          `DTSTART;${ROME}:20261209T140000`,
          `DTEND;${ROME}:20261209T150000`,
        ),
      ),
    );
    expect(starts(feed)).toEqual([
      "2026-12-01T08:00:00Z",
      "2026-12-09T13:00:00Z",
      "2026-12-22T08:00:00Z",
    ]);
    expect(feed.events.find((e) => e.kind === "exception")).toMatchObject({
      id: "w/2026-12-08T08:00:00Z",
      seriesId: "w",
      subject: "Moved",
      originalStart: utc("2026-12-08T08:00:00Z"),
    });
    expect(feed.find("w/2026-12-15T08:00:00Z")).toBeNull();
    expect(feed.find("w/2026-12-22T08:00:00Z")).toMatchObject({ kind: "occurrence" });
    expect(feed.find("w/2026-12-23T08:00:00Z")).toBeNull();
    expect(feed.total).toBe(2);
  });

  it("follows occurrences moved into and out of the window", () => {
    const moved = (from: string, to: string) =>
      event("UID:w", `RECURRENCE-ID;${ROME}:${from}T090000`, `DTSTART;${ROME}:${to}T090000`);
    const feed = read(
      calendar(
        event("UID:w", `DTSTART;${ROME}:20261117T090000`, "RRULE:FREQ=WEEKLY;COUNT=4"),
        moved("20261124", "20261203"),
        moved("20261208", "20261110"),
      ),
    );
    expect(starts(feed)).toEqual(["2026-12-01T08:00:00Z", "2026-12-03T08:00:00Z"]);
    expect(feed.find("w/2026-12-08T08:00:00Z")).toMatchObject({
      start: utc("2026-11-10T08:00:00Z"),
    });
  });

  it("treats a changed occurrence without its series as a single event", () => {
    const feed = read(
      calendar(event("UID:w", "RECURRENCE-ID:20261208T080000Z", "DTSTART:20261209T080000Z")),
    );
    expect(feed.events).toMatchObject([{ id: "w/2026-12-08T08:00:00Z", kind: "single" }]);
    expect(feed.events[0]).not.toHaveProperty("seriesId");
  });

  it("repeats all-day events and excludes their dates", () => {
    const feed = read(
      calendar(
        event(
          "UID:d",
          "DTSTART;VALUE=DATE:20261201",
          "DTEND;VALUE=DATE:20261202",
          "RRULE:FREQ=DAILY;UNTIL=20261204",
          "EXDATE;VALUE=DATE:20261202,20261203",
        ),
      ),
    );
    expect(feed.events.map((e) => [e.id, e.start, e.end])).toEqual([
      ["d/2026-12-01", { kind: "date", date: "2026-12-01" }, { kind: "date", date: "2026-12-02" }],
      ["d/2026-12-04", { kind: "date", date: "2026-12-04" }, { kind: "date", date: "2026-12-05" }],
    ]);
  });

  it("ends an evening series on the right local day", () => {
    // 20:30 in New York on 9 December is 01:30Z on the 10th: UNTIL names the next UTC day.
    const feed = read(
      calendar(
        event(
          "UID:n",
          "DTSTART;TZID=America/New_York:20261207T203000",
          "RRULE:FREQ=DAILY;UNTIL=20261210T013000Z",
        ),
      ),
    );
    expect(starts(feed)).toEqual([
      "2026-12-08T01:30:00Z",
      "2026-12-09T01:30:00Z",
      "2026-12-10T01:30:00Z",
    ]);
    const s = feed.series("n")!;
    if (isUnsupported(s.rule)) throw new Error("unsupported");
    expect(s.rule.until).toBe("2026-12-09");
  });

  it("describes the series for the copy", () => {
    const feed = read(calendar(event(...WEEKLY, "RRULE:FREQ=WEEKLY;COUNT=4")));
    expect(feed.series("w")).toMatchObject({
      master: { id: "w", kind: "series_master", start: utc("2026-12-01T08:00:00Z") },
      rule: { frequency: "weekly", interval: 1, count: 4 },
      // The main IANA zone of the Windows name, as for Microsoft accounts.
      timeZone: "Europe/Berlin",
    });
    expect(feed.series("nowhere")).toBeNull();
  });

  it("skips and counts a rule it cannot repeat, but knows the series exists", () => {
    const feed = read(
      calendar(
        event("UID:h", "DTSTART:20261201T080000Z", "RRULE:FREQ=HOURLY"),
        event("UID:h", "RECURRENCE-ID:20261202T080000Z", "DTSTART:20261202T090000Z"),
        event("UID:old", "DTSTART:20200101T080000Z", "RRULE:FREQ=HOURLY;UNTIL=20200102T080000Z"),
      ),
    );
    expect(feed.events).toEqual([]);
    // The one that ended before the window does not matter.
    expect(feed.skipped).toEqual({ unsupported_recurrence: 1, unknown_zone: 0 });
    expect(feed.find("h/2026-12-01T08:00:00Z")).toBe("unreadable");
    expect(isUnsupported(feed.series("h")!.rule)).toBe(true);
  });
});

describe("invalid feeds", () => {
  it.each([
    ["a web page", "<html></html>"],
    ["nothing", ""],
    ["a truncated calendar", calendar(event("UID:a", "DTSTART:20261210T090000Z")).slice(0, -30)],
  ])("refuses %s", (_, text) => {
    expect(() => read(text)).toThrow(ProviderError);
    expect(() => read(text)).toThrow(expect.objectContaining({ category: "feed_invalid" }));
  });

  it("accepts a calendar without events", () => {
    expect(read(calendar())).toMatchObject({ total: 0, events: [] });
  });

  it("skips an event without a usable start or UID instead of failing", () => {
    const feed = read(
      calendar(
        event("UID:a", "DTSTART:garbage"),
        event("DTSTART:20261210T090000Z"),
        event("UID:b", "DTSTART:20261210T090000Z"),
      ),
    );
    expect(feed.events.map((e) => e.id)).toEqual(["b"]);
    expect(feed.find("a")).toBe("unreadable");
  });
});

describe("time zones defined in the feed", () => {
  const zone = (
    tzid: string,
    ...parts: [kind: string, from: string, to: string, rule?: string][]
  ) =>
    [
      "BEGIN:VTIMEZONE",
      `TZID:${tzid}`,
      ...parts.flatMap(([kind, from, to, rule]) => [
        `BEGIN:${kind}`,
        `DTSTART:16010101T0${kind === "DAYLIGHT" ? 2 : 3}0000`,
        `TZOFFSETFROM:${from}`,
        `TZOFFSETTO:${to}`,
        ...(rule ? [`RRULE:FREQ=YEARLY;INTERVAL=1;${rule}`] : []),
        `END:${kind}`,
      ]),
      "END:VTIMEZONE",
    ].join("\r\n");
  const ROME_RULES = zone(
    "W. Europe Standard Time",
    ["STANDARD", "+0200", "+0100", "BYDAY=-1SU;BYMONTH=10"],
    ["DAYLIGHT", "+0100", "+0200", "BYDAY=-1SU;BYMONTH=3"],
  );
  const NEW_YORK_RULES = zone(
    "Eastern Standard Time",
    ["STANDARD", "-0400", "-0500", "BYDAY=1SU;BYMONTH=11"],
    ["DAYLIGHT", "-0500", "-0400", "BYDAY=2SU;BYMONTH=3"],
  ).replace("T030000", "T020000");
  const SYDNEY_RULES = zone(
    "AUS Eastern Standard Time",
    ["STANDARD", "+1100", "+1000", "BYDAY=1SU;BYMONTH=4"],
    ["DAYLIGHT", "+1000", "+1100", "BYDAY=1SU;BYMONTH=10"],
  );
  const KOLKATA_RULES = zone("India Standard Time", ["STANDARD", "+0530", "+0530"]);

  /** One event every 7 hours for over a year, every hour near the ends of the months. */
  const everywhere = (tzid: string) => {
    const events: string[] = [];
    const from = Date.UTC(2026, 11, 1);
    for (let h = 0; h < 400 * 24; h++) {
      const at = new Date(from + h * 3_600_000);
      const day = at.getUTCDate();
      if (h % 7 && day > 14 && day < 25) continue;
      const local = at.toISOString().slice(0, 19).replace(/[-:]/g, "");
      events.push(event(`UID:${h}`, `DTSTART;TZID=${tzid}:${local}`));
    }
    return events;
  };
  const all = (text: string) =>
    readFeed(
      text,
      { timeMin: "2026-11-01T00:00:00Z", timeMax: "2028-03-01T00:00:00Z" },
      { calendarId: "cal" },
    ).events;

  it.each([
    ["W. Europe Standard Time", ROME_RULES],
    ["Eastern Standard Time", NEW_YORK_RULES],
    ["AUS Eastern Standard Time", SYDNEY_RULES],
    ["India Standard Time", KOLKATA_RULES],
  ])("reads the same times with or without the definition of %s", (tzid, rules) => {
    const events = everywhere(tzid);
    expect(events.length).toBeGreaterThan(4000);
    expect(all(calendar(rules, ...events))).toEqual(all(calendar(...events)));
  });

  // Loading the runtime's time zone data is most of the CPU time of a run on a cold Worker.
  it("does not load the runtime's time zone data for them", async () => {
    vi.resetModules();
    const fresh = await import("./index");
    const formatter = vi.spyOn(Intl, "DateTimeFormat");
    const readFresh = (...parts: string[]) =>
      fresh.readFeed(calendar(...parts), WINDOW, { calendarId: "cal", timeZone: "Europe/Rome" });
    const weekly = event(...WEEKLY, "RRULE:FREQ=WEEKLY;COUNT=30;BYDAY=TU");
    expect(readFresh(ROME_RULES, weekly).events.length).toBeGreaterThan(20);
    const iana = ROME_RULES.replace("W. Europe Standard Time", "Europe/Rome");
    const single = event("UID:a", "DTSTART;TZID=Europe/Rome:20261210T090000");
    expect(readFresh(iana, single).events).toHaveLength(1);
    expect(formatter).not.toHaveBeenCalled();
    readFresh(single);
    expect(formatter).toHaveBeenCalled();
    formatter.mockRestore();
  });

  it("ignores a definition it cannot follow", () => {
    const start = `DTSTART;${ROME}:20270401T090000`;
    const odd = [
      ROME_RULES.replace("BYDAY=-1SU;BYMONTH=3", "BYYEARDAY=80"),
      ROME_RULES.replace("BEGIN:DAYLIGHT", "BEGIN:DAYLIGHT\r\nRDATE:20270328T020000"),
      ROME_RULES.replace("TZOFFSETTO:+0200", "TZOFFSETTO:nonsense"),
      zone("W. Europe Standard Time"),
    ];
    for (const rules of odd) {
      expect(starts(read(calendar(rules, event("UID:a", start))))).toEqual([
        "2027-04-01T07:00:00Z",
      ]);
    }
  });

  // The destination repeats a series by the zone's real rules: times read by others would not match.
  it("does not trust a definition that covers only part of the clock changes", () => {
    const onlyOnce = ROME_RULES.replace(/\r\nRRULE:.*/g, "")
      .replace("16010101T030000", "20261025T030000")
      .replace("16010101T020000", "20260329T020000");
    const onlyWinter = zone("Europe/Rome", ["STANDARD", "+0100", "+0100"]);
    const summer = event("UID:a", `DTSTART;${ROME}:20270401T090000`);
    for (const rules of [
      onlyOnce,
      onlyWinter,
      // An incomplete definition first, then a complete one of the same zone.
      `${onlyOnce}\r\n${ROME_RULES.replace("W. Europe Standard Time", "Europe/Berlin")}`,
    ]) {
      expect(starts(read(calendar(rules, summer)))).toEqual(["2027-04-01T07:00:00Z"]);
    }
  });

  it("reads definitions that never end without going over the feed again and again", () => {
    const e = event("UID:a", `DTSTART;${ROME}:20270401T090000`);
    const open = "BEGIN:VTIMEZONE\r\n".repeat(40_000);
    const inner = `BEGIN:VTIMEZONE\r\nTZID:Europe/Rome\r\n${"BEGIN:DAYLIGHT\r\n".repeat(40_000)}END:VTIMEZONE`;
    const began = performance.now();
    for (const rules of [open, inner]) {
      expect(starts(read(calendar(rules, e)))).toEqual(["2027-04-01T07:00:00Z"]);
    }
    expect(performance.now() - began).toBeLessThan(1000);
  });

  // RFC 5545, 3.3.5: the offset before the change applies in both cases.
  it.each([
    ["Eastern Standard Time", NEW_YORK_RULES, "20270314T013000", "2027-03-14T06:30:00Z"],
    // 02:30 does not exist that day: 03:30.
    ["Eastern Standard Time", NEW_YORK_RULES, "20270314T023000", "2027-03-14T07:30:00Z"],
    ["Eastern Standard Time", NEW_YORK_RULES, "20270314T033000", "2027-03-14T07:30:00Z"],
    ["W. Europe Standard Time", ROME_RULES, "20270328T023000", "2027-03-28T01:30:00Z"],
    // 02:30 comes twice: the first one.
    ["W. Europe Standard Time", ROME_RULES, "20271031T023000", "2027-10-31T00:30:00Z"],
    ["W. Europe Standard Time", ROME_RULES, "20271031T033000", "2027-10-31T02:30:00Z"],
    ["AUS Eastern Standard Time", SYDNEY_RULES, "20271003T023000", "2027-10-02T16:30:00Z"],
    ["AUS Eastern Standard Time", SYDNEY_RULES, "20270404T023000", "2027-04-03T15:30:00Z"],
  ])("reads a time near a clock change in %s", (tzid, rules, local, instant) => {
    const e = event("UID:a", `DTSTART;TZID=${tzid}:${local}`);
    const at = (text: string) =>
      all(text).map((x) => x.start.kind === "dateTime" && x.start.dateTime);
    expect(at(calendar(rules, e))).toEqual([instant]);
    expect(at(calendar(e))).toEqual([instant]);
  });

  it("finds again the occurrence of a series whose time does not exist that day", () => {
    const daily = event(
      "UID:a",
      "DTSTART;TZID=Eastern Standard Time:20270310T023000",
      "RRULE:FREQ=DAILY;COUNT=10",
    );
    const feed = readFeed(
      calendar(NEW_YORK_RULES, daily),
      { timeMin: "2027-03-01T00:00:00Z", timeMax: "2027-04-01T00:00:00Z" },
      { calendarId: "cal" },
    );
    expect(feed.events).toHaveLength(10);
    for (const e of feed.events) expect(feed.find(e.id)).toEqual(e);
  });

  it("does not trust a yearly rule for zones that changed theirs", () => {
    const rules = NEW_YORK_RULES.replace("Eastern Standard Time", "America/Vancouver")
      .replaceAll("-0500", "-0800")
      .replaceAll("-0400", "-0700");
    const events = everywhere("America/Vancouver");
    expect(all(calendar(rules, ...events))).toEqual(all(calendar(...events)));
  });

  it("does not trust a yearly rule where the clock follows Ramadan", () => {
    const rules = zone("Morocco Standard Time", ["STANDARD", "+0000", "+0000"]);
    const e = event("UID:a", "DTSTART;TZID=Morocco Standard Time:20261210T090000");
    expect(starts(read(calendar(rules, e)))).toEqual(starts(read(calendar(e))));
  });
});
