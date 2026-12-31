import {
  composeReport,
  dueReportPeriod,
  type SourceId,
  type ReportEvent,
  reportWindow,
} from "@traghetto/core";
import type { ReportCalendar, ReportJobMessage } from "@traghetto/shared";
import type { Deps } from "../context";
import { mailSender, readChannel, setChannelReady } from "../mail/channel";
import { MailError } from "../mail/sender";
import { readSettings } from "../settings";
import { openSource } from "../sync/open";
import { Budget, countingFetch } from "../sync/engine";
import { readReport, type ReportRow } from "./routes";

// A calendar with more pages than this (or cut by the call budget) is listed as incomplete.
const MAX_PAGES_PER_CALENDAR = 5;
// Free plan: 50 subrequests per invocation; stay well under it (the send is outside this budget).
const REPORT_CALL_BUDGET = 40;
const mask = (address: string) => address.replace(/^(.).*(@.*)$/, "$1***$2");

/** Every tick: one queue message per report due now. Claims the period first. */
export async function dispatchDueReports(env: Env, now: number): Promise<number> {
  if (!(await readChannel(env))?.ready) return 0;
  const { results } = await env.DB.prepare(
    `SELECT r.user_id, r.frequency, r.weekday, r.hour, r.last_sent_period, s.time_zone
       FROM email_reports r JOIN user_settings s ON s.user_id = r.user_id
            JOIN users u ON u.id = r.user_id
      WHERE r.status = 'active' AND s.time_zone IS NOT NULL AND u.deleted_at IS NULL`,
  ).all<
    Pick<ReportRow, "user_id" | "frequency" | "weekday" | "hour" | "last_sent_period"> & {
      time_zone: string;
    }
  >();
  let count = 0;
  for (const r of results) {
    const period = dueReportPeriod(
      {
        frequency: r.frequency,
        weekday: r.weekday,
        hour: r.hour,
        lastSentPeriod: r.last_sent_period,
      },
      r.time_zone,
      now,
    );
    if (!period) continue;
    // Conditional claim: a parallel tick that already claimed this period changes nothing.
    const claimed = await env.DB.prepare(
      "UPDATE email_reports SET last_sent_period = ?1 WHERE user_id = ?2 AND last_sent_period IS ?3",
    )
      .bind(period, r.user_id, r.last_sent_period)
      .run();
    if (claimed.meta.changes === 0) continue;
    try {
      await env.SYNC_QUEUE.send({
        kind: "report",
        userId: r.user_id,
        period,
      } satisfies ReportJobMessage);
      count++;
    } catch {
      // The period is already claimed, so this report is lost; the others still go out.
      console.log(JSON.stringify({ event: "report_enqueue_failed" }));
    }
  }
  return count;
}

function skipped(reason: string): void {
  console.log(JSON.stringify({ event: "report_skipped", reason }));
}

/** Builds and sends one report. Throws only for temporary send failures (queue retry). */
export async function processReportMessage(
  env: Env,
  deps: Deps,
  msg: ReportJobMessage,
): Promise<void> {
  const row = await readReport(env, msg.userId);
  if (!row || row.status !== "active") return skipped("report_inactive");
  const { timeZone } = await readSettings(env, msg.userId);
  if (!timeZone) return skipped("no_time_zone");
  const now = deps.now();
  let sender: Awaited<ReturnType<typeof mailSender>>;
  try {
    sender = await mailSender(env, new Date(now), { requireReady: true });
  } catch (err) {
    // Only an unreadable stored secret is a channel problem; anything else (D1) is retried.
    if (!(err instanceof MailError && err.kind === "config")) throw err;
    await setChannelReady(env, false, now);
    console.log(JSON.stringify({ event: "report_failed", kind: "config" }));
    return;
  }
  if (!sender) return skipped("channel_not_ready");

  const { mail, events, unreadable } = await buildReport(env, deps, row, msg.period, timeZone);

  try {
    await sender.send({ to: row.address, ...mail });
  } catch (err) {
    // An unknown error (network) is retried like a temporary one.
    const mailErr = err instanceof MailError ? err : new MailError("temporary", "send failed");
    const kind = mailErr.kind;
    console.log(JSON.stringify({ event: "report_failed", kind, to: mask(row.address) }));
    if (kind === "temporary") throw mailErr;
    if (kind === "rejected") {
      await env.DB.prepare(
        "UPDATE email_reports SET status = 'suspended', suspended_reason = 'rejected', updated_at = ? WHERE user_id = ?",
      )
        .bind(now, msg.userId)
        .run();
    } else {
      await setChannelReady(env, false, now);
    }
    return;
  }
  await env.DB.prepare("UPDATE email_reports SET last_report_at = ? WHERE user_id = ?")
    .bind(now, msg.userId)
    .run();
  console.log(
    JSON.stringify({
      event: "report_sent",
      to: mask(row.address),
      events: events.length,
      unreadable: unreadable.length,
    }),
  );
}

/** Reads the chosen calendars and composes the report of `period` (also used for the preview). */
export async function buildReport(
  env: Env,
  deps: Deps,
  row: ReportRow,
  period: string,
  timeZone: string,
) {
  const window = reportWindow(row.frequency, period, timeZone);
  const events: ReportEvent[] = [];
  const unreadable: string[] = [];
  const incomplete: string[] = [];
  const calendars = JSON.parse(row.calendars) as ReportCalendar[];
  const connections = new Map(
    (
      await env.DB.prepare("SELECT id, kind AS provider FROM connections WHERE user_id = ?")
        .bind(row.user_id)
        .all<{ id: string; provider: SourceId }>()
    ).results.map((c) => [c.id, c.provider]),
  );
  const budget = new Budget(REPORT_CALL_BUDGET);
  const counted = countingFetch(deps, budget);
  for (const cal of calendars) {
    // Keep room for the token refresh plus one page; the rest is reported as unreadable.
    if (budget.left < 2) {
      unreadable.push(cal.name);
      continue;
    }
    const provider = connections.get(cal.connectionId);
    try {
      if (!provider) throw new Error("connection removed");
      const source = await openSource(
        env,
        { ...deps, fetch: counted },
        {
          userId: row.user_id,
          connection: { id: cal.connectionId, provider },
          calendarId: cal.calendarId,
          timeZone,
        },
        window,
      );
      let page: string | undefined;
      for (let i = 0; i < MAX_PAGES_PER_CALENDAR && budget.left >= 1; i++) {
        const r = await source.list({ timeMin: window.timeMin, timeMax: window.timeMax }, page);
        for (const event of r.events) {
          // Google birthdays only when the user asked for them (Google marks them all private).
          if (event.birthday && row.include_birthdays !== 1) continue;
          events.push({ event, calendarName: cal.name });
        }
        page = r.next;
        if (!page) break;
      }
      const { unsupported_recurrence = 0, unknown_zone = 0 } = source.feed?.skipped ?? {};
      if (page || unsupported_recurrence + unknown_zone > 0) incomplete.push(cal.name);
    } catch {
      unreadable.push(cal.name);
    }
  }

  const { results: profiles } = await env.DB.prepare(
    `SELECT name, health_status FROM sync_profiles
      WHERE user_id = ? AND removing_at IS NULL AND health_status IN ('degraded', 'reauth_required', 'paused')`,
  )
    .bind(row.user_id)
    .all<{ name: string; health_status: string }>();
  const conflicts = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM sync_conflicts WHERE user_id = ? AND created_at > ?",
  )
    .bind(row.user_id, row.last_report_at ?? row.updated_at)
    .first<{ n: number }>();

  const mail = composeReport({
    frequency: row.frequency,
    period: period,
    timeZone,
    language: row.language,
    appUrl: env.PUBLIC_URL ?? "",
    events,
    status: {
      profileIssues: profiles.map((p) => ({
        name: p.name,
        reason:
          p.health_status === "reauth_required"
            ? "reauth_required"
            : p.health_status === "paused"
              ? "paused"
              : "error",
      })),
      unreadableCalendars: unreadable,
      incompleteCalendars: incomplete,
      newConflicts: conflicts?.n ?? 0,
    },
  });

  return { mail, events, unreadable };
}
