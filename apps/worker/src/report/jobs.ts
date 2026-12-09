import {
  composeReport,
  dueReportPeriod,
  type ProviderId,
  type ReportEvent,
  reportWindow,
} from "@traghetto/core";
import type { ReportCalendar, ReportJobMessage } from "@traghetto/shared";
import { getAccessToken } from "../connections";
import type { Deps } from "../context";
import { mailSender, readChannel, setChannelReady } from "../mail/channel";
import { MailError } from "../mail/sender";
import { readSettings } from "../settings";
import { sourceAdapter } from "../sync/adapters";
import { readReport, type ReportRow } from "./routes";

// shortcut: a calendar with more pages than this is truncated, not reported as unreadable.
const MAX_PAGES_PER_CALENDAR = 5;
const mask = (address: string) => address.replace(/^(.).*(@.*)$/, "$1***$2");

/** Every tick: one queue message per report due now. Claims the period first. */
export async function dispatchDueReports(env: Env, now: number): Promise<number> {
  if (!(await readChannel(env))?.ready) return 0;
  const { results } = await env.DB.prepare(
    `SELECT r.user_id, r.frequency, r.weekday, r.hour, r.last_sent_period, s.time_zone
       FROM email_reports r JOIN user_settings s ON s.user_id = r.user_id
      WHERE r.status = 'active' AND s.time_zone IS NOT NULL`,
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
    await env.SYNC_QUEUE.send({
      kind: "report",
      userId: r.user_id,
      period,
    } satisfies ReportJobMessage);
    count++;
  }
  return count;
}

/** Builds and sends one report. Throws only for temporary send failures (queue retry). */
export async function processReportMessage(
  env: Env,
  deps: Deps,
  msg: ReportJobMessage,
): Promise<void> {
  const row = await readReport(env, msg.userId);
  if (!row || row.status !== "active") return;
  const { timeZone } = await readSettings(env, msg.userId);
  if (!timeZone) return;
  const now = deps.now();
  let sender: Awaited<ReturnType<typeof mailSender>>;
  try {
    sender = await mailSender(env, new Date(now), { requireReady: true });
  } catch {
    // Stored secret unreadable: a channel problem, not retryable.
    await setChannelReady(env, false, now);
    console.log(JSON.stringify({ event: "report_failed", kind: "config" }));
    return;
  }
  if (!sender) return;

  const window = reportWindow(row.frequency, msg.period, timeZone);
  const events: ReportEvent[] = [];
  const unreadable: string[] = [];
  const calendars = JSON.parse(row.calendars) as ReportCalendar[];
  const connections = new Map(
    (
      await env.DB.prepare("SELECT id, provider FROM connections WHERE user_id = ?")
        .bind(msg.userId)
        .all<{ id: string; provider: ProviderId }>()
    ).results.map((c) => [c.id, c.provider]),
  );
  for (const cal of calendars) {
    const provider = connections.get(cal.connectionId);
    try {
      if (!provider) throw new Error("connection removed");
      const ctx = {
        accessToken: await getAccessToken(env, deps, cal.connectionId, provider),
        fetch: deps.fetch,
      };
      const source = sourceAdapter(provider, ctx, cal.calendarId);
      let page: string | undefined;
      for (let i = 0; i < MAX_PAGES_PER_CALENDAR; i++) {
        const r = await source.list({ timeMin: window.timeMin, timeMax: window.timeMax }, page);
        events.push(...r.events.map((event) => ({ event, calendarName: cal.name })));
        if (!r.next) break;
        page = r.next;
      }
    } catch {
      unreadable.push(cal.name);
    }
  }

  const { results: profiles } = await env.DB.prepare(
    `SELECT name, health_status FROM sync_profiles
      WHERE user_id = ? AND removing_at IS NULL AND health_status IN ('degraded', 'reauth_required', 'paused')`,
  )
    .bind(msg.userId)
    .all<{ name: string; health_status: string }>();
  const conflicts = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM sync_conflicts WHERE user_id = ? AND created_at > ?",
  )
    .bind(msg.userId, row.last_report_at ?? 0)
    .first<{ n: number }>();

  const mail = composeReport({
    frequency: row.frequency,
    period: msg.period,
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
      newConflicts: conflicts?.n ?? 0,
    },
  });

  try {
    await sender.send({ to: row.address, ...mail });
  } catch (err) {
    const kind = err instanceof MailError ? err.kind : "temporary";
    console.log(JSON.stringify({ event: "report_failed", kind, to: mask(row.address) }));
    if (kind === "temporary") throw err;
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
